import { mongoUri } from './mongo-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const TOKEN = 'o'.repeat(40);

async function start(role) {
  const child = spawn(process.execPath, ['backend/server.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: '0', CASINO_MONGODB_URI: mongoUri, CASINO_MONGODB_DATABASE: 'hsit_casino_operator_test', PUBLIC_ORIGIN: 'https://casino.invalid', EXCHANGE_ORIGIN: 'https://exchange.invalid', OPERATIONS_TOKEN: TOKEN, APP_ROLE: role },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  const port = await new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => { output += chunk; const m = output.match(/port=(\d+)/); if (m) resolve(Number(m[1])); });
    child.stderr.on('data', chunk => { output += chunk; });
    child.once('error', reject);
    child.once('exit', () => reject(Error('exited early: ' + output)));
  });
  return { child, base: 'http://127.0.0.1:' + port };
}

test('operator console serves without inline handlers and protects operations', async () => {
  const { child, base } = await start('operator');
  try {
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /operator\.js/);
    assert.equal((html.match(/onclick=/g) || []).length, 0);
    assert.equal((await fetch(base + '/api/operations/withdrawals')).status, 403);
    const ok = await fetch(base + '/api/operations/withdrawals', { headers: { Authorization: 'Bearer ' + TOKEN } });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), []);
  } finally { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; }
});

test('exchange role serves its own frontend, not the casino', async () => {
  const { child, base } = await start('exchange');
  try {
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /HSIT Exchange/);
    assert.match(html, /exchange\.js/);
    assert.doesNotMatch(html, /casino\.js/);
  } finally { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; }
});
