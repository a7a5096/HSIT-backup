import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Store } from '../backend/store.mjs';
import { Identity } from '../backend/identity.mjs';

test('source-compatible bcrypt login reads only the supplied account projection',async()=>{
  const password='fixture-password-123',hashed=await bcrypt.hash(password,10),store=new Store();let calls=0;
  const identity=new Identity(store,{IDENTITY_BRIDGE_VERIFIED:'true'},{findUser:async(email,projection)=>{
    calls++;assert.equal(email,'test@example.invalid');assert.deepEqual(projection,{_id:1,email:1,username:1,password:1});
    return {_id:'1234567890abcdef12345678',email,username:'test',password:hashed,balances:{ubt:1000}};
  }});
  const result=await identity.login({email:'Test@Example.Invalid',password});
  assert.equal(calls,1);assert.equal(result.profile.id,'hsit:1234567890abcdef12345678');assert.equal(result.profile.password,undefined);assert.equal(result.profile.balances,undefined);
  assert.match(result.cookie,/HttpOnly; Secure; SameSite=Strict/);
  const token=result.cookie.split(';')[0].split('=')[1],persisted=store.one('SELECT hash FROM sessions');assert.notEqual(persisted.hash,token);
  const request={headers:{cookie:result.cookie.split(';')[0]}};assert.equal(identity.authenticate(request),result.profile.id);
  assert.equal(store.one('SELECT kyc FROM players WHERE id=?',result.profile.id).kyc,'pending');
  assert.equal(store.query('SELECT * FROM accounts').length,0);assert.equal(store.query('SELECT * FROM transfers').length,0);
  identity.logout(request);assert.throws(()=>identity.authenticate(request),/expired/);
});

test('unknown users, bad passwords, oversized bcrypt input and legacy JWTs fail closed',async()=>{
  const store=new Store(),identity=new Identity(store,{IDENTITY_BRIDGE_VERIFIED:'true'},{findUser:async()=>null,comparePassword:async()=>false});
  await assert.rejects(identity.login({email:'test@example.invalid',password:'wrong'}),/Invalid email or password/);
  await assert.rejects(identity.login({email:'test@example.invalid',password:'x'.repeat(73)}),/Invalid sign-in fields/);
  assert.throws(()=>identity.authenticate({headers:{'x-auth-token':'legacy-jwt-is-not-a-casino-session'}}),/Sign in required/);
});

test('sessions expire and duplicate cookie values are rejected',async()=>{
  let now=1000000;const identity=new Identity(new Store(),{IDENTITY_BRIDGE_VERIFIED:'true'},{clock:()=>now,findUser:async()=>({_id:'1234567890abcdef12345678',password:'hash'}),comparePassword:async()=>true});
  const session=await identity.login({email:'test@example.invalid',password:'fixture'}),cookie=session.cookie.split(';')[0];
  assert.throws(()=>identity.authenticate({headers:{cookie:cookie+'; '+cookie}}),/Sign in required/);
  now+=3600001;assert.throws(()=>identity.authenticate({headers:{cookie}}),/expired/);
});

test('unconfigured identity does not attempt an original-server login',async()=>{
  let called=false;const identity=new Identity(new Store(),{},{findUser:async()=>{called=true;}});
  await assert.rejects(identity.login({email:'test@example.invalid',password:'fixture'}),/not configured/);assert.equal(called,false);
});
