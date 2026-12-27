import { MongoClient, Long } from 'mongodb';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export const ASSETS = Object.freeze({BTC:8, ETH:18, USDT:6, UBT:6});
export function atomicAmount(text, asset) {
  if (!Object.hasOwn(ASSETS,asset) || typeof text !== 'string' || !/^(0|[1-9]\d*)(\.\d+)?$/.test(text)) throw Error('Invalid asset or amount');
  const [whole,fraction=''] = text.split('.'), precision = ASSETS[asset];
  if(fraction.length > precision) throw Error('Amount has too many decimal places');
  const n = BigInt(whole)*10n**BigInt(precision) + BigInt(fraction.padEnd(precision,'0') || '0');
  if(n<=0n || n>9_000_000_000_000_000_000n) throw Error('Amount is outside supported limits');
  return n;
}
export const json = value => JSON.stringify(value,(_,v)=>typeof v==='bigint'?v.toString():v);
const MAX=9_000_000_000_000_000_000n;
const immutable=new Set(['transfers','fundings','outflows','audit']);
const defaults={
 accounts:{balance:0n},players:{kyc:'pending',age_verified:0n,skill_verified_at:0n,jurisdiction:null,aml:'pending',excluded_until:0n,daily_loss_limit:0n,daily_wager_limit:0n,maximum_stake:0n,session_expires:0n},
 limits:{daily_loss_limit:0n,daily_wager_limit:0n,maximum_stake:0n},activity:{wager:0n,loss:0n,at_risk:0n},rounds:{step:0n,status:'prepared'},
 round_wagers:{},play_rounds:{stake:0n},play_tokens:{balance:0n,granted:0n},casino_users:{},invites:{},skill_challenges:{},wallet_keys:{},requests:{},audit:{},withdrawals:{},deposits:{credited:0n},addresses:{},fundings:{},outflows:{},transfers:{},sessions:{},locks:{}
};
const unique={play_rounds:[['id'],['player','key']],play_tokens:[['player']],casino_users:[['id'],['email'],['username']],invites:[['id'],['code_hash']],skill_challenges:[['id']],wallet_keys:[['id'],['player','chain'],['chain','address']],accounts:[['id'],['owner','asset','bucket']],players:[['id']],limits:[['player','asset']],activity:[['player','asset','day']],round_wagers:[['round_id','day']],rounds:[['id']],requests:[['player','key']],withdrawals:[['id']],deposits:[['id'],['chain','txid','player','asset']],addresses:[['id'],['chain','address','asset'],['player','asset']],fundings:[['id'],['chain','txid','output']],outflows:[['id'],['provider_reference']],transfers:[['id']],sessions:[['hash']],audit:[['id']]};
function encode(v){
 if(typeof v==='bigint'||typeof v==='number'){if(typeof v==='number'&&!Number.isSafeInteger(v))throw Error('Integer required');const n=BigInt(v);if(n>MAX||n< -MAX)throw Error('Integer overflow');return Long.fromBigInt(n);}
 if(Array.isArray(v))return v.map(encode);
 if(v&&typeof v==='object'&&!(v instanceof Date)&&!v._bsontype)return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]));
 return v;
}
function decode(v){if(Long.isLong(v))return v.toBigInt();if(Array.isArray(v))return v.map(decode);if(v&&typeof v==='object'&&!v._bsontype&&!(v instanceof Date))return Object.fromEntries(Object.entries(v).filter(([k])=>k!=='_id').map(([k,x])=>[k,decode(x)]));return v;}
const requireValue=(ok,message)=>{if(!ok)throw Error(message);};
export class Store {
 constructor(client,db){this.client=client;this.db=db;this.context=new AsyncLocalStorage();}
 static async open(env=process.env){
  const uri=env.CASINO_MONGODB_URI||env.MONGODB_URI||env.MONGO_URI;
  requireValue(uri,'MongoDB persistence is not configured');
  const name=env.CASINO_MONGODB_DATABASE||'hsit_casino';
  requireValue(/^hsit_casino(?:_[a-zA-Z0-9_]+)?$/.test(name),'Casino database must be isolated from original HSIT');
  const client=new MongoClient(uri,{maxPoolSize:20,serverSelectionTimeoutMS:10000,connectTimeoutMS:10000,promoteLongs:false});
  try{
   await client.connect();const hello=await client.db('admin').command({hello:1});
   requireValue(hello.setName||hello.msg==='isdbgrid','MongoDB replica set or sharded cluster required for transactions');
   const store=new Store(client,client.db(name));await store.initialize();return store;
  }catch(error){await client.close();throw error;}
 }
 async initialize(){
  for(const name of Object.keys(defaults)){
   try{await this.db.createCollection(name);}catch(e){if(e.code!==48)throw e;}
   for(const fields of unique[name]||[])await this.db.collection(name).createIndex(Object.fromEntries(fields.map(k=>[k,1])),{unique:true});
  }
  await this.db.collection('rounds').createIndex({player:1},{unique:true,partialFilterExpression:{status:'active'},name:'one_active_round'});
  await this.db.collection('rounds').createIndex({player:1,status:1,created:-1});
  await this.db.collection('sessions').createIndex({expires:1});
  // One shared write serializes financial/config/session transactions across processes.
  // Deliberately conservative until per-player/house locking is load-tested.
  await this.db.collection('locks').updateOne({_id:'ledger'},{$setOnInsert:{version:Long.ZERO}},{upsert:true});
  await this.transaction(async()=>{}); // Verify transaction support before accepting traffic.
 }
 collection(name){requireValue(Object.hasOwn(defaults,name),'Unknown collection');return this.db.collection(name);}
 options(){return this.context.getStore()?{session:this.context.getStore()}:{};}
 async transaction(fn){
  if(this.context.getStore())return fn();
  const session=this.client.startSession();
  try{return await session.withTransaction(()=>this.context.run(session,async()=>{
   await this.collection('locks').updateOne({_id:'ledger'},{$inc:{version:Long.ONE}},{session});
   return await fn();
  }),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},readPreference:'primary',maxCommitTimeMS:15000});}finally{await session.endSession();}
 }
 async find(name,filter={},options={}){return decode(await this.collection(name).find(encode(filter),{...options,...this.options()}).toArray());}
 async one(name,filter={},options={}){return decode(await this.collection(name).findOne(encode(filter),{...options,...this.options()}));}
 async sum(name,field,filter={},alias='total'){
  let total=0n;
  const cursor=this.collection(name).find(encode(filter),{projection:{[field]:1,_id:0},...this.options()});
  for await(const row of cursor){const value=row[field];if(value!==undefined){requireValue(Long.isLong(value),'Stored amount is not an exact integer');total+=value.toBigInt();}}
  return {[alias]:total};
 }
 async count(name,filter={},alias='n'){return {[alias]:BigInt(await this.collection(name).countDocuments(encode(filter),this.options()))};}
 validate(name,row){
  if(name==='accounts')requireValue(Object.hasOwn(ASSETS,row.asset)&&row.balance>=0n&&row.balance<=MAX,'Invalid account balance or asset');
  for(const key of ['amount','stake'])if(row[key]!=null)requireValue(BigInt(row[key])>0n&&BigInt(row[key])<=MAX,'Invalid '+key);
  if(name==='activity')requireValue(row.at_risk>=0n&&row.wager>=0n&&row.loss>=0n,'Invalid activity balance');
  if(name==='limits')for(const k of ['daily_loss_limit','daily_wager_limit','maximum_stake'])requireValue(BigInt(row[k])>=0n,'Invalid limit');
 }
 async insert(name,document,ignore=false){return this.transaction(async()=>{
  const row={...defaults[name],...document};
  if(ignore){
   for(const keys of unique[name]||[]){if(keys.every(k=>row[k]!=null)){const old=await this.one(name,Object.fromEntries(keys.map(k=>[k,row[k]])));if(old)return {inserted:false};}}
  }
  this.validate(name,row);
  if(name==='fundings'||name==='outflows'){
   const account=await this.one('accounts',{id:row.account});requireValue(account,'Unknown account');
   await this.moveBalance(account,BigInt(row.amount)*(name==='outflows'?-1n:1n));
  }
  await this.collection(name).insertOne(encode(row),this.options());return {inserted:true};
 });}
 async update(name,filter,operations){
  requireValue(!immutable.has(name),'Immutable ledger or audit');
  requireValue(name!=='accounts','Account balances can only change through ledger operations');
  return this.transaction(async()=>{
   const result=await this.collection(name).updateMany(encode(filter),encode(operations),this.options());
   for(const row of await this.find(name,filter))this.validate(name,row);
   return result.modifiedCount;
  });
 }
 async increment(name,filter,increments,initial){return this.transaction(async()=>{
  const row=await this.one(name,filter);
  if(!row)return this.insert(name,initial);
  return this.update(name,filter,{$inc:increments});
 });}
 async remove(name,filter){requireValue(name==='sessions','Immutable ledger or protected collection');return this.transaction(()=>this.collection(name).deleteMany(encode(filter),this.options()));}
 async account(owner,asset,bucket='available'){return this.transaction(async()=>{
  requireValue(Object.hasOwn(ASSETS,asset),'Unsupported asset');
  const filter={owner,asset,bucket},old=await this.one('accounts',filter);if(old)return old;
  const row={id:randomUUID(),...filter,balance:0n};await this.insert('accounts',row);return row;
 });}
 async moveBalance(account,delta){
  const balance=account.balance+delta;requireValue(balance>=0n,'Insufficient funds');requireValue(balance<=MAX,'Balance overflow');
  const result=await this.collection('accounts').updateOne({id:account.id,balance:encode(account.balance)},{$set:{balance:encode(balance)}},this.options());
  requireValue(result.modifiedCount===1,'Account changed concurrently');
 }
 async transfer(debit,credit,amount,reason,reference){
  if(amount===0n)return;requireValue(typeof amount==='bigint'&&amount>0n&&amount<=MAX,'Invalid transfer amount');
  return this.transaction(async()=>{
   requireValue(debit!==credit,'Same account transfer');const a=await this.one('accounts',{id:debit}),b=await this.one('accounts',{id:credit});
   requireValue(a&&b&&a.asset===b.asset,'Asset mismatch or missing account');
   await this.moveBalance(a,-amount);await this.moveBalance(b,amount);
   await this.insert('transfers',{id:randomUUID(),debit,credit,amount,reason,reference,created:Date.now()});
  });
 }
 async audit(event,actor,reference){return this.insert('audit',{id:randomUUID(),event,actor,reference,created:Date.now()});}
 async ping(){await this.db.command({ping:1});}
 async close(){await this.client.close();}
}
