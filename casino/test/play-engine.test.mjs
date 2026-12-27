import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {makeStore} from './mongo-fixture.mjs';
import {PlayEngine} from '../backend/play-engine.mjs';

test('free token outcomes are debited and credited exactly once', async()=>{
 const store=await makeStore(),player='casino:'+randomUUID(),play=new PlayEngine(store);
 await store.insert('players',{id:player},false);
 await store.insert('play_tokens',{player,balance:100_000_000n,granted:100_000_000n,unitScale:1_000_000n,created:Date.now()},false);
 const cases=[
  ['dice',{threshold:50}],
  ['roulette',{type:'red',number:0}],
  ['plinko',{}],['slot3',{}],['slot5',{}],['wheel',{}],
  ['bingo',{numbers:[1,2,3,4,5]}],
  ['lottery',{numbers:[1,2,3]}]
 ];
 for(const [game,options] of cases){
   const key=randomUUID(),input={asset:'PLAY',amount:'1',game,options,clientSeed:'test-seed'};
   const before=(await store.one('play_tokens',{player},{})).balance;
   const result=await play.play(player,key,input);
   const after=(await store.one('play_tokens',{player},{})).balance;
   assert.equal(after,before-1_000_000n+BigInt(result.payout),game);
   assert.deepEqual(await play.play(player,key,input),result,'retry is idempotent: '+game);
   assert.equal((await store.one('play_tokens',{player},{})).balance,after);
 }
});
