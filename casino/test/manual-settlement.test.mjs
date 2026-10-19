import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makeStore } from './mongo-fixture.mjs';
import { Payments } from '../backend/payments.mjs';

test('manual withdrawal reserves funds, requires external tx hash, then settles after chain verification',async()=>{
  const store=await makeStore(), player='casino:test';
  await store.insert('players',{id:player,kyc:'approved',aml:'approved',age_verified:1n,skill_verified_at:1n},false);
  const account=await store.account(player,'USDT');
  await store.insert('fundings',{id:randomUUID(),account:account.id,amount:5000000n,chain:'ethereum',txid:'0x'+'1'.repeat(64),output:'erc20:0',created:Date.now()},false);
  const engine={store,env:{},ready(){},async idempotent(_p,_k,_x,fn){return fn();}};
  const blockchair={async verifyWithdrawal(){return {valid:true,confirmations:20,finalized:true};}};
  const payments=new Payments(engine,{},blockchair);
  const w=await payments.requestWithdrawal(player,'abcdefghijklmnop',{asset:'USDT',amount:'2.5',destination:'0x2222222222222222222222222222222222222222'});
  assert.equal(w.status,'queued');
  assert.equal((await store.one('accounts',{id:account.id},{})).balance,2500000n);
  const hash='0x'+'3'.repeat(64);
  await payments.markBroadcast(w.id,hash);
  assert.equal((await store.one('withdrawals',{id:w.id},{})).status,'submitted');
  const result=await payments.scanWithdrawals();
  assert.equal(result.settled,1);
  assert.equal((await store.one('withdrawals',{id:w.id},{})).status,'settled');
  assert.equal((await store.account(w.id,'USDT','withdrawal')).balance,0n);
});

test('unbroadcast withdrawal can be cancelled and refunded',async()=>{
  const store=await makeStore(), player='casino:cancel';
  await store.insert('players',{id:player,kyc:'approved',aml:'approved',age_verified:1n,skill_verified_at:1n},false);
  const account=await store.account(player,'BTC');
  await store.insert('fundings',{id:randomUUID(),account:account.id,amount:100000n,chain:'bitcoin',txid:'4'.repeat(64),output:'address:test',created:Date.now()},false);
  const engine={store,env:{},ready(){},async idempotent(_p,_k,_x,fn){return fn();}};
  const payments=new Payments(engine,{},null);
  const w=await payments.requestWithdrawal(player,'abcdefghijklmnop',{asset:'BTC',amount:'0.0005',destination:'bc1q3w9z7utw9d8zx0l7mxfz2q5gvlq7ug2d5k5c6g'});
  await payments.cancelWithdrawal(w.id);
  assert.equal((await store.one('accounts',{id:account.id},{})).balance,100000n);
});
