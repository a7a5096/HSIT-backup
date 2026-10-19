import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStore } from './mongo-fixture.mjs';
import { AccessGate } from '../backend/access-gate.mjs';
import { FreshIdentity } from '../backend/fresh-identity.mjs';

test('registration requires a one-time invite and skill test gates play state', async () => {
  const store=await makeStore(), gate=new AccessGate(store), identity=new FreshIdentity(store,{}, {accessGate:gate});
  await assert.rejects(identity.register({email:'a@example.invalid',username:'alpha',password:'correct-horse-battery-staple',inviteCode:'not-valid'}),{status:403});
  const invite=await gate.createInvite({days:1});
  const session=await identity.register({email:'a@example.invalid',username:'alpha',password:'correct-horse-battery-staple',inviteCode:invite.code});
  await assert.rejects(identity.register({email:'b@example.invalid',username:'beta',password:'correct-horse-battery-staple',inviteCode:invite.code}),{status:403});
  const player=await store.one('players',{id:session.profile.id},{});
  assert.equal(player.skill_verified_at,0n);
  const challenge=await gate.createChallenge(session.profile.id);
  const m=challenge.question.match(/\((\d+) × (\d+)\) \+ (\d+) − (\d+)/);
  const answer=Number(m[1])*Number(m[2])+Number(m[3])-Number(m[4]);
  assert.deepEqual(await gate.answerChallenge(session.profile.id,{id:challenge.id,answer}),{verified:true});
  assert.ok((await store.one('players',{id:session.profile.id},{})).skill_verified_at>0n);
});


test('failed skill answers persist and enforce the per-question attempt limit',async()=>{
  const store=await makeStore(),gate=new AccessGate(store);
  await store.insert('players',{id:'casino:attempts'},false);
  const q=await gate.createChallenge('casino:attempts');
  for(let i=0;i<3;i++)await assert.rejects(gate.answerChallenge('casino:attempts',{id:q.id,answer:-1}),{status:400});
  const row=await store.one('skill_challenges',{id:q.id},{});
  assert.equal(row.attempts,3n);
  await assert.rejects(gate.answerChallenge('casino:attempts',{id:q.id,answer:0}),{status:429});
});
