import { makeStore } from './mongo-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, atomicAmount } from '../backend/store.mjs';
import { Engine, releaseReadiness } from '../backend/engine.mjs';
import { Payments, addBusinessHours } from '../backend/payments.mjs';
import { rng, seedHash, resolveInstant, maxReturn, CATALOG, publicBlackjack, blackjackPayout, actBlackjack, handValue, WHEEL, PLINKO, PLINKO_DENOM } from '../backend/games.mjs';
async function fixture(fundingAsset = 'USDT') {
  const store = await makeStore();
  const env = Object.fromEntries(['LICENSE_ID','GAME_CERTIFICATION_REFERENCE','SECURITY_AUDIT_REFERENCE','MANUAL_VERIFICATION_POLICY_REFERENCE','WALLET_RECONCILIATION_REFERENCE'].map(k => [k, 'test-fixture-reference-not-production']));
  Object.assign(env, {
    LAUNCH_APPROVED:'true',
    SETTLEMENT_MODE:'blockchair-manual',
    LICENSE_JURISDICTION:'CGA',
    ALLOWED_PLAYER_COUNTRIES:'XX',
    PUBLIC_ORIGIN:'https://casino.invalid',
    OPERATIONS_TOKEN:'x'.repeat(40),
    SEED_ENCRYPTION_KEY:'ab'.repeat(32),
    WALLET_KEY_ENCRYPTION_KEY:'cd'.repeat(32),
    UBT_MIN_REDEMPTION:'10',
    REDEMPTION_BUSINESS_HOURS:'48'
  });
  const engine = new Engine(store, env);
  await store.insert("players", {
    "id": 'alice',
    "kyc": 'approved',
    "age_verified": 1,
    "skill_verified_at": Date.now(),
    "jurisdiction": 'XX',
    "current_country": 'XX',
    "location_verified_at": Date.now(),
    "aml": 'approved',
    "excluded_until": 0,
    "daily_loss_limit": 1000000,
    "daily_wager_limit": 1000000,
    "maximum_stake": 10000,
    "session_expires": Date.now() + 60000
  }, false);
  await store.insert("limits", {"player":'alice',"asset":'UBT',"daily_loss_limit":1000000000,"daily_wager_limit":1000000000,"maximum_stake":100000000}, false);
  await store.insert("limits", {
    "player": 'alice',
    "asset": 'USDT',
    "daily_loss_limit": 1000000,
    "daily_wager_limit": 1000000,
    "maximum_stake": 10000
  }, false);
  for (const owner of ['alice', 'house']) {
    const account = await store.account(owner, fundingAsset);
    await store.insert("fundings", {
      "id": owner,
      "account": account.id,
      "amount": 10000000000n,
      "chain": 'test',
      "txid": owner.repeat(20),
      "output": '0',
      "created": Date.now()
    }, false);
  }
  return {
    store,
    env,
    engine
  };
}
test('exact atomic values and malformed amounts', () => {
  assert.equal(atomicAmount('0.000000000000000001', 'ETH'), 1n);
  assert.equal(atomicAmount('9000000000000', 'USDT'), 9000000000000000000n);
  for (const s of ['1e3', '-1', 'NaN', '00.1', '1.0000001', '0']) assert.throws(() => atomicAmount(s, 'USDT'));
  assert.equal(atomicAmount('10', 'UBT'), 10000000n);
});
test('release remains closed without real integration configuration', async () => {
  assert.equal(releaseReadiness({}).ready, false);
  const {
    env
  } = await fixture();
  env.LAUNCH_APPROVED = 'false';
  assert.equal(releaseReadiness(env).ready, false);
});
test('business-hour clock skips weekends',()=>{const friday=new Date('2026-02-06T20:00:00Z').getTime(),due=addBusinessHours(friday,48);assert.equal(due,new Date('2026-02-16T20:00:00Z').getTime());});
 test('redemption moves UBT through casino and exchange stages',async()=>{const {store,engine}=await fixture(),p=new Payments(engine);await p.mintSweeps('alice',100000000n,'test');const r=await p.requestRedemption('alice','redeem-test-0001',{amount:'40'});assert.equal(r.status,'queued');const c=await p.markExchangeCredited(r.id);assert.equal(c.status,'awaiting_exchange');const x=await p.exchangeRedeem('alice','exchange-test-001',{amount:'40',asset:'USDT',destination:'0x'+'b'.repeat(40)});assert.equal(x.status,'payout_queued');const paid=await p.markExchangePaid(x.id,'0x'+'ab'.repeat(32));assert.equal(paid.status,'paid');});
test('ledger transfer and rollback conserve funds; history is immutable', async () => {
  const {
      store
    } = await fixture(),
    a = await store.account('alice', 'USDT'),
    h = await store.account('house', 'USDT');
  await store.transaction(async () => await store.transfer(a.id, h.id, 25n, 'test', 'reference'));
  assert.equal((await store.sum("accounts", "balance", {}, "total")).total, 20000000000n);
  const before = (await store.one("accounts", {
    "id": a.id
  }, {
    "projection": {
      "balance": 1
    }
  })).balance;
  await assert.rejects(async () => await store.transaction(async () => {
    await store.transfer(a.id, h.id, 1n, 'test', 'x');
    await store.transfer(a.id, h.id, 999999999999n, 'test', 'x');
  }));
  assert.equal((await store.one("accounts", {
    "id": a.id
  }, {
    "projection": {
      "balance": 1
    }
  })).balance, before);
  await assert.rejects(async () => await store.remove("transfers", {}));
  await assert.rejects(async () => await store.update("transfers", {}, {
    "$set": {
      "reason": "fake"
    }
  }));
});
test('same bet retries exactly once and rejects changed payload', async () => {
  const {
      engine,
      store
    } = await fixture('UBT'),
    r = await engine.prepare('alice', 'test-client-seed', 'prepare-key-0000001');
  const input = {
    roundId: r.id,
    asset: 'UBT',
    amount: '0.01',
    game: 'dice',
    options: {
      threshold: 50
    }
  };
  const first = await engine.bet('alice', 'bet-key-0000000001', input),
    entries = (await store.count("transfers", {}, "n")).n;
  const second = await engine.bet('alice', 'bet-key-0000000001', input);
  assert.deepEqual(JSON.parse(JSON.stringify(first, (_, v) => typeof v === 'bigint' ? String(v) : v)), second);
  assert.equal((await store.count("transfers", {}, "n")).n, entries);
  await assert.rejects(async () => await engine.bet('alice', 'bet-key-0000000001', {
    ...input,
    amount: '0.02'
  }), /Idempotency/);
  assert.equal(seedHash(first.proof.serverSeed), r.commitment);
  const replay = resolveInstant('dice', 10000n, input.options, rng(first.proof.serverSeed, 'test-client-seed', r.id));
  assert.deepEqual(first.result, replay.result);
  assert.equal(first.payout, replay.payout);
});
test('round ownership, self-exclusion and funding reserves enforce atomically', async () => {
  const {
      engine,
      store
    } = await fixture('UBT'),
    r = await engine.prepare('alice', 'test-client-seed', 'prepare-key-0000001');
  const input = {
    roundId: r.id,
    asset: 'UBT',
    amount: '0.01',
    game: 'lottery',
    options: {
      numbers: [1, 2, 3]
    }
  };
  await assert.rejects(async () => await engine.bet('bob', 'wrong-user-key0001', input));
  const house = await store.account('house', 'UBT');
  await store.transfer(house.id,(await store.account('treasury','UBT')).id,house.balance,'test-reserve-removal','test');
  const old = (await store.account('alice', 'UBT')).balance;
  await assert.rejects(async () => await engine.bet('alice', 'bet-key-0000000001', input), /Insufficient/);
  assert.equal((await store.account('alice', 'UBT')).balance, old);
  await engine.exclude('alice', 'exclude-key-000001', 1);
  await assert.rejects(async () => await engine.bet('alice', 'bet-key-0000000002', input), /self-excluded/);
});
test('all instant games produce bounded reproducible results and conserve ledger', async () => {
  const options = {
    bingo: {
      numbers: [1, 2, 3, 4, 5]
    },
    lottery: {
      numbers: [1, 2, 3]
    },
    roulette: {
      type: 'number',
      number: 0
    },
    dice: {
      threshold: 50
    }
  };
  for (const game of CATALOG.filter(x => x.id !== 'blackjack')) {
    const {
        engine,
        store
      } = await fixture('UBT'),
      r = await engine.prepare('alice', 'client-seed-12345', 'prepare-key-000001');
    const result = await engine.bet('alice', 'bet-key-0000000001', {
      roundId: r.id,
      asset: 'UBT',
      amount: '0.01',
      game: game.id,
      options: options[game.id] || {}
    });
    assert.ok(result.payout >= 0n && result.payout <= maxReturn(game.id, 10000n, options[game.id] || {}));
    assert.equal((await store.sum("accounts", "balance", {}, "total")).total, 20000000000n);
    assert.equal((await store.account(r.id, 'UBT', 'escrow')).balance, 0n);
  }
});
test('slot returns exhaustively match disclosed probabilities', () => {
  for (const [game, reels] of [['slot3', 3], ['slot5', 5]]) {
    let total = 0n;
    const n = 6 ** reels;
    for (let sample = 0; sample < n; sample++) {
      let index = sample;
      const random = () => {
        const v = index % 6;
        index = Math.floor(index / 6);
        return v;
      };
      total += resolveInstant(game, 1000n, {}, random).payout;
    }
    assert.ok(Math.abs(Number(total) / (n * 1000) - 35 / 36) < 1e-10);
  }
  assert.equal(WHEEL.reduce((a, b) => a + b, 0) / WHEEL.length, 31 / 32);
  let weight = 0;
  for (let i = 0; i <= 12; i++) {
    let c = 1;
    for (let j = 1; j <= i; j++) c = c * (13 - j) / j;
    weight += c * PLINKO[i] * 4096 * 97 / PLINKO_DENOM;
  }
  assert.ok(Math.abs(weight / 4096 - .97) < 1e-10);
});
test('blackjack natural, push, soft aces, double and hidden state', () => {
  assert.equal(handValue([0, 13, 9]), 12);
  assert.equal(blackjackPayout({
    player: [0, 9],
    dealer: [1, 8],
    doubled: false,
    status: 'settled'
  }, 100n), 250n);
  assert.equal(blackjackPayout({
    player: [0, 9],
    dealer: [13, 22],
    doubled: false,
    status: 'settled'
  }, 100n), 100n);
  const state = {
    player: [5, 4],
    dealer: [9, 6],
    shoe: [9],
    doubled: false,
    status: 'active'
  };
  assert.deepEqual(publicBlackjack(state).dealer, [9, null]);
  assert.equal(publicBlackjack(state).shoe, undefined);
  assert.equal(actBlackjack(state, 'double').status, 'settled');
  assert.equal(blackjackPayout(actBlackjack(state, 'double'), 100n), 400n);
  assert.throws(() => actBlackjack({
    ...state,
    player: [5, 4, 2]
  }, 'double'));
});
test('blackjack uses persisted versioning and encrypted unrevealed shoe', async () => {
  const {
    engine,
    store
  } = await fixture('UBT');
  let round;
  for (let i = 0; i < 30; i++) {
    const prepared = await engine.prepare('alice', 'client-seed-12345', 'prepare-key-00000' + i);
    const result = await engine.bet('alice', 'bet-key-00000000' + i, {
      roundId: prepared.id,
      asset: 'UBT',
      amount: '0.001',
      game: 'blackjack',
      options: {}
    });
    if (result.status === 'active') {
      round = result;
      break;
    }
  }
  assert.ok(round);
  assert.equal(round.proof, undefined);
  assert.equal(round.result.shoe, undefined);
  const persisted = (await store.one("rounds", {
    "id": round.id
  }, {
    "projection": {
      "state": 1
    }
  })).state;
  assert.throws(() => JSON.parse(persisted));
  const done = await engine.blackjack('alice', 'action-key-0000001', {
    roundId: round.id,
    step: 1,
    action: 'stand'
  });
  assert.equal(done.status, 'settled');
  assert.ok(done.proof.serverSeed);
  assert.equal((await store.account(round.id, 'UBT', 'escrow')).balance, 0n);
  await assert.rejects(async () => await engine.blackjack('alice', 'action-key-0000002', {
    roundId: round.id,
    step: 1,
    action: 'stand'
  }));
});
test('concurrent identical bets commit once across independent MongoDB clients',async()=>{
 const {engine,store,env}=await fixture('UBT');
 const {mongoUri}=await import('./mongo-fixture.mjs');
 const other=await Store.open({CASINO_MONGODB_URI:mongoUri,CASINO_MONGODB_DATABASE:store.db.databaseName});
 try{
  const engine2=new Engine(other,env),r=await engine.prepare('alice','concurrent-client-seed','prepare-concurrent-001');
  const input={roundId:r.id,asset:'UBT',amount:'0.001',game:'dice',options:{threshold:50}};
  const results=await Promise.all(Array.from({length:8},(_,i)=>(i%2?engine:engine2).bet('alice','concurrent-bet-key-001',input)));
  const normalized=v=>JSON.parse(JSON.stringify(v,(_,x)=>typeof x==='bigint'?String(x):x));
  for(const result of results)assert.deepEqual(normalized(result),normalized(results[0]));
  assert.equal((await store.count('transfers',{reason:'game-stake'})).n,1n);
  assert.equal((await store.sum('accounts','balance')).total,20000000000n);
 }finally{await other.close();}
});

test('persistent sessions and atomic balances survive client restart',async()=>{
 const {store}=await fixture(),{mongoUri}=await import('./mongo-fixture.mjs');
 const {Identity}=await import('../backend/identity.mjs');
 const identity=new Identity(store,{IDENTITY_BRIDGE_VERIFIED:'true'},{findUser:async()=>({_id:'1234567890abcdef12345678',password:'fixture'}),comparePassword:async()=>true});
 const login=await identity.login({email:'test@example.invalid',password:'fixture'}),name=store.db.databaseName;
 const account=await store.account('precision','ETH');
 await store.insert('fundings',{id:'precise',account:account.id,amount:9000000000000000000n,chain:'test',txid:'precision',output:'0',created:Date.now()});
 await store.close();
 const reopened=await Store.open({CASINO_MONGODB_URI:mongoUri,CASINO_MONGODB_DATABASE:name});
 try{
  assert.equal((await reopened.account('precision','ETH')).balance,9000000000000000000n);
  const nextIdentity=new Identity(reopened,{});
  assert.equal(await nextIdentity.authenticate({headers:{cookie:login.cookie.split(';')[0]}}),login.profile.id);
  await assert.rejects(reopened.insert('fundings',{id:'overflow',account:account.id,amount:1n,chain:'test',txid:'overflow',output:'0',created:Date.now()}),/overflow/);
  assert.equal(await reopened.one('fundings',{id:'overflow'}),null);
 }finally{await reopened.close();}
});

test('concurrent withdrawals cannot overspend and duplicate funding rolls back',async()=>{
 const {store,engine}=await fixture(),payments=new Payments(engine),account=await store.account('alice','USDT');
 const outcomes=await Promise.allSettled([0,1].map(i=>payments.requestWithdrawal('alice','withdraw-concurrent-'+i,{asset:'USDT',amount:'7500',destination:'0x'+'a'.repeat(40)})));
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await store.account('alice','USDT')).balance,2500000000n);
 const before=(await store.account('alice','USDT')).balance;
 await assert.rejects(store.insert('fundings',{id:'duplicate-economic-id',account:account.id,amount:1n,chain:'test',txid:'alice'.repeat(20),output:'0',created:Date.now()}));
 assert.equal((await store.account('alice','USDT')).balance,before);
});

test('storage rejects missing configuration and original HSIT database target',async()=>{
 await assert.rejects(Store.open({}),/not configured/);
 await assert.rejects(Store.open({MONGO_URI:'mongodb://localhost',CASINO_MONGODB_DATABASE:'hsit_app'}),/isolated/);
});
