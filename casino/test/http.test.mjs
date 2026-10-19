import { mongoUri } from './mongo-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
test('API starts closed, refuses unsigned callbacks and cross-origin writes',async()=>{
  const temporary=await mkdtemp(join(tmpdir(),'hsit-api-test-'));
  // This is an isolated API test process, not a browser preview or a deployed service.
  const child=spawn(process.execPath,['backend/server.mjs'],{cwd:new URL('..',import.meta.url),env:{PATH:process.env.PATH,PORT:'0',CASINO_MONGODB_URI:mongoUri,CASINO_MONGODB_DATABASE:'hsit_casino_http_test',PUBLIC_ORIGIN:'https://casino.invalid'},stdio:['ignore','pipe','pipe']});
  let output='';
  const ready=new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{output+=chunk;const m=output.match(/port=(\d+)/);if(m)resolve(Number(m[1]));});child.once('error',reject);child.stderr.on('data',chunk=>{output+=chunk;});child.once('exit',()=>reject(Error('Test server exited before ready: '+output)));});
  try{
    const port=await ready,base='http://127.0.0.1:'+port;
    const status=await fetch(base+'/api/status.json').then(r=>r.json());assert.equal(status.ready,false);assert.equal(status.catalog.length,9);
    assert.equal((await fetch(base+'/healthz')).status,200);
    assert.equal((await fetch(base+'/api/rounds/bet',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://evil.invalid','x-hsit-request':'1'},body:'{}'})).status,403);
    assert.equal((await fetch(base+'/api/provider/deposit',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,503);
    assert.equal((await fetch(base+'/api/session/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://casino.invalid','x-hsit-request':'1'},body:'{"email":"x@example.invalid","password":"unused-test-value"}'})).status,401);
    const index=await fetch(base+'/');assert.equal(index.status,200);assert.match(index.headers.get('content-security-policy'),/script-src 'self'/);
    assert.equal((await fetch(base+'/api/account')).status,401);
  }finally{
    const exited=once(child,'exit');child.kill('SIGTERM');await exited;await rm(temporary,{recursive:true,force:true});
  }
});
