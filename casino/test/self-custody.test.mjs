import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStore } from './mongo-fixture.mjs';
import { SelfCustody } from '../backend/self-custody.mjs';

test('fresh self-custody wallets are isolated and private keys are encrypted at rest',async()=>{
  const store=await makeStore(), env={WALLET_KEY_ENCRYPTION_KEY:'11'.repeat(32)}, custody=new SelfCustody(store,env);
  const eth=await custody.issue('casino:alice','ETH'), usdt=await custody.issue('casino:alice','USDT'), btc=await custody.issue('casino:alice','BTC');
  assert.match(eth.address,/^0x[a-f0-9]{40}$/);
  assert.equal(usdt.address,eth.address);
  assert.match(btc.address,/^bc1/);
  const keys=await store.find('wallet_keys',{},{});
  assert.equal(keys.length,2);
  assert.equal(keys.every(k=>typeof k.ciphertext==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(k.ciphertext)),true);
  const exported=await custody.exportKey(eth.id);
  assert.match(exported.secret,/^0x[a-f0-9]{64}$/i);
  assert.equal((await custody.issue('casino:alice','ETH')).address,eth.address);
});
