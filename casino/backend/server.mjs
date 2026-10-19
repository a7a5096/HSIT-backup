import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { Store, json } from './store.mjs';
import { Engine, releaseReadiness } from './engine.mjs';
import { Payments, verifyWebhook } from './payments.mjs';
import { FreshIdentity } from './fresh-identity.mjs';
import { AccessGate } from './access-gate.mjs';
import { CATALOG, publicBlackjack } from './games.mjs';
const root = resolve(import.meta.dirname, '../dist');
let store;
try { store = await Store.open(); } catch(error) { console.error('MongoDB startup failed ('+(error.code||error.name)+'). Check database access and replica-set configuration.'); process.exit(1); }
const engine = new Engine(store, process.env),
  payments = new Payments(engine),
  accessGate = new AccessGate(store);
const identity = new FreshIdentity(store, process.env, {accessGate});
const publicOrigin = process.env.PUBLIC_ORIGIN;
const bad = (status, message) => Object.assign(Error(message), {
  status
});
const reply = (response, status, value) => {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(json(value));
};
async function body(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 16384) throw bad(413, 'Request too large');
  }
  return raw;
}
function admin(request) {
  const expected = process.env.OPERATIONS_TOKEN,
    actual = request.headers.authorization?.replace(/^Bearer /, '');
  if (!expected || expected.length < 32 || typeof actual !== 'string' || actual.length !== expected.length || !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) throw bad(403, 'Operations authorization required');
}
const rate = new Map();
function limit(request) {
  const id = request.socket.remoteAddress || 'unknown',
    now = Date.now(),
    bucket = rate.get(id);
  if (!bucket || bucket.expires < now) rate.set(id, {
    count: 1,
    expires: now + 60000
  });else if (++bucket.count > 120) throw bad(429, 'Rate limit exceeded');
  if (rate.size > 10000) for (const [key, value] of rate) if (value.expires < now) rate.delete(key);
}
async function handle(request, response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    limit(request);
    const url = new URL(request.url, 'http://localhost'),
      path = url.pathname;
    if (path === '/healthz') {
      try { await store.ping(); } catch { throw bad(503,'Database unavailable'); }
      return reply(response, 200, {
      service: 'HSIT-backup',
      status: 'running',
      wagering: releaseReadiness(process.env).ready ? 'configured' : 'closed',
      storage:'mongodb'
    });
    }
    if (path === '/api/status.json' && request.method === 'GET') return reply(response, 200, {
      ...releaseReadiness(process.env),
      catalog: CATALOG,
      mode: 'real-money',
      authentication: 'isolated-mongo-casino-accounts',
      identityConfigured: identity.configured()
    });
    if (!path.startsWith('/api/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') throw bad(405, 'Method not allowed');
      const file = resolve(root, '.' + (path === '/' ? '/index.html' : decodeURIComponent(path)));
      if (!file.startsWith(root + '/')) throw bad(404, 'Not found');
      const data = await readFile(file);
      const mime = {
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'text/javascript',
        '.json': 'application/json',
        '.png': 'image/png',
        '.zip': 'application/zip'
      }[extname(file)] || 'application/octet-stream';
      response.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-cache'
      });
      response.end(request.method === 'HEAD' ? undefined : data);
      return;
    }
    const modifying = request.method === 'POST';
    if (modifying && !path.startsWith('/api/provider/') && !path.startsWith('/api/operations/')) {
      if (!publicOrigin || request.headers.origin !== publicOrigin || request.headers['x-hsit-request'] !== '1') throw bad(403, 'Same-origin request required');
    }
    let raw = '',
      input = {};
    if (modifying) {
      if (!String(request.headers['content-type']).startsWith('application/json')) throw bad(415, 'JSON required');
      raw = await body(request);
      input = JSON.parse(raw);
    }
    if (path === '/api/session/register' && modifying) {
      const session = await identity.register(input);
      response.setHeader('Set-Cookie', session.cookie);
      return reply(response, 201, {success:true, user:session.profile, expires:session.expires});
    }
    if (path === '/api/session/login' && modifying) {
      const session = await identity.login(input);
      response.setHeader('Set-Cookie', session.cookie);
      return reply(response, 200, {
        success: true,
        user: session.profile,
        expires: session.expires
      });
    }
    if (path === '/api/session/logout' && modifying) {
      response.setHeader('Set-Cookie', await identity.logout(request));
      return reply(response, 200, {
        success: true
      });
    }
    if (path.startsWith('/api/provider/') && modifying) {
      verifyWebhook(raw, request.headers['x-provider-timestamp'], request.headers['x-provider-signature'], process.env.WEBHOOK_SECRET);
      if (path === '/api/provider/deposit') return reply(response, 200, await payments.depositEvent(input));
      if (path === '/api/provider/withdrawal') return reply(response, 200, await payments.withdrawalEvent(input));
      throw bad(404, 'Provider endpoint not found');
    }
    if (path === '/api/operations/dispatch' && modifying) {
      admin(request);
      return reply(response, 200, await payments.dispatchWithdrawal(input.withdrawalId));
    }
    if (path === '/api/operations/invites' && modifying) {
      admin(request);
      return reply(response, 201, await accessGate.createInvite({days: Number(input.days || 30)}));
    }
    const user = await identity.authenticate(request),
      key = request.headers['idempotency-key'];
    if (path === '/api/skill/challenge' && modifying) return reply(response, 200, await accessGate.createChallenge(user));
    if (path === '/api/skill/answer' && modifying) return reply(response, 200, await accessGate.answerChallenge(user, input));
    if (path === '/api/session' && request.method === 'GET') return reply(response, 200, {
      id: user
    });
    if (request.method === 'GET') {
      if (path === '/api/account') {
        const row = await store.one("rounds", {
          "player": user,
          "status": "active"
        }, {});
        const active = row ? {
          id: row.id,
          step: Number(row.step),
          asset: row.asset,
          stake: row.stake,
          commitment: row.commitment,
          status: 'active',
          game: 'blackjack',
          result: publicBlackjack(engine.unseal(row.state, row.id))
        } : null;
        return reply(response, 200, {
          balances: await engine.balances(user),
          active,
          limits: await store.find("limits", {
            "player": user
          }, {
            "projection": {
              "asset": 1,
              "daily_loss_limit": 1,
              "daily_wager_limit": 1,
              "maximum_stake": 1
            }
          })
        });
      }
      if (path === '/api/requests') {
        const key = url.searchParams.get('key');
        if (!key || key.length > 100) throw bad(400, 'Request key required');
        const outcome = await store.one("requests", {
          "player": user,
          "key": key
        }, {
          "projection": {
            "response": 1
          }
        });
        return reply(response, 200, {
          found: !!outcome,
          response: outcome ? JSON.parse(outcome.response) : null
        });
      }
      if (path === '/api/history') return reply(response, 200, (await store.find("rounds", {
        "player": user,
        "status": "settled"
      }, {
        "projection": {
          "id": 1,
          "result": 1,
          "created": 1
        },
        "sort": {
          "created": -1
        },
        "limit": 100
      })).map(x => JSON.parse(x.result)));
      throw bad(404, 'Endpoint not found');
    }
    if (!modifying) throw bad(405, 'Method not allowed');
    const actions = {
      '/api/rounds/prepare': async () => await engine.prepare(user, input.clientSeed, key),
      '/api/rounds/bet': async () => await engine.bet(user, key, input),
      '/api/rounds/blackjack': async () => await engine.blackjack(user, key, input),
      '/api/account/exclude': async () => await engine.exclude(user, key, input.days),
      '/api/wallet/address': () => payments.depositAddress(user, input.asset),
      '/api/wallet/withdraw': async () => await payments.requestWithdrawal(user, key, input)
    };
    if (!actions[path]) throw bad(404, 'Endpoint not found');
    return reply(response, 200, await actions[path]());
  } catch (error) {
    const status = error.status || (/unavailable|not configured|incomplete/.test(error.message) ? 503 : error.code === 'ENOENT' ? 404 : 400);
    reply(response, status, {
      error: status >= 500 ? 'Service is not configured for this operation' : error.message
    });
  }
}
const server = createServer(handle);
server.requestTimeout = 30000;
server.headersTimeout = 15000;
server.keepAliveTimeout = 5000;
server.listen(Number(process.env.PORT || 10000), '0.0.0.0', () => console.log('HSIT-backup listening port=' + server.address().port + '; wagering ' + (releaseReadiness(process.env).ready ? 'configured' : 'closed')));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(async () => {
  await identity.close();
  await store.close();
  process.exit(0);
}));
