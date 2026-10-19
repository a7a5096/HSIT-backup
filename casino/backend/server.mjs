import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { Store, json } from './store.mjs';
import { Engine, releaseReadiness } from './engine.mjs';
import { Payments, verifyWebhook } from './payments.mjs';
import { Identity } from './identity.mjs';
import { CATALOG, publicBlackjack } from './games.mjs';
const root=resolve(import.meta.dirname,'../dist');
const store=new Store(process.env.DATABASE_PATH||resolve(import.meta.dirname,'../data/hsit.sqlite'));
const engine=new Engine(store,process.env),payments=new Payments(engine);
const identity=new Identity(store,process.env);
const publicOrigin=process.env.PUBLIC_ORIGIN;
const bad=(status,message)=>Object.assign(Error(message),{status});
const reply=(response,status,value)=>{response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});response.end(json(value));};
async function body(request){let raw='';for await(const chunk of request){raw+=chunk;if(Buffer.byteLength(raw)>16384)throw bad(413,'Request too large');}return raw;}
function admin(request){
  const expected=process.env.OPERATIONS_TOKEN,actual=request.headers.authorization?.replace(/^Bearer /,'');
  if(!expected||expected.length<32||typeof actual!=='string'||actual.length!==expected.length||!timingSafeEqual(Buffer.from(actual),Buffer.from(expected)))throw bad(403,'Operations authorization required');
}
const rate=new Map();
function limit(request){
  const id=request.socket.remoteAddress||'unknown',now=Date.now(),bucket=rate.get(id);
  if(!bucket||bucket.expires<now)rate.set(id,{count:1,expires:now+60000});else if(++bucket.count>120)throw bad(429,'Rate limit exceeded');
  if(rate.size>10000)for(const [key,value]of rate)if(value.expires<now)rate.delete(key);
}
async function handle(request,response){
  response.setHeader('X-Content-Type-Options','nosniff');response.setHeader('Referrer-Policy','no-referrer');response.setHeader('X-Frame-Options','DENY');
  response.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try{
    limit(request);const url=new URL(request.url,'http://localhost'),path=url.pathname;
    if(path==='/healthz')return reply(response,200,{service:'HSIT-backup',status:'running',wagering:releaseReadiness(process.env).ready?'configured':'closed'});
    if(path==='/api/status.json'&&request.method==='GET')return reply(response,200,{...releaseReadiness(process.env),catalog:CATALOG,mode:'real-money',authentication:'read-only-mongo-identity',identityConfigured:identity.configured()});
    if(!path.startsWith('/api/')){
      if(request.method!=='GET'&&request.method!=='HEAD')throw bad(405,'Method not allowed');
      const file=resolve(root,'.'+(path==='/'?'/index.html':decodeURIComponent(path)));if(!file.startsWith(root+'/'))throw bad(404,'Not found');
      const data=await readFile(file);const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.json':'application/json','.png':'image/png','.zip':'application/zip'}[extname(file)]||'application/octet-stream';
      response.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-cache'});response.end(request.method==='HEAD'?undefined:data);return;
    }
    const modifying=request.method==='POST';
    if(modifying&&!path.startsWith('/api/provider/')&&!path.startsWith('/api/operations/')){
      if(!publicOrigin||request.headers.origin!==publicOrigin||request.headers['x-hsit-request']!=='1')throw bad(403,'Same-origin request required');
    }
    let raw='',input={};if(modifying){if(!String(request.headers['content-type']).startsWith('application/json'))throw bad(415,'JSON required');raw=await body(request);input=JSON.parse(raw);}
    if(path==='/api/session/login'&&modifying){
      const session=await identity.login(input);response.setHeader('Set-Cookie',session.cookie);return reply(response,200,{success:true,user:session.profile,expires:session.expires});
    }
    if(path==='/api/session/logout'&&modifying){response.setHeader('Set-Cookie',identity.logout(request));return reply(response,200,{success:true});}
    if(path.startsWith('/api/provider/')&&modifying){
      verifyWebhook(raw,request.headers['x-provider-timestamp'],request.headers['x-provider-signature'],process.env.WEBHOOK_SECRET);
      if(path==='/api/provider/deposit')return reply(response,200,payments.depositEvent(input));
      if(path==='/api/provider/withdrawal')return reply(response,200,payments.withdrawalEvent(input));
      throw bad(404,'Provider endpoint not found');
    }
    if(path==='/api/operations/dispatch'&&modifying){admin(request);return reply(response,200,await payments.dispatchWithdrawal(input.withdrawalId));}
    const user=identity.authenticate(request),key=request.headers['idempotency-key'];
    if(path==='/api/session'&&request.method==='GET')return reply(response,200,{id:user});
    if(request.method==='GET'){
      if(path==='/api/account'){
        const row=store.one("SELECT * FROM rounds WHERE player=? AND status='active'",user);
        const active=row?{id:row.id,step:Number(row.step),asset:row.asset,stake:row.stake,commitment:row.commitment,status:'active',game:'blackjack',result:publicBlackjack(engine.unseal(row.state,row.id))}:null;
        return reply(response,200,{balances:engine.balances(user),active,limits:store.query('SELECT asset,daily_loss_limit,daily_wager_limit,maximum_stake FROM limits WHERE player=?',user)});
      }
      if(path==='/api/requests'){
        const key=url.searchParams.get('key');if(!key||key.length>100)throw bad(400,'Request key required');
        const outcome=store.one('SELECT response FROM requests WHERE player=? AND key=?',user,key);return reply(response,200,{found:!!outcome,response:outcome?JSON.parse(outcome.response):null});
      }
      if(path==='/api/history')return reply(response,200,store.query("SELECT id,result,created FROM rounds WHERE player=? AND status='settled' ORDER BY created DESC LIMIT 100",user).map(x=>JSON.parse(x.result)));
      throw bad(404,'Endpoint not found');
    }
    if(!modifying)throw bad(405,'Method not allowed');
    const actions={
      '/api/rounds/prepare':()=>engine.prepare(user,input.clientSeed,key),
      '/api/rounds/bet':()=>engine.bet(user,key,input),
      '/api/rounds/blackjack':()=>engine.blackjack(user,key,input),
      '/api/account/exclude':()=>engine.exclude(user,key,input.days),
      '/api/wallet/address':()=>payments.depositAddress(user,input.asset),
      '/api/wallet/withdraw':()=>payments.requestWithdrawal(user,key,input)
    };
    if(!actions[path])throw bad(404,'Endpoint not found');return reply(response,200,await actions[path]());
  }catch(error){
    const status=error.status||(/unavailable|not configured|incomplete/.test(error.message)?503:error.code==='ENOENT'?404:400);
    reply(response,status,{error:status>=500?'Service is not configured for this operation':error.message});
  }
}
const server=createServer(handle);server.requestTimeout=30000;server.headersTimeout=15000;server.keepAliveTimeout=5000;
server.listen(Number(process.env.PORT||10000),'0.0.0.0',()=>console.log('HSIT-backup listening port='+server.address().port+'; wagering '+(releaseReadiness(process.env).ready?'configured':'closed')));
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>server.close(async()=>{await identity.close();store.close();process.exit(0);}));
