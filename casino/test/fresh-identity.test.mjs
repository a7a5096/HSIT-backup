import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStore } from './mongo-fixture.mjs';
import { FreshIdentity } from '../backend/fresh-identity.mjs';
import { AccessGate } from '../backend/access-gate.mjs';

test('fresh users receive no legacy identities, balances or wallets', async () => {
  const store = await makeStore();
  const gate = new AccessGate(store), identity = new FreshIdentity(store, {}, {accessGate:gate});
  const invite = await gate.createInvite({days:1});
  const session = await identity.register({email:'new@example.invalid',username:'newplayer',password:'correct-horse-battery-staple',inviteCode:invite.code});
  assert.match(session.profile.id, /^casino:/);
  const old = await store.find('casino_users', {});
  assert.equal(old.length, 1);
  assert.equal(old[0].status,'unverified');
  assert.equal((await store.find('addresses', {})).length,0);
  assert.equal((await store.find('accounts', {})).length,0);
  const req = {headers:{cookie: session.cookie.split(';')[0]}};
  assert.equal(await identity.authenticate(req),session.profile.id);
  const duplicateInvite=await gate.createInvite({days:1});
  await assert.rejects(identity.register({email:'new@example.invalid',username:'another',password:'correct-horse-battery-staple',inviteCode:duplicateInvite.code}),{status:409});
  await assert.rejects(identity.login({email:'legacy@example.invalid',password:'correct-horse-battery-staple'}),{status:401});
  await identity.logout(req);
  await assert.rejects(identity.authenticate(req),{status:401});
});
test('new casino login requires valid password and blocks legacy-session ids',async()=>{
  const store=await makeStore(), gate=new AccessGate(store), identity=new FreshIdentity(store,{}, {accessGate:gate});
  const invite=await gate.createInvite({days:1});
  await identity.register({email:'owned@example.invalid',username:'owned',password:'separate-strong-passphrase',inviteCode:invite.code});
  await assert.rejects(identity.login({email:'owned@example.invalid',password:'incorrect'}),{status:401});
  const invite2=await gate.createInvite({days:1});
  await assert.rejects(identity.register({email:'short@example.invalid',username:'short',password:'too-short',inviteCode:invite2.code}),{status:400});
  const valid=await identity.login({email:'owned@example.invalid',password:'separate-strong-passphrase'});
  assert.match(valid.profile.id,/^casino:/);
});
