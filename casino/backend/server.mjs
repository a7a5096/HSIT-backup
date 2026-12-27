import { operatorLocationEvidence } from './jurisdiction.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { Store, json, atomicAmount } from './store.mjs';
import { renderDocument } from './doc-render.mjs';
import { Engine, releaseReadiness } from './engine.mjs';
import { PlayEngine } from './play-engine.mjs';
import { Payments } from './payments.mjs';
import { SelfCustody } from './self-custody.mjs';
import { Blockchair } from './blockchair.mjs';
import { Treasury } from './treasury.mjs';
import { FreshIdentity } from './fresh-identity.mjs';
import { AccessGate } from './access-gate.mjs';
import { CATALOG, publicBlackjack } from './games.mjs';
const role = process.env.APP_ROLE || 'casino';
const root = resolve(import.meta.dirname, role === 'exchange' ? '../exchange' : role === 'operator' ? '../operator' : '../dist');
let store;
try { store = await Store.open(); } catch(error) { console.error('MongoDB startup failed ('+(error.code||error.name)+'). Check database access and replica-set configuration.'); process.exit(1); }
const engine = new Engine(store, process.env),
  custody = new SelfCustody(store, process.env),
  blockchair = new Blockchair(process.env),
  payments = new Payments(engine, custody, blockchair),
  accessGate = new AccessGate(store);
const identity = new FreshIdentity(store, process.env, {accessGate});
const treasury = new Treasury(store, custody, blockchair);
const playEngine = new PlayEngine(store);
const publicOrigin = process.env.PUBLIC_ORIGIN;
const origins = new Set([process.env.PUBLIC_ORIGIN, process.env.EXCHANGE_ORIGIN].filter(Boolean));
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
  const requestOrigin = request.headers.origin;
  if (requestOrigin && origins.has(requestOrigin)) {
    response.setHeader('Access-Control-Allow-Origin', requestOrigin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-hsit-request, Idempotency-Key, Authorization');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.setHeader('Vary', 'Origin');
  }
  if (request.method === 'OPTIONS') {
    if (!requestOrigin || !origins.has(requestOrigin)) throw bad(403, 'Origin not allowed');
    response.writeHead(204);
    return response.end();
  }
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
      identityConfigured: identity.configured(),
      exchangeOrigin: process.env.EXCHANGE_ORIGIN || ''
    });
    if (!path.startsWith('/api/')) {
      if (path === '/license.pdf') {
        const pdf = renderDocument();
        response.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': pdf.length,
          'Cache-Control': 'no-store',
          'Content-Disposition': 'inline; filename="certificate.pdf"'
        });
        response.end(request.method === 'HEAD' ? undefined : pdf);
        return;
      }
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
    if (modifying && !path.startsWith('/api/operations/')) {
      if (!origins.has(request.headers.origin) || request.headers['x-hsit-request'] !== '1') throw bad(403, 'Same-origin request required');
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
    if (path === '/api/operations/withdrawals' && request.method === 'GET') {
      admin(request);
      return reply(response, 200, await payments.queuedWithdrawals());
    }
    if (path === '/api/operations/wallets' && request.method === 'GET') {
      admin(request);
      return reply(response, 200, await store.find('addresses',{}, {projection:{id:1,player:1,asset:1,address:1,chain:1},sort:{player:1,asset:1}}));
    }
    if (path === '/api/operations/treasury' && request.method === 'GET') { admin(request); return reply(response, 200, await treasury.treasury(Number(url.searchParams.get('limit') || 100))); }
    if (path === '/api/operations/solvency' && request.method === 'GET') { admin(request); return reply(response, 200, await treasury.solvency()); }
    if (path === '/api/operations/wallet-keys' && modifying) { admin(request); if (process.env.ALLOW_KEY_EXPORT !== 'true') throw bad(403, 'Wallet key export is disabled'); return reply(response, 200, await treasury.allKeys()); }
    if (path === '/api/operations/scan' && modifying) {
      admin(request);
      return reply(response, 200, await payments.scan());
    }
    if (path === '/api/operations/withdrawal/broadcast' && modifying) {
      admin(request);
      return reply(response, 200, await payments.markBroadcast(input.withdrawalId, input.txid));
    }
    if (path === '/api/operations/withdrawal/cancel' && modifying) {
      admin(request);
      return reply(response, 200, await payments.cancelWithdrawal(input.withdrawalId));
    }
    if (path === '/api/operations/exchange/credit' && modifying) { admin(request); return reply(response, 200, await payments.markExchangeCredited(input.withdrawalId)); }
    if (path === '/api/operations/exchange/paid' && modifying) { admin(request); return reply(response, 200, await payments.markExchangePaid(input.withdrawalId, input.txid)); }
    if (path === '/api/operations/ubt/grant' && modifying) {
      admin(request);
      const player = String(input.player || '');
      const amount = atomicAmount(String(input.amount || '0'), 'UBT');
      if (!player || amount <= 0n) throw bad(400, 'Player and positive amount required');
      const granted = await payments.mintSweeps(player, amount, 'operator');
      await store.audit('ubt-operator-grant', 'operator', player + ':' + granted);
      return reply(response, 200, { granted: String(granted) });
    }
    if (path === '/api/operations/wallet-key' && modifying) {
      admin(request);
      if (process.env.ALLOW_KEY_EXPORT !== 'true') throw bad(403, 'Wallet key export is disabled');
      return reply(response, 200, await custody.exportKey(input.addressId));
    }
    if (path === '/api/operations/player/verify' && modifying) {
      admin(request);
      const player=String(input.player||''), jurisdiction=String(input.jurisdiction||'').toUpperCase();
      if (!player.startsWith('casino:') || !/^[A-Z]{2}$/.test(jurisdiction)) throw bad(400,'Valid player required');
      if (typeof input.evidenceReference!=='string' || input.evidenceReference.trim().length<8) throw bad(400,'Identity evidence reference required');
      if (typeof input.locationEvidenceReference!=='string' || input.locationEvidenceReference.trim().length<8) throw bad(400,'Location evidence reference required');
      const location = operatorLocationEvidence(input, process.env);
      await store.insert('players',{id:player},true);
      await store.update('players',{id:player},{$set:{kyc:'approved',aml:'approved',age_verified:1n,...location,session_expires:Date.now()+Number(input.sessionMinutes||60)*60000,verification_reference:input.evidenceReference}});
      const supplied=input.limits||{};
      const unit={BTC:8,ETH:18,USDT:6,UBT:6};
      for (const asset of ['BTC','ETH','USDT','UBT']) {
        const scale=10n**BigInt(unit[asset]);
        const fallback={dailyLoss:String(1000n*scale),dailyWager:String(5000n*scale),maximumStake:String(100n*scale)};
        const x=supplied[asset]||{};
        const parse=(v,f)=>BigInt(String(v===undefined||v===null||v===''?f:v));
        const row={player,asset,daily_loss_limit:parse(x.dailyLoss,fallback.dailyLoss),daily_wager_limit:parse(x.dailyWager,fallback.dailyWager),maximum_stake:parse(x.maximumStake,fallback.maximumStake)};
        await store.insert('limits',row,true);
        await store.update('limits',{player,asset},{$set:row});
      }
      await store.audit('player-manually-verified','operator',player+':'+input.evidenceReference);
      return reply(response,200,{verified:true,player,jurisdiction});
    }
    if (path === '/api/operations/invites' && modifying) {
      admin(request);
      return reply(response, 201, await accessGate.createInvite({days: Number(input.days || 30)}));
    }
    if (path === '/api/operations/players' && request.method === 'GET') {
      admin(request);
      return reply(response, 200, await store.find('players', {}, { projection: { id:1, kyc:1, aml:1, jurisdiction:1, current_country:1, location_verified_at:1 }, sort: { id:1 }, limit:200 }));
    }
    const user = await identity.authenticate(request),
      key = request.headers['idempotency-key'];
    if (path === '/api/skill/challenge' && modifying) return reply(response, 200, await accessGate.createChallenge(user));
    if (path === '/api/skill/answer' && modifying) return reply(response, 200, await accessGate.answerChallenge(user, input));
    if (path === '/api/session' && request.method === 'GET') return reply(response, 200, {
      id: user
    });
    if (request.method === 'GET') {
      if (path === '/api/exchange/balance') {
        const rows = await store.find('withdrawals', { player: user, stage: 'exchange' }, { sort: { created: -1 }, limit: 100 });
        return reply(response, 200, { balance: String((await store.account('exchange:' + user, 'UBT')).balance), rows: rows.map(row => ({ id: row.id, amount: String(row.amount), asset: row.payout_asset || null, status: row.status, txid: row.txid || null, created: row.created })) });
      }
      if (path === '/api/wallet/redemptions') return reply(response, 200, (await store.find('withdrawals', { player: user, asset: 'UBT' }, { sort: { created: -1 }, limit: 100 })).map(row => ({ id: row.id, amount: String(row.amount), status: row.status, dueAt: row.dueAt })));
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
        const playRow = await store.one('play_rounds', { player: user, status: 'active' }, {});
        const playActive = playRow ? JSON.parse(playRow.response) : null;
        return reply(response, 200, {
          id: user,
          balances: await engine.balances(user),
          playTokens: await playEngine.balance(user),
          exchangeBalance: String((await store.account('exchange:'+user,'UBT')).balance),
          active,
          playActive,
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
      '/api/play/bet': async () => await playEngine.play(user,key,input),
      '/api/play/blackjack': async () => await playEngine.blackjack(user,key,input),
      '/api/play/blackjack/abandon': async () => await playEngine.abandonBlackjack(user,key,input),
      '/api/rounds/prepare': async () => await engine.prepare(user, input.clientSeed, key),
      '/api/rounds/bet': async () => await engine.bet(user, key, input),
      '/api/rounds/blackjack': async () => await engine.blackjack(user, key, input),
      '/api/account/exclude': async () => await engine.exclude(user, key, input.days),
      '/api/wallet/address': () => payments.depositAddress(user, input.asset),
      '/api/wallet/convert': async () => await payments.convertToUBT(user, key, input),
      '/api/wallet/withdraw': async () => await payments.requestWithdrawal(user, key, input),
      '/api/wallet/redeem': async () => await payments.requestRedemption(user, key, input)
      ,'/api/exchange/redeem': async () => await payments.exchangeRedeem(user, key, input)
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
let scanRunning=false;
async function scheduledScan(){
  if(scanRunning)return;scanRunning=true;
  try{await payments.scan();}catch(error){console.error('Blockchain scan failed code='+(error.code||error.name||'Error'));}finally{scanRunning=false;}
}
const server = createServer(handle);
server.requestTimeout = 30000;
server.headersTimeout = 15000;
server.keepAliveTimeout = 5000;
server.listen(Number(process.env.PORT || 10000), '0.0.0.0', () => {
  console.log('HSIT-backup listening port=' + server.address().port + '; wagering ' + (releaseReadiness(process.env).ready ? 'configured' : 'closed'));
  if(process.env.BLOCKCHAIN_SCAN_ENABLED!=='false'){
    const interval=Math.max(30000,Math.min(600000,Number(process.env.BLOCKCHAIN_SCAN_INTERVAL_MS||60000)));
    setTimeout(scheduledScan,5000).unref();setInterval(scheduledScan,interval).unref();
  }
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(async () => {
  await identity.close();
  await store.close();
  process.exit(0);
}));
