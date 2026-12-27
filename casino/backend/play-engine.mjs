import {randomUUID} from 'node:crypto';
import {newSeed,seedHash,rng,validate,resolveInstant,startBlackjack,actBlackjack,blackjackPayout,publicBlackjack} from './games.mjs';
const check=(v,m)=>{if(!v)throw Error(m)};
export class PlayEngine {
 constructor(store){this.store=store}
 async play(player,key,input){
  check(typeof key==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(key),'Request key required');
  check(input.asset==='PLAY','Play tokens only');
  check(typeof input.amount==='string'&&/^[1-9][0-9]{0,5}$/.test(input.amount),'Stake must be a whole number from 1 to 999999');
  validate(input.game,input.options);
  const stake=BigInt(input.amount),s=this.store;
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
   }else{const outcome=resolveInstant(input.game,stake,input.options,random);payout=outcome.payout;result=outcome.result;
    // PLAY tokens are whole units. Preserve a visible non-zero return when a
    // positive normalized Plinko outcome truncates below one PLAY token.
    if(input.game==='plinko'&&payout===0n&&result.multiplierNumerator>0)payout=1n;
   }
   const response={id,asset:'PLAY',stake:String(stake),payout:String(payout),status,result,step:status==='active'?1:0,commitment:seedHash(seed),seed:status==='settled'?seed:undefined};
   await s.update('play_tokens',{player},{$inc:{balance:payout-stake}});
   await s.insert('play_rounds',{id,player,key,request:JSON.stringify(input),response:JSON.stringify(response),status,stake,state:state?JSON.stringify(state):null,seed,created:Date.now()},false);
   return response;
  });
 }
 async blackjack(player,key,input){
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
   const response={...old,status:next.status,step:old.step+1,result:publicBlackjack(next),payout:String(payout),seed:next.status==='settled'?round.seed:undefined};
   await s.update('play_tokens',{player},{$inc:{balance:payout-(input.action==='double'?round.stake:0n)}});
   await s.update('play_rounds',{id:round.id},{$set:{status:next.status,state:JSON.stringify(next),response:JSON.stringify(response)}});
   await s.insert('play_rounds',{id:randomUUID(),player,key,request:JSON.stringify(input),response:JSON.stringify(response),status:'action',created:Date.now()},false);
   return response;
  });
 }
 async abandonBlackjack(player,key,input){
  check(typeof key==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(key),'Request key required');
  return this.store.transaction(async()=>{
   const round=await this.store.one('play_rounds',{id:input.roundId,player,status:'active'},{});
   check(round,'No active play-token blackjack round');
   const old=JSON.parse(round.response),stake=BigInt(round.stake||old.stake||input.stake||0);
   check(stake>0n,'Invalid stake');
   const response={...old,status:'settled',payout:String(stake),step:Number(old.step||0)+1,seed:round.seed};
   await this.store.update('play_tokens',{player},{$inc:{balance:stake}});
   await this.store.update('play_rounds',{id:round.id,status:'active'},{$set:{status:'settled',response:JSON.stringify(response)}});
   return response;
  });
 }
}
