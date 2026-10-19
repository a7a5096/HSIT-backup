import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { atomicAmount } from './store.mjs';
const need=(v,m)=>{if(!v)throw Error(m);};
export function verifyWebhook(raw,timestamp,signature,secret,now=Date.now()) {
  need(typeof secret==='string'&&secret.length>=32,'Webhook authentication not configured');
  need(/^\d{13}$/.test(timestamp||'')&&Math.abs(now-Number(timestamp))<=300000,'Webhook timestamp expired');
  need(/^[a-f0-9]{64}$/i.test(signature||''),'Invalid webhook signature');
  const expected=createHmac('sha256',secret).update(timestamp+'.'+raw).digest();
  need(timingSafeEqual(expected,Buffer.from(signature,'hex')),'Invalid webhook signature');
}
export class Payments {
  constructor(engine){this.engine=engine;this.store=engine.store;this.env=engine.env;}
  async provider(path,payload,idempotencyKey){
    const base=new URL(this.env.WALLET_PROVIDER_URL);need(base.protocol==='https:','Wallet provider must use HTTPS');
    const response=await fetch(new URL(path,base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+this.env.WALLET_PROVIDER_KEY,'Content-Type':'application/json','Idempotency-Key':idempotencyKey},body:JSON.stringify(payload)});
    need(response.ok,'Wallet provider unavailable');return response.json();
  }
  async depositAddress(player,asset){
    this.engine.ready();need(['BTC','ETH','USDT'].includes(asset),'Unsupported asset');
    const p=this.store.one('SELECT * FROM players WHERE id=?',player);need(p?.kyc==='approved'&&p?.aml==='approved'&&p?.age_verified===1n,'Verification required before deposits');
    need(p.excluded_until<BigInt(Date.now()),'Self-excluded players cannot deposit');
    const old=this.store.one('SELECT * FROM addresses WHERE player=? AND asset=?',player,asset);if(old)return old;
    const data=await this.provider('/v1/deposit-addresses',{customerReference:player,asset},'address-'+player+'-'+asset);
    need(typeof data.id==='string'&&typeof data.address==='string'&&data.address.length<=200&&data.asset===asset&&typeof data.chain==='string','Invalid wallet provider address response');
    this.store.run('INSERT OR IGNORE INTO addresses VALUES(?,?,?,?,?)',data.id,player,asset,data.address,data.chain);
    return this.store.one('SELECT * FROM addresses WHERE id=? AND player=?',data.id,player);
  }
  depositEvent(event){
    this.engine.ready();need(event.finalized===true&&event.screening==='approved','Only finalized, screened deposits can be credited');
    const s=this.store,a=s.one('SELECT * FROM addresses WHERE id=?',event.addressId);
    need(a&&a.asset===event.asset&&a.chain===event.chain&&a.address===event.address,'Unknown deposit destination');
    const amount=atomicAmount(event.amount,event.asset);
    need(typeof event.txid==='string'&&/^[a-zA-Z0-9:_-]{16,200}$/.test(event.txid)&&typeof event.output==='string'&&event.output.length<=100,'Invalid transaction reference');
    return s.transaction(()=>{
      const existing=s.one('SELECT * FROM fundings WHERE chain=? AND txid=? AND output=?',event.chain,event.txid,event.output);
      if(existing){need(existing.amount===amount&&s.one('SELECT owner FROM accounts WHERE id=?',existing.account).owner===a.player,'Conflicting duplicate deposit');return {credited:true,duplicate:true};}
      const account=s.account(a.player,a.asset);
      s.run('INSERT INTO fundings VALUES(?,?,?,?,?,?,?)',randomUUID(),account.id,amount,event.chain,event.txid,event.output,Date.now());
      s.audit('deposit-finalized',a.player,event.txid);return {credited:true};
    });
  }
  requestWithdrawal(player,key,input){
    this.engine.ready();const amount=atomicAmount(input.amount,input.asset);
    need(typeof input.destination==='string'&&input.destination.length>=26&&input.destination.length<=100&&!/\s/.test(input.destination),'Invalid destination');
    if(input.asset!=='BTC')need(/^0x[0-9a-f]{40}$/i.test(input.destination),'Invalid EVM address');
    return this.engine.idempotent(player,key,{action:'withdraw',...input},()=>{
      const s=this.store,p=s.one('SELECT * FROM players WHERE id=?',player);
      // Exclusion never prevents withdrawal. AML holds are explicit and separate.
      need(p?.kyc==='approved'&&p?.aml==='approved','Withdrawal verification required');
      const id=randomUUID();s.transfer(s.account(player,input.asset).id,s.account(id,input.asset,'withdrawal').id,amount,'withdrawal-reserve',id);
      s.run('INSERT INTO withdrawals(id,player,asset,amount,destination,status,created) VALUES(?,?,?,?,?,?,?)',id,player,input.asset,amount,input.destination,'queued',Date.now());
      s.audit('withdrawal-queued',player,id);return {id,status:'queued',amount,asset:input.asset};
    });
  }
  async dispatchWithdrawal(id){
    this.engine.ready();const s=this.store,w=s.one('SELECT * FROM withdrawals WHERE id=?',id);need(w,'Unknown withdrawal');
    if(['settled','rejected'].includes(w.status))return {id,status:w.status};
    // Provider must validate address checksum, chain, sanctions, source of funds and idempotency.
    // Timeout preserves the reserve. Retry uses exactly the same provider idempotency key.
    const response=await this.provider('/v1/withdrawals',{customerReference:w.player,asset:w.asset,atomicAmount:w.amount.toString(),destination:w.destination,reference:w.id},w.id);
    need(typeof response.id==='string'&&response.id.length<=200,'Invalid provider withdrawal response');
    s.run("UPDATE withdrawals SET status='submitted',provider_reference=? WHERE id=? AND status IN ('queued','submitted')",response.id,id);
    return {id,status:'submitted'};
  }
  withdrawalEvent(event){
    const s=this.store;return s.transaction(()=>{
      const w=s.one('SELECT * FROM withdrawals WHERE id=?',event.reference);need(w&&w.provider_reference===event.providerReference,'Unknown provider withdrawal');
      if(w.status==='settled'||w.status==='rejected')return {status:w.status,duplicate:true};
      need(['settled','rejected'].includes(event.status),'Invalid withdrawal event status');
      const reserve=s.account(w.id,w.asset,'withdrawal');need(reserve.balance===w.amount,'Withdrawal reserve mismatch');
      if(event.status==='rejected'){
        need(event.neverBroadcast===true,'Ambiguous withdrawal cannot be refunded automatically');
        s.transfer(reserve.id,s.account(w.player,w.asset).id,w.amount,'withdrawal-refund',w.id);
      }else{
        need(event.finalized===true&&typeof event.txid==='string'&&/^[a-zA-Z0-9:_-]{16,200}$/.test(event.txid),'Withdrawal must be finalized');
        s.run('INSERT INTO outflows VALUES(?,?,?,?,?,?)',w.id,reserve.id,w.amount,event.providerReference,event.txid,Date.now());
      }
      s.run('UPDATE withdrawals SET status=? WHERE id=?',event.status,w.id);s.audit('withdrawal-'+event.status,w.player,w.id);return {status:event.status};
    });
  }
}
