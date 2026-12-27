import {randomUUID} from 'node:crypto';
import {newSeed,seedHash,rng,validate,resolveInstant,startBlackjack,actBlackjack,blackjackPayout,publicBlackjack} from './games.mjs';
const check=(v,m)=>{if(!v)throw Error(m)};
const PLAY_SCALE=1_000_000n;
const scaledAmount=value=>String(BigInt(value)*PLAY_SCALE);
function scaleResponse(value){
 const response=JSON.parse(value);
 for(const field of ['stake','payout'])if(response[field]!==undefined&&response[field]!==null)response[field]=scaledAmount(response[field]);
 return JSON.stringify(response);
}
export class PlayEngine {
 constructor(store){this.store=store}
 async ensureUnits(player){
  return this.store.transaction(async()=>{
   const wallet=await this.store.one('play_tokens',{player},{});
   check(wallet,'Play token wallet not found');
   if(wallet.unitScale===PLAY_SCALE)return wallet;
   check(wallet.unitScale===undefined||wallet.unitScale===null,'Unsupported play token unit scale');
   const rounds=await this.store.find('play_rounds',{player},{});
   for(const round of rounds){
    const fields={};
    if(round.stake!==undefined&&round.stake!==null&&BigInt(round.stake)>0n)fields.stake=BigInt(round.stake)*PLAY_SCALE;
    if(round.response)fields.response=scaleResponse(round.response);
    if(Object.keys(fields).length)await this.store.update('play_rounds',{id:round.id},{$set:fields});
   }
   const updated={balance:BigInt(wallet.balance||0n)*PLAY_SCALE,granted:BigInt(wallet.granted||0n)*PLAY_SCALE,unitScale:PLAY_SCALE};
   await this.store.update('play_tokens',{player},{$set:updated});
   return {...wallet,...updated};
  });
 }
 async balance(player){
  const wallet=await this.ensureUnits(player),n=wallet.balance,whole=n/PLAY_SCALE;
  const fraction=(n%PLAY_SCALE).toString().padStart(6,'0').replace(/0+$/,'').padEnd(2,'0');
  return whole.toString()+'.'+fraction;
 }
 async play(player,key,input){
  await this.ensureUnits(player);
  check(typeof key==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(key),'Request key required');
  check(input.asset==='PLAY','Play tokens only');
  check(typeof input.amount==='string'&&/^[1-9][0-9]{0,5}$/.test(input.amount),'Stake must be a whole number from 1 to 999999');
  validate(input.game,input.options);
  const stake=BigInt(input.amount)*PLAY_SCALE,s=this.store;
  return s.transaction(async()=>{
   const existing=await s.one('play_rounds',{player,key},{});
   if(existing){check(existing.request===JSON.stringify(input),'Request key reused');return JSON.parse(existing.response)}
   const p=await s.one('players',{id:player},{});
   check(p&&p.excluded_until<BigInt(Date.now()),'Account self-excluded');
   const wallet=await s.one('play_tokens',{player},{});
   check(wallet&&wallet.balance>=stake,'Insufficient play tokens');
   check(!(await s.one('play_rounds',{player,status:'active'},{})),'Finish active blackjack round first');
   const id=randomUUID(),seed=newSeed(),random=rng(seed,input.clientSeed||'',id);
   let payout=0n,result,status='settled',state=null;
   if(input.game==='blackjack'){
    state=startBlackjack(random);status=state.status;result=publicBlackjack(state);
    if(status==='settled')payout=blackjackPayout(state,stake);
   }else{const outcome=resolveInstant(input.game,stake,input.options,random);payout=outcome.payout;result=outcome.result;}
   const response={id,game:input.game,asset:'PLAY',stake:String(stake),payout:String(payout),status,result,step:status==='active'?1:0,commitment:seedHash(seed),seed:status==='settled'?seed:undefined};
   await s.update('play_tokens',{player},{$inc:{balance:payout-stake}});
   await s.insert('play_rounds',{id,player,key,request:JSON.stringify(input),response:JSON.stringify(response),status,stake,state:state?JSON.stringify(state):null,seed,created:Date.now()},false);
   return response;
  });
 }
 async blackjack(player,key,input){
  await this.ensureUnits(player);
  check(typeof key==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(key),'Request key required');
  const s=this.store;
  return s.transaction(async()=>{
   const previous=await s.one('play_rounds',{player,key},{});
   if(previous){check(previous.request===JSON.stringify(input),'Request key reused');return JSON.parse(previous.response)}
   const round=await s.one('play_rounds',{id:input.roundId,player},{});
   check(round&&round.status==='active','No active play-token blackjack round');
   check(Number(JSON.parse(round.response).step)===input.step,'Round changed');
   const old=JSON.parse(round.response);
   if(!round.stake||round.stake<=0n){
    const recovered=BigInt(old.stake||input.stake||0);
    check(recovered>0n,'Invalid stake');
    await s.update('play_rounds',{id:round.id},{$set:{stake:recovered}});
    round.stake=recovered;
   }
   const state=JSON.parse(round.state),wallet=await s.one('play_tokens',{player},{});
   if(input.action==='double')check(wallet.balance>=round.stake,'Insufficient play tokens to double');
   const next=actBlackjack(state,input.action);
   const payout=next.status==='settled'?blackjackPayout(next,round.stake):0n;
   const response={...old,game:'blackjack',status:next.status,step:old.step+1,result:publicBlackjack(next),payout:String(payout),seed:next.status==='settled'?round.seed:undefined};
   await s.update('play_tokens',{player},{$inc:{balance:payout-(input.action==='double'?round.stake:0n)}});
   await s.update('play_rounds',{id:round.id},{$set:{status:next.status,state:JSON.stringify(next),response:JSON.stringify(response)}});
   await s.insert('play_rounds',{id:randomUUID(),player,key,request:JSON.stringify(input),response:JSON.stringify(response),status:'action',created:Date.now()},false);
   return response;
  });
 }
 async abandonBlackjack(player,key,input){
  await this.ensureUnits(player);
  check(typeof key==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(key),'Request key required');
  return this.store.transaction(async()=>{
   const round=await this.store.one('play_rounds',{id:input.roundId,player,status:'active'},{});
   check(round,'No active play-token blackjack round');
   const old=JSON.parse(round.response),stake=BigInt(round.stake||old.stake||input.stake||0);
   check(stake>0n,'Invalid stake');
   const response={...old,game:'blackjack',status:'settled',payout:String(stake),step:Number(old.step||0)+1,seed:round.seed};
   await this.store.update('play_tokens',{player},{$inc:{balance:stake}});
   await this.store.update('play_rounds',{id:round.id,status:'active'},{$set:{status:'settled',response:JSON.stringify(response)}});
   return response;
  });
 }
}
