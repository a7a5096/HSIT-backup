import { requireAllowedLocation } from './jurisdiction.mjs';
import * as bitcoin from 'bitcoinjs-lib';
import { getAddress } from 'ethers';
import { randomUUID } from 'node:crypto';
import { atomicAmount, ASSETS } from './store.mjs';

const need=(v,m)=>{if(!v)throw Error(m);};
export function addBusinessHours(start,hours){let t=start,remaining=hours;while(remaining>0){const d=new Date(t-4*3600000),day=d.getUTCDay(),h=d.getUTCHours()+d.getUTCMinutes()/60;if(day===0||day===6||h<9){t=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+ (day===6?2:day===0?1:0),9)+4*3600000).getTime();continue;}if(h>=17){t=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+(day===5?3:1),9)+4*3600000).getTime();continue;}const step=Math.min(remaining,17-h);t+=step*3600000;remaining-=step;}return t;}
const txPattern={
  BTC:/^[a-f0-9]{64}$/i,
  ETH:/^0x[a-f0-9]{64}$/i,
  USDT:/^0x[a-f0-9]{64}$/i
};

export class Payments {
  constructor(engine,custody,blockchair){
    this.engine=engine;
    this.store=engine.store;
    this.env=engine.env;
    this.custody=custody;
    this.blockchair=blockchair;
  }
  sweepsRate(asset){const key={BTC:'UBT_PER_BTC',ETH:'UBT_PER_ETH',USDT:'UBT_PER_USDT'}[asset];const n=Number(this.env[key]||0);return Number.isInteger(n)&&n>0?BigInt(n):0n;}
  async mintSweeps(player,units,reference='deposit'){const house=await this.store.account('house','UBT'),target=await this.store.account(player,'UBT'),id=randomUUID();await this.store.insert('fundings',{id,account:house.id,amount:units,chain:'ubt',txid:reference+':'+id,output:'sweeps',confirmations:0,created:Date.now()});await this.store.transfer(house.id,target.id,units,'sweeps-grant',id);return units;}
  async grantForDeposit(player,asset,amount){const rate=this.sweepsRate(asset),units=rate?(BigInt(amount)*rate*1_000_000n)/(10n**BigInt(ASSETS[asset])):0n;return units>0n?this.mintSweeps(player,units):0n;}
  async convertToUBT(player,key,input){
    this.engine.ready();
    need(['BTC','ETH','USDT'].includes(input.asset),'Choose BTC, ETH or USDT to convert');
    const amount=atomicAmount(input.amount,input.asset),rate=this.sweepsRate(input.asset);
    need(rate>0n,'Conversion rate is not configured');
    const ubt=amount*rate*1_000_000n/(10n**BigInt(ASSETS[input.asset]));
    need(ubt>0n,'Amount is below the minimum conversion precision');
    return this.engine.idempotent(player,key,{action:'convert-to-ubt',...input},async()=>{
      const p=await this.store.one('players',{id:player},{});
      need(p?.kyc==='approved'&&p?.aml==='approved'&&p?.age_verified===1n,'Verification required before conversion');
      need((p?.skill_verified_at||0n)>0n,'Skill-testing question must be completed before conversion');
      requireAllowedLocation(p,this.env);
      need(p.excluded_until<BigInt(Date.now()),'Self-excluded accounts cannot convert funds');
      need(p.session_expires>BigInt(Date.now()),'Session time limit reached');
      const id=randomUUID();
      await this.store.transfer((await this.store.account(player,input.asset)).id,(await this.store.account('house',input.asset)).id,amount,'crypto-to-ubt',id);
      await this.store.transfer((await this.store.account('house','UBT')).id,(await this.store.account(player,'UBT')).id,ubt,'crypto-backed-ubt',id);
      await this.store.audit('crypto-converted-to-ubt',player,id);
      return {id,asset:input.asset,amount:String(amount),ubt:String(ubt),rate:String(rate)};
    });
  }
  async requestRedemption(player,key,input){const amount=atomicAmount(input.amount,'UBT');return this.engine.idempotent(player,key,{action:'redeem',...input},async()=>{const min=atomicAmount(String(this.env.UBT_MIN_REDEMPTION||'10'),'UBT');need(amount>=min,'Below minimum redemption');const id=randomUUID(),dueAt=addBusinessHours(Date.now(),Number(this.env.REDEMPTION_BUSINESS_HOURS||48));await this.store.transfer((await this.store.account(player,'UBT')).id,(await this.store.account(id,'UBT','withdrawal')).id,amount,'redemption-reserve',id);await this.store.insert('withdrawals',{id,player,asset:'UBT',amount,status:'queued',stage:'casino',dueAt,created:Date.now()});return {id,status:'queued',amount,dueAt};});}
  async markExchangeCredited(id){const w=await this.store.one('withdrawals',{id,status:'queued',stage:'casino'},{});need(w,'Redemption is not awaiting exchange credit');return this.store.transaction(async()=>{const reserve=await this.store.account(id,'UBT','withdrawal'),exchange=await this.store.account('exchange:'+w.player,'UBT');await this.store.transfer(reserve.id,exchange.id,w.amount,'casino-to-exchange',id);await this.store.update('withdrawals',{id,status:'queued'},{$set:{status:'awaiting_exchange',stage:'exchange',credited_at:Date.now()}});return {id,status:'awaiting_exchange'};});}
  async exchangeRedeem(player,key,input){const amount=atomicAmount(input.amount,'UBT');need(['BTC','ETH','USDT'].includes(input.asset),'Unsupported payout asset');need(typeof input.destination==='string'&&!/\s/.test(input.destination),'Invalid destination');if(input.asset!=='BTC')need(/^0x[0-9a-f]{40}$/i.test(input.destination),'Invalid EVM address');return this.engine.idempotent(player,key,{action:'exchange-redeem',...input},async()=>{const source=await this.store.account('exchange:'+player,'UBT'),id=randomUUID();need(source.balance>=amount,'Insufficient exchange balance');await this.store.transfer(source.id,(await this.store.account(id,'UBT','withdrawal')).id,amount,'exchange-payout-reserve',id);await this.store.insert('withdrawals',{id,player,asset:'UBT',payout_asset:input.asset,amount,destination:input.destination,status:'payout_queued',stage:'exchange',dueAt:addBusinessHours(Date.now(),Number(this.env.REDEMPTION_BUSINESS_HOURS||48)),created:Date.now()});return {id,status:'payout_queued'};});}
  async markExchangePaid(id,txid){const w=await this.store.one('withdrawals',{id,status:'payout_queued'},{});need(w,'Payout is not awaiting payment');need(txPattern[w.payout_asset]?.test(txid||''),'Invalid transaction hash');return this.store.transaction(async()=>{const reserve=await this.store.account(id,'UBT','withdrawal');await this.store.insert('outflows',{id,account:reserve.id,amount:w.amount,provider_reference:txid,txid,created:Date.now()});await this.store.update('withdrawals',{id,status:'payout_queued'},{$set:{status:'paid',txid,paid_at:Date.now()}});await this.store.audit('exchange-payout-recorded',w.player,txid);return {id,status:'paid',txid};});}

  async depositAddress(player,asset){
    this.engine.ready();
    need(['BTC','ETH','USDT'].includes(asset),'Unsupported asset');
    const p=await this.store.one('players',{id:player},{});
    need(p?.kyc==='approved'&&p?.aml==='approved'&&p?.age_verified===1n,'Verification required before deposits');
    need((p?.skill_verified_at||0n)>0n,'Skill-testing question must be completed before deposits');
    requireAllowedLocation(p,this.env);
    need(p.excluded_until<BigInt(Date.now()),'Self-excluded players cannot deposit');
    return this.custody.issue(player,asset);
  }

  async creditCandidate(address,candidate){
    need(candidate.finalized===true,'Deposit is not final');
    need(candidate.address.toLowerCase()===address.address.toLowerCase(),'Deposit address mismatch');
    need(candidate.asset===address.asset&&candidate.chain===address.chain,'Deposit asset mismatch');
    const amount=BigInt(candidate.atomic);
    need(amount>0n,'Invalid deposit amount');
    const s=this.store;
    return s.transaction(async()=>{
      const existing=await s.one('fundings',{chain:candidate.chain,txid:candidate.txid,output:candidate.output},{});
      if(existing)return {credited:true,duplicate:true};
      const account=await s.account(address.player,address.asset);
      await s.insert('fundings',{
        id:randomUUID(),account:account.id,amount,chain:candidate.chain,txid:candidate.txid,
        output:candidate.output,confirmations:candidate.confirmations,created:Date.now()
      },false);
      await s.audit('deposit-finalized',address.player,candidate.txid);
      return {credited:true};
    });
  }

  async scanDeposits(){
    const addresses=await this.store.find('addresses',{},{});
    let checked=0,credited=0,errors=0;
    for(const address of addresses){
      try{
        const deposits=await this.blockchair.deposits(address);
        checked+=deposits.length;
        for(const candidate of deposits){
          if(!candidate.finalized)continue;
          const result=await this.creditCandidate(address,candidate);
          if(!result.duplicate)credited++;
        }
      }catch(error){
        errors++;
        console.error('Deposit scan failed addressId='+address.id+' code='+(error.code||error.name||'Error'));
      }
    }
    return {addresses:addresses.length,checked,credited,errors};
  }

  async requestWithdrawal(player,key,input){
    this.engine.ready();
    const amount=atomicAmount(input.amount,input.asset);
    need(typeof input.destination==='string'&&input.destination.length>=26&&input.destination.length<=100&&!/\s/.test(input.destination),'Invalid destination');
    if(input.asset!=='BTC')need(/^0x[0-9a-f]{40}$/i.test(input.destination),'Invalid EVM address');
    return this.engine.idempotent(player,key,{action:'withdraw',...input},async()=>{
      const s=this.store,p=await s.one('players',{id:player},{});
      need(p?.kyc==='approved'&&p?.aml==='approved','Withdrawal verification required');
      const id=randomUUID();
      await s.transfer((await s.account(player,input.asset)).id,(await s.account(id,input.asset,'withdrawal')).id,amount,'withdrawal-reserve',id);
      await s.insert('withdrawals',{id,player,asset:input.asset,amount,destination:input.destination,status:'queued',created:Date.now()},false);
      await s.audit('withdrawal-queued',player,id);
      return {id,status:'queued',amount,asset:input.asset};
    });
  }

  async queuedWithdrawals(){
    return this.store.find('withdrawals',{status:{$in:['queued','submitted','review_required','awaiting_exchange','payout_queued']}},{
      projection:{id:1,player:1,asset:1,payout_asset:1,amount:1,destination:1,status:1,stage:1,dueAt:1,txid:1,created:1},
      sort:{created:1},limit:100
    });
  }

  async markBroadcast(id,txid){
    this.engine.ready();
    const s=this.store,w=await s.one('withdrawals',{id},{});
    need(w&&['queued','review_required'].includes(w.status),'Withdrawal is not awaiting a transaction hash');
    need(txPattern[w.asset]?.test(txid||''),'Invalid transaction hash');
    await s.update('withdrawals',{id,status:{$in:['queued','review_required']}},{$set:{status:'submitted',txid,broadcast_at:Date.now(),verification_error:null}});
    await s.audit('withdrawal-broadcast-recorded',w.player,txid);
    return {id,status:'submitted',txid};
  }

  async cancelWithdrawal(id){
    const s=this.store,w=await s.one('withdrawals',{id},{});
    need(w&&w.status==='queued','Only an unbroadcast withdrawal can be cancelled');
    return s.transaction(async()=>{
      const reserve=await s.account(w.id,w.asset,'withdrawal');
      need(reserve.balance===w.amount,'Withdrawal reserve mismatch');
      await s.transfer(reserve.id,(await s.account(w.player,w.asset)).id,w.amount,'withdrawal-cancel',w.id);
      await s.update('withdrawals',{id,status:'queued'},{$set:{status:'rejected',rejected_at:Date.now()}});
      await s.audit('withdrawal-rejected',w.player,w.id);
      return {id,status:'rejected'};
    });
  }

  async verifySubmittedWithdrawal(w){
    const result=await this.blockchair.verifyWithdrawal(w);
    if(result.found===false && BigInt(Date.now())-(w.broadcast_at||0n)>1800000n){
      await this.store.update('withdrawals',{id:w.id,status:'submitted'},{$set:{status:'review_required',verification_error:'transaction-not-found'}});
      await this.store.audit('withdrawal-review-required',w.player,w.id);
      return {id:w.id,status:'review_required'};
    }
    if(result.found!==false&&!result.valid){
      await this.store.update('withdrawals',{id:w.id,status:'submitted'},{$set:{status:'review_required',verification_error:'transaction-mismatch'}});
      await this.store.audit('withdrawal-review-required',w.player,w.id);
      return {id:w.id,status:'review_required'};
    }
    if(!result.finalized)return {id:w.id,status:'submitted',confirmations:result.confirmations};
    return this.store.transaction(async()=>{
      const current=await this.store.one('withdrawals',{id:w.id},{});
      if(current.status==='settled')return {id:w.id,status:'settled',duplicate:true};
      need(current.status==='submitted','Withdrawal state changed');
      const reserve=await this.store.account(w.id,w.asset,'withdrawal');
      need(reserve.balance===w.amount,'Withdrawal reserve mismatch');
      await this.store.insert('outflows',{
        id:w.id,account:reserve.id,amount:w.amount,provider_reference:w.txid,txid:w.txid,created:Date.now()
      },false);
      await this.store.update('withdrawals',{id:w.id,status:'submitted'},{$set:{status:'settled',settled_at:Date.now(),confirmations:result.confirmations}});
      await this.store.audit('withdrawal-settled',w.player,w.txid);
      return {id:w.id,status:'settled',confirmations:result.confirmations};
    });
  }

  async scanWithdrawals(){
    const rows=await this.store.find('withdrawals',{status:'submitted'},{sort:{created:1},limit:100});
    let settled=0,errors=0;
    for(const row of rows){
      try{const r=await this.verifySubmittedWithdrawal(row);if(r.status==='settled')settled++;}
      catch(error){errors++;console.error('Withdrawal verification failed id='+row.id+' code='+(error.code||error.name||'Error'));}
    }
    return {checked:rows.length,settled,errors};
  }

  async scan(){
    return {deposits:await this.scanDeposits(),withdrawals:await this.scanWithdrawals()};
  }
}
