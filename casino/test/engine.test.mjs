import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, atomicAmount } from '../backend/store.mjs';
import { Engine, releaseReadiness } from '../backend/engine.mjs';
import { Payments, verifyWebhook } from '../backend/payments.mjs';
import { rng, seedHash, resolveInstant, maxReturn, CATALOG, publicBlackjack, blackjackPayout, actBlackjack, handValue, WHEEL, PLINKO, PLINKO_DENOM } from '../backend/games.mjs';
import { createHmac } from 'node:crypto';
function fixture(){
  const store=new Store();
  const env=Object.fromEntries(['LICENSE_ID','GAME_CERTIFICATION_REFERENCE','SECURITY_AUDIT_REFERENCE','WALLET_PROVIDER_KEY','COMPLIANCE_PROVIDER_KEY','WEBHOOK_SECRET','IDENTITY_BRIDGE_AUDIT_REFERENCE','WALLET_RECONCILIATION_REFERENCE'].map(k=>[k,'test-fixture-reference-not-production']));
  Object.assign(env,{LAUNCH_APPROVED:'true',IDENTITY_BRIDGE_VERIFIED:'true',CASINO_IDENTITY_MONGODB_URI:'mongodb://test.invalid/fixture',LICENSE_JURISDICTION:'CGA',ALLOWED_PLAYER_COUNTRIES:'XX',WALLET_PROVIDER_URL:'https://wallet.invalid',COMPLIANCE_PROVIDER_URL:'https://kyc.invalid',SEED_ENCRYPTION_KEY:'ab'.repeat(32)});
  const engine=new Engine(store,env);
  store.run('INSERT INTO players VALUES(?,?,?,?,?,?,?,?,?,?)','alice','approved',1,'XX','approved',0,1000000,1000000,10000,Date.now()+60000);
  store.run('INSERT INTO limits VALUES(?,?,?,?,?)','alice','USDT',1000000,1000000,10000);
  for(const owner of ['alice','house']){
    const account=store.account(owner,'USDT');store.run('INSERT INTO fundings VALUES(?,?,?,?,?,?,?)',owner,account.id,10000000000n,'test',owner.repeat(20),'0',Date.now());
  }
  return {store,env,engine};
}
test('exact atomic values and malformed amounts',()=>{
  assert.equal(atomicAmount('0.000000000000000001','ETH'),1n);
  assert.equal(atomicAmount('9000000000000','USDT'),9000000000000000000n);
  for(const s of ['1e3','-1','NaN','00.1','1.0000001','0'])assert.throws(()=>atomicAmount(s,'USDT'));
  assert.throws(()=>atomicAmount('10','UBT'));
});
test('release remains closed without real integration configuration',()=>{
  assert.equal(releaseReadiness({}).ready,false);
  const {env}=fixture();env.LAUNCH_APPROVED='false';assert.equal(releaseReadiness(env).ready,false);
});
test('ledger transfer and rollback conserve funds; history is immutable',()=>{
  const {store}=fixture(),a=store.account('alice','USDT'),h=store.account('house','USDT');
  store.transaction(()=>store.transfer(a.id,h.id,25n,'test','reference'));
  assert.equal(store.one('SELECT SUM(balance) AS total FROM accounts').total,20000000000n);
  const before=store.one('SELECT balance FROM accounts WHERE id=?',a.id).balance;
  assert.throws(()=>store.transaction(()=>{store.transfer(a.id,h.id,1n,'test','x');store.transfer(a.id,h.id,999999999999n,'test','x');}));
  assert.equal(store.one('SELECT balance FROM accounts WHERE id=?',a.id).balance,before);
  assert.throws(()=>store.run('DELETE FROM transfers'));assert.throws(()=>store.run("UPDATE transfers SET reason='fake'"));
});
test('same bet retries exactly once and rejects changed payload',()=>{
  const {engine,store}=fixture(),r=engine.prepare('alice','test-client-seed','prepare-key-0000001');
  const input={roundId:r.id,asset:'USDT',amount:'0.01',game:'dice',options:{threshold:50}};
  const first=engine.bet('alice','bet-key-0000000001',input),entries=store.one('SELECT COUNT(*) AS n FROM transfers').n;
  const second=engine.bet('alice','bet-key-0000000001',input);
  assert.deepEqual(JSON.parse(JSON.stringify(first,(_,v)=>typeof v==='bigint'?String(v):v)),second);
  assert.equal(store.one('SELECT COUNT(*) AS n FROM transfers').n,entries);
  assert.throws(()=>engine.bet('alice','bet-key-0000000001',{...input,amount:'0.02'}),/Idempotency/);
  assert.equal(seedHash(first.proof.serverSeed),r.commitment);
  const replay=resolveInstant('dice',10000n,input.options,rng(first.proof.serverSeed,'test-client-seed',r.id));
  assert.deepEqual(first.result,replay.result);assert.equal(first.payout,replay.payout);
});
test('round ownership, self-exclusion and funding reserves enforce atomically',()=>{
  const {engine,store}=fixture(),r=engine.prepare('alice','test-client-seed','prepare-key-0000001');
  const input={roundId:r.id,asset:'USDT',amount:'0.01',game:'lottery',options:{numbers:[1,2,3]}};
  assert.throws(()=>engine.bet('bob','wrong-user-key0001',input));
  const house=store.account('house','USDT');store.run('UPDATE accounts SET balance=0 WHERE id=?',house.id);
  const old=store.account('alice','USDT').balance;assert.throws(()=>engine.bet('alice','bet-key-0000000001',input),/Insufficient/);
  assert.equal(store.account('alice','USDT').balance,old);
  engine.exclude('alice','exclude-key-000001',1);assert.throws(()=>engine.bet('alice','bet-key-0000000002',input),/self-excluded/);
});
test('all instant games produce bounded reproducible results and conserve ledger',()=>{
  const options={bingo:{numbers:[1,2,3,4,5]},lottery:{numbers:[1,2,3]},roulette:{type:'number',number:0},dice:{threshold:50}};
  for(const game of CATALOG.filter(x=>x.id!=='blackjack')){
    const {engine,store}=fixture(),r=engine.prepare('alice','client-seed-12345','prepare-key-000001');
    const result=engine.bet('alice','bet-key-0000000001',{roundId:r.id,asset:'USDT',amount:'0.01',game:game.id,options:options[game.id]||{}});
    assert.ok(result.payout>=0n&&result.payout<=maxReturn(game.id,10000n,options[game.id]||{}));
    assert.equal(store.one('SELECT SUM(balance) AS total FROM accounts').total,20000000000n);
    assert.equal(store.account(r.id,'USDT','escrow').balance,0n);
  }
});
test('slot returns exhaustively match disclosed probabilities',()=>{
  for(const [game,reels]of [['slot3',3],['slot5',5]]){
    let total=0n;const n=6**reels;
    for(let sample=0;sample<n;sample++){let index=sample;const random=()=>{const v=index%6;index=Math.floor(index/6);return v;};total+=resolveInstant(game,1000n,{},random).payout;}
    assert.ok(Math.abs(Number(total)/(n*1000)-35/36)<1e-10);
  }
  assert.equal(WHEEL.reduce((a,b)=>a+b,0)/WHEEL.length,31/32);
  let weight=0;for(let i=0;i<=12;i++){let c=1;for(let j=1;j<=i;j++)c=c*(13-j)/j;weight+=c*PLINKO[i]*4096*97/PLINKO_DENOM;}
  assert.ok(Math.abs(weight/4096-.97)<1e-10);
});
test('blackjack natural, push, soft aces, double and hidden state',()=>{
  assert.equal(handValue([0,13,9]),12);
  assert.equal(blackjackPayout({player:[0,9],dealer:[1,8],doubled:false,status:'settled'},100n),250n);
  assert.equal(blackjackPayout({player:[0,9],dealer:[13,22],doubled:false,status:'settled'},100n),100n);
  const state={player:[5,4],dealer:[9,6],shoe:[9],doubled:false,status:'active'};
  assert.deepEqual(publicBlackjack(state).dealer,[9,null]);assert.equal(publicBlackjack(state).shoe,undefined);
  assert.equal(actBlackjack(state,'double').status,'settled');assert.equal(blackjackPayout(actBlackjack(state,'double'),100n),400n);
  assert.throws(()=>actBlackjack({...state,player:[5,4,2]},'double'));
});
test('blackjack uses persisted versioning and encrypted unrevealed shoe',()=>{
  const {engine,store}=fixture();let round;
  for(let i=0;i<30;i++){
    const prepared=engine.prepare('alice','client-seed-12345','prepare-key-00000'+i);
    const result=engine.bet('alice','bet-key-00000000'+i,{roundId:prepared.id,asset:'USDT',amount:'0.001',game:'blackjack',options:{}});
    if(result.status==='active'){round=result;break;}
  }
  assert.ok(round);assert.equal(round.proof,undefined);assert.equal(round.result.shoe,undefined);
  const persisted=store.one('SELECT state FROM rounds WHERE id=?',round.id).state;assert.throws(()=>JSON.parse(persisted));
  const done=engine.blackjack('alice','action-key-0000001',{roundId:round.id,step:1,action:'stand'});
  assert.equal(done.status,'settled');assert.ok(done.proof.serverSeed);assert.equal(store.account(round.id,'USDT','escrow').balance,0n);
  assert.throws(()=>engine.blackjack('alice','action-key-0000002',{roundId:round.id,step:1,action:'stand'}));
});
test('signed provider events reject tampering and stale delivery',()=>{
  const raw='{"event":"test"}',ts=String(Date.now()),secret='x'.repeat(40),sig=createHmac('sha256',secret).update(ts+'.'+raw).digest('hex');
  verifyWebhook(raw,ts,sig,secret);assert.throws(()=>verifyWebhook(raw+'x',ts,sig,secret));assert.throws(()=>verifyWebhook(raw,ts,sig,secret,Date.now()+400000));
});
test('duplicate deposit credits once; withdrawal rejection releases only confirmed unbroadcast funds',()=>{
  const {engine,store}=fixture(),payments=new Payments(engine);
  store.run('INSERT INTO addresses VALUES(?,?,?,?,?)','addr-1','alice','USDT','0x'+'a'.repeat(40),'ethereum');
  const event={addressId:'addr-1',asset:'USDT',chain:'ethereum',address:'0x'+'a'.repeat(40),amount:'1',txid:'b'.repeat(64),output:'0',finalized:true,screening:'approved'};
  const before=store.account('alice','USDT').balance;payments.depositEvent(event);payments.depositEvent(event);assert.equal(store.account('alice','USDT').balance,before+1000000n);
  assert.throws(()=>payments.depositEvent({...event,amount:'2'}));
  const w=payments.requestWithdrawal('alice','withdraw-key-00001',{asset:'USDT',amount:'1',destination:'0x'+'c'.repeat(40)});
  store.run("UPDATE withdrawals SET provider_reference='p-1',status='submitted' WHERE id=?",w.id);
  assert.throws(()=>payments.withdrawalEvent({reference:w.id,providerReference:'p-1',status:'rejected'}));
  payments.withdrawalEvent({reference:w.id,providerReference:'p-1',status:'rejected',neverBroadcast:true});
  assert.equal(store.account('alice','USDT').balance,before+1000000n);
  payments.withdrawalEvent({reference:w.id,providerReference:'p-1',status:'rejected',neverBroadcast:true});assert.equal(store.account('alice','USDT').balance,before+1000000n);
});
