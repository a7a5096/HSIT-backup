'use strict';
const $=id=>document.getElementById(id),KEY='hsit-ops-token';
const esc=t=>String(t??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const token=()=>sessionStorage.getItem(KEY);
function paint(){$('tokenState').textContent=token()?'Token set':'No token';$('forget').hidden=!token();}
async function api(path,data){
  const h={'Content-Type':'application/json','x-hsit-request':'1'};
  if(token())h.Authorization='Bearer '+token();
  if(data!==undefined)h['Idempotency-Key']=crypto.randomUUID();
  const r=await fetch(path,{method:data===undefined?'GET':'POST',headers:h,body:data===undefined?undefined:JSON.stringify(data)});
  const t=await r.text();let v;try{v=JSON.parse(t);}catch{v={error:t};}
  if(!r.ok)throw Error(v.error||'HTTP '+r.status);return v;
}
function actionFor(row){
  if(row.asset==='UBT'){
    if(row.status==='queued'&&row.stage==='casino')return {label:'Credit provider',path:'/api/operations/exchange/credit'};
    if(row.status==='payout_queued')return {label:'Record payment',path:'/api/operations/exchange/paid',hash:true};
    return null;
  }
  if(row.status==='queued')return {label:'Record broadcast',path:'/api/operations/withdrawal/broadcast',hash:true,cancel:true};
  return null;
}
function renderQueue(rows){
  if(!Array.isArray(rows)||!rows.length){$('queue').innerHTML='<p class="muted">Queue empty.</p>';return;}
  $('queue').innerHTML=rows.map(r=>{
    const a=actionFor(r);
    return '<div class="activity-row"><span>'+esc(r.player)+'</span><span>'+esc(r.amount)+' '+esc(r.asset)+'</span><span>'+esc(r.status)+'</span>'+ (a?'<button data-act="'+a.path+'" data-id="'+esc(r.id)+'" data-hash="'+(a.hash?1:0)+'">'+a.label+'</button>':'<span></span>')+(a&&a.cancel?'<button data-act="/api/operations/withdrawal/cancel" data-id="'+esc(r.id)+'" data-hash="0">Cancel</button>':'')+'</div>';
  }).join('');
}
async function load(){
  try{renderQueue(await api('/api/operations/withdrawals'));$('solvency').textContent=JSON.stringify(await api('/api/operations/solvency'));}
  catch(e){$('queue').textContent=e.message;}
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-act]');if(!b)return;
  b.disabled=true;
  try{
    const body={withdrawalId:b.dataset.id};
    if(b.dataset.hash==='1'){const txid=prompt('Transaction hash');if(!txid){b.disabled=false;return;}body.txid=txid.trim();}
    const out=await api(b.dataset.act,body);$('scanOut').textContent=JSON.stringify(out);await load();
  }catch(err){$('scanOut').textContent=err.message;b.disabled=false;}
});
document.addEventListener('DOMContentLoaded',()=>{
  paint();
  $('connect').addEventListener('click',()=>{const v=prompt('OPERATIONS_TOKEN');if(v){sessionStorage.setItem(KEY,v);paint();load();}});
  $('forget').addEventListener('click',()=>{sessionStorage.removeItem(KEY);paint();});
  $('loadTreasury').addEventListener('click',async()=>{$('treasury').textContent=JSON.stringify(await api('/api/operations/treasury?limit=100'));});
  $('verify').addEventListener('click',async()=>{try{const player=$('vPlayer').value.trim(),jurisdiction=(prompt('Two-letter jurisdiction code','CA')||'').toUpperCase(),evidenceReference=prompt('Verification evidence reference (min 8 chars)');if(!jurisdiction||!evidenceReference)return;$('verifyOut').textContent=JSON.stringify(await api('/api/operations/player/verify',{player,jurisdiction,evidenceReference}),null,2);}catch(e){$('verifyOut').textContent=e.message;}});
  $('grant').addEventListener('click',async()=>{try{$('grantOut').textContent=JSON.stringify(await api('/api/operations/ubt/grant',{player:$('gPlayer').value,amount:$('gAmount').value}),null,2);}catch(e){$('grantOut').textContent=e.message;}});
  $('scan').addEventListener('click',async()=>{$('scanOut').textContent=JSON.stringify(await api('/api/operations/scan',{}),null,2);});
  $('keys').addEventListener('click',async()=>{$('keysOut').textContent=JSON.stringify(await api('/api/operations/wallet-keys',{}),null,2);});
  if(token())load();
});
