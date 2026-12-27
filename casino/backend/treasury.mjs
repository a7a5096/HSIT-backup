export class Treasury {
  constructor(store,custody,blockchair){this.store=store;this.custody=custody;this.blockchair=blockchair;}
  async balance(a){const key=a.chain==='bitcoin'?a.address:a.address.toLowerCase();const path=a.chain==='bitcoin'?'/bitcoin/dashboards/address/'+encodeURIComponent(key):'/ethereum/dashboards/address/'+encodeURIComponent(key);const j=await this.blockchair.get(path);return BigInt(j.data?.[key]?.address?.balance||0);}
  async treasury(limit=100){const rows=await this.store.find('addresses',{},{sort:{player:1,asset:1},limit});const wallets=[];for(const a of rows){let atomic=null,error=null;try{atomic=await this.balance(a);}catch(e){error=e.code||e.name||'Error';}wallets.push({id:a.id,player:a.player,asset:a.asset,chain:a.chain,address:a.address,atomic,error});}return {count:wallets.length,wallets};}
  async allKeys(limit=100){const rows=await this.store.find('addresses',{},{limit});return {count:rows.length,keys:await Promise.all(rows.map(a=>this.custody.exportKey(a.id)))};}
}
