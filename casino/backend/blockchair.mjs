const need=(ok,msg)=>{if(!ok)throw Error(msg);};
export class Blockchair {
  constructor(env=process.env){this.env=env;this.base='https://api.blockchair.com';this.usdt=(env.USDT_ETHEREUM_CONTRACT||'0xdac17f958d2ee523a2206206994597c13d831ec7').toLowerCase();}
  url(path){
    const u=new URL(this.base+path);
    if(this.env.BLOCKCHAIR_API_KEY)u.searchParams.set('key',this.env.BLOCKCHAIR_API_KEY);
    return u;
  }
  async get(path){
    const r=await fetch(this.url(path),{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
    if(!r.ok)throw Error('Blockchair unavailable: HTTP '+r.status);
    const j=await r.json();
    if(j?.context?.code && Number(j.context.code)>=400)throw Error('Blockchair query failed');
    return j;
  }
  confirmations(context,blockId,layer2=false){
    const state=Number(layer2?(context.state_layer_2??context.state):context.state);
    const block=Number(blockId);
    if(!Number.isSafeInteger(state)||!Number.isSafeInteger(block)||block<1||state<block)return 0;
    return state-block+1;
  }
  required(asset){
    const n=Number(asset==='BTC'?(this.env.BTC_CONFIRMATIONS||3):(this.env.ETH_CONFIRMATIONS||12));
    need(Number.isInteger(n)&&n>=1&&n<=100,'Invalid confirmation policy');
    return n;
  }
  async bitcoinDeposits(address){
    const j=await this.get('/bitcoin/dashboards/address/'+encodeURIComponent(address)+'?transaction_details=true&limit=100,0');
    const d=j.data?.[address];
    if(!d)return [];
    return (d.transactions||[]).filter(t=>BigInt(t.balance_change||0)>0n).map(t=>({
      asset:'BTC',chain:'bitcoin',address,txid:t.hash,output:'address:'+address,
      atomic:BigInt(t.balance_change),confirmations:this.confirmations(j.context,t.block_id),finalized:this.confirmations(j.context,t.block_id)>=this.required('BTC')
    }));
  }
  async ethereumTransaction(hash){
    const j=await this.get('/ethereum/dashboards/transaction/'+encodeURIComponent(hash)+'?erc_20=true');
    return {j,row:j.data?.[hash]};
  }
  async evmDeposits(address,asset){
    const lower=address.toLowerCase();
    const j=await this.get('/ethereum/dashboards/address/'+encodeURIComponent(lower)+'?transactions_instead_of_calls=true&limit=100');
    const d=j.data?.[lower]||j.data?.[address];
    const hashes=(d?.transactions||[]).map(x=>typeof x==='string'?x:x.hash).filter(Boolean);
    const out=[];
    for(const hash of hashes){
      const {j:txj,row}=await this.ethereumTransaction(hash);
      if(!row?.transaction)continue;
      const tx=row.transaction, conf=this.confirmations(txj.context,tx.block_id,asset==='USDT');
      if(asset==='ETH'){
        if(String(tx.recipient||'').toLowerCase()===lower && tx.failed===false && BigInt(tx.value||0)>0n){
          out.push({asset:'ETH',chain:'ethereum',address,txid:hash,output:'native',atomic:BigInt(tx.value),confirmations:conf,finalized:conf>=this.required('ETH')});
        }
      }else{
        const transfers=row.layer_2?.erc_20||[];
        for(let i=0;i<transfers.length;i++){
          const t=transfers[i];
          if(String(t.token_address||'').toLowerCase()!==this.usdt||String(t.recipient||'').toLowerCase()!==lower)continue;
          if(Number(t.token_decimals)!==6)continue;
          const atomic=BigInt(t.value||0);
          if(atomic>0n)out.push({asset:'USDT',chain:'ethereum',address,txid:hash,output:'erc20:'+i,atomic,confirmations:conf,finalized:conf>=this.required('USDT')});
        }
      }
    }
    return out;
  }
  deposits(addressRow){
    if(addressRow.asset==='BTC')return this.bitcoinDeposits(addressRow.address);
    return this.evmDeposits(addressRow.address,addressRow.asset);
  }
  async verifyWithdrawal(withdrawal){
    const amount=BigInt(withdrawal.amount), dest=withdrawal.destination.toLowerCase(), hash=withdrawal.txid;
    if(withdrawal.asset==='BTC'){
      const j=await this.get('/bitcoin/dashboards/transaction/'+encodeURIComponent(hash));
      const row=j.data?.[hash], tx=row?.transaction;
      if(!tx)return {found:false,finalized:false,valid:false,confirmations:0};
      const total=(row.outputs||[]).filter(o=>String(o.recipient||'').toLowerCase()===dest).reduce((n,o)=>n+BigInt(o.value||0),0n);
      const confirmations=this.confirmations(j.context,tx.block_id);
      return {found:true,valid:total>=amount,confirmations,finalized:total>=amount&&confirmations>=this.required('BTC')};
    }
    const {j,row}=await this.ethereumTransaction(hash);
    const tx=row?.transaction;
    if(!tx)return {found:false,finalized:false,valid:false,confirmations:0};
    const confirmations=this.confirmations(j.context,tx.block_id,withdrawal.asset==='USDT');
    if(withdrawal.asset==='ETH'){
      const valid=tx.failed===false&&String(tx.recipient||'').toLowerCase()===dest&&BigInt(tx.value||0)>=amount;
      return {found:true,valid,confirmations,finalized:valid&&confirmations>=this.required('ETH')};
    }
    const total=(row.layer_2?.erc_20||[]).filter(t=>String(t.token_address||'').toLowerCase()===USDT&&String(t.recipient||'').toLowerCase()===dest&&Number(t.token_decimals)===6).reduce((n,t)=>n+BigInt(t.value||0),0n);
    const valid=tx.failed===false&&total>=amount;
    return {found:true,valid,confirmations,finalized:valid&&confirmations>=this.required('USDT')};
  }
}
