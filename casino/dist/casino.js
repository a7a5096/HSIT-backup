'use strict';
const $=id=>document.getElementById(id);
const app={catalog:[],ready:false,game:null,asset:'PLAY',picks:[],active:null,signedIn:false,identityConfigured:false,busy:false,redemptions:[],exchangeUrl:''};
const symbols=['♠','♥','♦','♣','★','7'];
const fmt=(amount,decimals)=>{const n=BigInt(amount||0),scale=10n**BigInt(decimals);return (n/scale).toString()+'.'+(n%scale).toString().padStart(decimals,'0').replace(/0+$/,'').padEnd(2,'0');};
const decimals={PLAY:6,BTC:8,ETH:18,USDT:6,UBT:6};
const escape=text=>String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const svg=content=>'<svg viewBox="0 0 320 180" aria-hidden="true">'+content+'</svg>';
const text=(x,y,value,size=30,color='#e6e6c9')=>'<text x="'+x+'" y="'+y+'" text-anchor="middle" fill="'+color+'" font-family="Georgia,serif" font-size="'+size+'">'+value+'</text>';
function art(id){
  if(id==='slot3'||id==='slot5'){
    const n=id==='slot3'?3:5,width=n===3?55:39,gap=7,start=(320-n*(width+gap))/2;
    let out='<rect x="'+(start-14)+'" y="30" width="'+(n*(width+gap)+20)+'" height="115" rx="14" fill="#122019" stroke="#b0bd79" stroke-width="3"/>';
    for(let i=0;i<n;i++){out+='<rect x="'+(start+i*(width+gap))+'" y="45" width="'+width+'" height="85" rx="5" fill="#e1e0bc"/>'+text(start+i*(width+gap)+width/2,103,i%2?'★':'7',35,'#35583a');}
    return svg(out);
  }
  if(id==='dice')return svg('<g transform="rotate(-18 120 90)"><rect x="72" y="43" width="97" height="97" rx="18" fill="#d6dfb5" stroke="#739261" stroke-width="4"/>'+[[95,65],[145,65],[120,91],[95,117],[145,117]].map(p=>'<circle cx="'+p[0]+'" cy="'+p[1]+'" r="6" fill="#345239"/>').join('')+'</g><g transform="rotate(15 205 115)"><rect x="161" y="78" width="70" height="70" rx="13" fill="#689971"/>'+text(196,128,'••',27,'#e2eccb')+'</g>');
  if(id==='plinko'){
    let out='';for(let row=0;row<10;row++)for(let col=0;col<=row;col++)out+='<circle cx="'+(160-row*10+col*20)+'" cy="'+(16+row*13)+'" r="2.6" fill="#a2c29b"/>';
    for(let i=0;i<13;i++)out+='<rect x="'+(31+i*20)+'" y="154" width="16" height="14" rx="3" fill="'+(i<3||i>9?'#dcb878':'#527951')+'"/>';
    out+='<path d="M160 12 l-10 13 10 13 -10 13 10 13 10 13 -10 13 10 13 10 13 10 13 10 13" fill="none" stroke="#ddba77" stroke-width="2" opacity=".55"/><circle cx="180" cy="92" r="6" fill="#efd79c"/>';return svg(out);
  }
  if(id==='roulette'||id==='wheel'){
    const n=id==='roulette'?37:32;let out='<circle cx="160" cy="90" r="78" fill="#15231a" stroke="#bcba8e" stroke-width="5"/>';
    for(let i=0;i<n;i++){const a=i*2*Math.PI/n,b=(i+1)*2*Math.PI/n,x=160+73*Math.cos(a),y=90+73*Math.sin(a),x2=160+73*Math.cos(b),y2=90+73*Math.sin(b);out+='<path d="M160 90 L'+x+' '+y+' A73 73 0 0 1 '+x2+' '+y2+' Z" fill="'+(id==='roulette'?(i===0?'#718f58':i%2?'#8e5140':'#24382c'):['#789457','#bead73','#2e4b38'][i%3])+'" stroke="#c6c390" stroke-width=".5"/>';}
    out+='<circle cx="160" cy="90" r="40" fill="#223626" stroke="#bcba8e" stroke-width="3"/>'+text(160,101,id==='roulette'?'0':'×',32)+'<path d="M150 6 L170 6 L160 25 Z" fill="#e7d4a1"/>';return svg(out);
  }
  if(id==='blackjack')return svg('<g transform="rotate(-18 115 90)"><rect x="65" y="30" width="87" height="125" rx="8" fill="#e7e6d4"/>'+text(85,62,'A',24,'#2c4731')+text(111,117,'♠',48,'#2c4731')+'</g><g transform="rotate(12 200 95)"><rect x="151" y="39" width="87" height="125" rx="8" fill="#eee8d9"/>'+text(171,71,'K',24,'#a24f40')+text(196,125,'♥',48,'#a24f40')+'</g>');
  if(id==='bingo'){
    let out='<rect x="70" y="22" width="180" height="138" rx="8" fill="#e4e5c8"/>'+text(160,45,'B I N G O',15,'#354b34');for(let i=0;i<15;i++){const x=87+(i%5)*34,y=54+Math.floor(i/5)*32;out+='<rect x="'+x+'" y="'+y+'" width="29" height="27" rx="3" fill="'+([2,4,6,9,11].includes(i)?'#638758':'#cccfb1')+'"/>'+text(x+14,y+19,String([3,14,27,33,40,7,17,24,35,39,6,11,26,31,38][i]),12,'#223d25');}return svg(out);
  }
  return svg([3,7,12].map((n,i)=>'<circle cx="'+(90+i*70)+'" cy="'+(96-(i%2)*24)+'" r="35" fill="'+['#b2c583','#d8bc82','#92b398'][i]+'" stroke="#e3e5b8" stroke-width="2"/>'+text(90+i*70,106-(i%2)*24,String(n),29,'#2b4b2f')).join(''));
}
function notify(message){$('toast').textContent=message;$('toast').hidden=false;setTimeout(()=>$('toast').hidden=true,5000);}
async function api(path,data,key){
  const headers={'Content-Type':'application/json','x-hsit-request':'1'};if(key)headers['Idempotency-Key']=key;
  const r=await fetch(path,{method:data===undefined?'GET':'POST',headers,body:data===undefined?undefined:JSON.stringify(data)});
  let value;try{value=await r.json();}catch{throw Error('Casino backend is not deployed or configured.');}
  if(!r.ok){const error=Error(value.error||'Request failed');error.status=r.status;throw error;}return value;
}
function page(name){document.querySelectorAll('.page').forEach(el=>el.hidden=el.id!==name);document.querySelectorAll('.nav').forEach(el=>el.classList.toggle('active',el.dataset.page===name));if(name==='wallet')loadWallet();if(name==='history')loadHistory();window.scrollTo({top:0});}
function games(filter='All'){
  const catalog=app.catalog.filter(g=>filter==='All'||g.category===filter);$('gameCount').textContent=catalog.length+' games';
  $('games').innerHTML=catalog.map(g=>'<button class="game-card" data-game="'+g.id+'"><div class="game-art">'+art(g.id)+'</div><span class="tag">'+escape(g.category.toUpperCase())+'</span><div class="card-meta"><div><h3>'+escape(g.name)+'</h3><p>View game & rules</p></div><span>↗</span></div></button>').join('');
}
function options(id){
  if(id==='dice')return '<label>Win below <output id="thresholdValue">50.00</output><input id="threshold" type="range" min="1" max="98" value="50"></label><p class="muted" id="diceOdds">50% chance · 1.98× gross return</p>';
  if(id==='roulette')return '<div class="form-grid"><label>Bet type<select id="rouletteType"><option value="red">Red</option><option value="black">Black</option><option value="odd">Odd</option><option value="even">Even</option><option value="number">Straight number</option></select></label><label>Number (straight bet)<input id="rouletteNumber" type="number" min="0" max="36" value="0"></label></div>';
  if(id==='lottery'||id==='bingo')return '<p class="muted">Select '+(id==='lottery'?3:5)+' numbers. <span id="pickCount">0 selected</span></p><div class="number-picker">'+Array.from({length:id==='bingo'?40:20},(_,i)=>'<button data-number="'+(i+1)+'">'+(i+1)+'</button>').join('')+'</div>';
  return '';
}
function showGame(id){
  if(app.busy){notify('Please wait for the current request.');return;}
  if(app.active){notify('Finish your active blackjack round first.');return;}
  window.HSITEffects?.reset();
  const game=app.catalog.find(g=>g.id===id);if(!game)return;app.game=game;app.picks=[];
  $('gameName').textContent=game.name;$('gameCategory').textContent=game.category.toUpperCase();$('gameStage').innerHTML=art(id);$('gameOptions').innerHTML=options(id);$('roundAsset').textContent=app.asset;
  $('gameRule').textContent=game.rule;$('gameRtp').textContent='Theoretical return: '+game.rtp;$('gameMessage').textContent=!app.signedIn?'You must sign in before playing.':app.asset==='PLAY'?'Free PLAY mode. Choose a stake to play.':app.ready?'Wagers require UBT. Convert crypto in your wallet if needed.':'Real-money play is closed. Wallet and release verification are pending.';
  $('bet').disabled=(!app.ready&&app.asset!=='PLAY')||(app.asset!=='PLAY'&&!!sessionStorage.getItem('hsit-pending-bet'));$('bet').hidden=false;for(const id of ['hit','stand','double'])$(id).hidden=true;
  $('proof').textContent='No wager submitted.';
  $('paytable').textContent=game.id==='plinko'?'13 bins; bin i multiplier = weight[i] × 4096 × 97 / '+app.plinkoDenom+'\nWeights: '+app.plinko.join(', '):game.id==='wheel'?'Segments: 16 × 0, 8 × 1, 4 × 2, 2 × 3, 1 × 4, 1 × 5':'';
  $('gameDialog').showModal();
}
function selectedOptions(){
  switch(app.game.id){case 'dice':return {threshold:Number($('threshold').value)};case 'roulette':return {type:$('rouletteType').value,number:Number($('rouletteNumber').value)};case 'lottery':case 'bingo':return {numbers:[...app.picks]};default:return {};}
}
function renderResult(result){
  if(!result||!result.result){$('gameMessage').textContent='The game response was incomplete. No balance change was applied.';return;}
  const abandon=$('abandon');
  if(result.status==='active'){
    if(result.game==='blackjack'&&result.asset==='PLAY'&&!abandon){const b=document.createElement('button');b.id='abandon';b.className='outline';b.textContent='Abandon and refund stake';b.addEventListener('click',abandonBlackjack);$('gameDialog').querySelector('.button-row').append(b);}
    app.active={id:result.id,step:result.step,asset:result.asset||app.active?.asset||app.asset,canDouble:result.result.player.length===2};$('bet').hidden=true;for(const id of ['hit','stand','double'])$(id).hidden=false;
    const cards=c=>c===null?'?':['A','2','3','4','5','6','7','8','9','10','J','Q','K'][c%13]+['♠','♥','♦','♣'][Math.floor(c/13)];
    $('gameStage').innerHTML='<div class="game-result"><p>Dealer</p><div class="cards">'+result.result.dealer.map(c=>'<span class="mini-card">'+cards(c)+'</span>').join('')+'</div><p>Your hand · '+result.result.playerValue+'</p><div class="cards">'+result.result.player.map(c=>'<span class="mini-card">'+cards(c)+'</span>').join('')+'</div></div>';
    window.HSITEffects?.render(app.game.id,result);
    $('double').disabled=result.result.player.length!==2;$('gameMessage').textContent='Choose your next action.';return;
  }
  abandon?.remove();
  app.active=null;$('bet').hidden=false;for(const id of ['hit','stand','double'])$(id).hidden=true;
  $('gameStage').innerHTML='<div class="game-result"><b>'+escape(fmt(result.payout,decimals[result.asset]))+'</b><p>'+escape(result.asset)+' gross return</p><p>'+escape(JSON.stringify(result.result))+'</p></div>';
  window.HSITEffects?.render(app.game.id,result);
  $('gameMessage').textContent='Round settled. Stake: '+fmt(result.stake,decimals[result.asset])+' '+result.asset+'.';$('proof').textContent=JSON.stringify(result.proof,null,2);
}
async function wager(){
  if((!app.ready&&app.asset!=='PLAY')||app.busy)return;if(!app.signedIn){$('gameMessage').textContent='You must sign in before playing.';notify('Sign in before playing.');return;}
  if(app.asset!=='PLAY'&&app.asset!=='UBT'){$('gameMessage').textContent='Convert your crypto balance to UBT before wagering.';return;}
  const o=selectedOptions();if(['bingo','lottery'].includes(app.game.id)&&app.picks.length!==(app.game.id==='bingo'?5:3)){notify('Select the required number of numbers.');return;}
  app.busy=true;$('bet').disabled=true;
  try{
    if(app.asset==='PLAY'){
      const result=await api('/api/play/bet',{asset:'PLAY',amount:$('stake').value,game:app.game.id,options:o,clientSeed:$('clientSeed').value},crypto.randomUUID());
      renderResult(result);await loadWallet();return;
    }
    const amount=$('stake').value;
    if(!/^(0|[1-9]\d*)(\.\d{1,6})?$/.test(amount)){throw Error('Enter a valid UBT stake (up to six decimal places).');}
    const [whole,fraction='']=amount.split('.'),stake=BigInt(whole)*1000000n+BigInt(fraction.padEnd(6,'0'));
    if(stake<=0n)throw Error('Enter a positive UBT stake.');
    const account=await api('/api/account');
    const ubt=BigInt(account.balances.find(b=>b.asset==='UBT')?.atomic||0);
    if(ubt<stake){$('gameMessage').textContent='Insufficient UBT. Open Wallet and convert crypto to UBT before wagering.';return;}
    const prepared=await api('/api/rounds/prepare',{clientSeed:$('clientSeed').value},crypto.randomUUID());$('proof').textContent=JSON.stringify(prepared,null,2);
    // Retain this exact request + key for manual reconciliation on an ambiguous network failure.
    const input={roundId:prepared.id,asset:'UBT',amount,game:app.game.id,options:o},key=crypto.randomUUID();
    sessionStorage.setItem('hsit-pending-bet',JSON.stringify({input,key}));
    const result=await api('/api/rounds/bet',input,key);sessionStorage.removeItem('hsit-pending-bet');renderResult(result);await loadWallet();
  }catch(e){
    if(e.status&&e.status<500)sessionStorage.removeItem('hsit-pending-bet');
    $('gameMessage').textContent=e.message+(e.status&&e.status<500?'':' Review activity before submitting another wager.');
  }
  finally{app.busy=false;$('bet').disabled=(!app.ready&&app.asset!=='PLAY')||!!sessionStorage.getItem('hsit-pending-bet');}
}
async function blackjack(action){
  if(!app.active||app.busy)return;app.busy=true;['hit','stand','double'].forEach(id=>$(id).disabled=true);
  try{const result=await api(app.active.asset==='PLAY'?'/api/play/blackjack':'/api/rounds/blackjack',{roundId:app.active.id,step:app.active.step,action,stake:$('stake').value},crypto.randomUUID());renderResult(result);await loadWallet();}catch(e){$('gameMessage').textContent='Blackjack error: '+e.message;}finally{app.busy=false;['hit','stand'].forEach(id=>$(id).disabled=false);$('double').disabled=!!app.active&&!app.active.canDouble;}
}
async function abandonBlackjack(){
  if(!app.active||app.busy||app.active.asset!=='PLAY')return;
  if(!confirm('Abandon this hand and refund the stake?'))return;
  app.busy=true;
  try{const result=await api('/api/play/blackjack/abandon',{roundId:app.active.id,step:app.active.step,stake:$('stake').value},crypto.randomUUID());renderResult(result);await loadWallet();$('gameDialog').close();page('lobby');}
  catch(e){$('gameMessage').textContent='Abandon error: '+e.message;}
  finally{app.busy=false;}
}
const dueLabel=due=>{
  const left=Number(due)-Date.now();
  if(!Number.isFinite(left)||!Number(due))return 'Target pending review';
  if(left<=0)return 'Target reached';
  const hours=Math.floor(left/3600000),minutes=Math.floor(left%3600000/60000);
  return 'Target in '+hours+'h '+String(minutes).padStart(2,'0')+'m';
};
function renderRedemptions(){
  if(!$('redemptionRows'))return;
  const rows=app.redemptions||[];
  $('redemptionRows').innerHTML=rows.length?rows.map(r=>'<div class="activity-row"><span>'+escape(fmt(r.amount,6))+' UBT</span><span>'+escape(r.status)+'</span><span data-due="'+Number(r.dueAt||0)+'">'+escape(dueLabel(r.dueAt))+'</span></div>').join(''):'<p class="muted">No redemptions yet.</p>';
}
async function loadRedemptions(){
  if(!app.signedIn)return;
  try{app.redemptions=await api('/api/wallet/redemptions');}catch{app.redemptions=app.redemptions||[];}
  renderRedemptions();
}
if(typeof setInterval==='function')setInterval(()=>{if(!app.signedIn)return;document.querySelectorAll('[data-due]').forEach(el=>{el.textContent=dueLabel(Number(el.dataset.due));});},60000);
async function loadWallet(){
  const balances=['UBT','USDT','ETH','BTC'].map(asset=>({asset}));let playTokens=null,exchangeBalance=null;
  if(app.signedIn){try{const data=await api('/api/account');for(const b of data.balances){const row=balances.find(x=>x.asset===b.asset);if(row)Object.assign(row,b);}playTokens=data.playTokens;exchangeBalance=data.exchangeBalance;}catch(e){$('walletMessage').textContent=e.message;}}
  const cards=balances.map(b=>'<div class="wallet-asset"><h3>'+b.asset+'</h3><strong>'+(b.atomic===undefined?'—':escape(fmt(b.atomic,b.decimals)))+'</strong><p>'+({USDT:'Ethereum · ERC20 · Convert to UBT to wager',ETH:'Ethereum · Convert to UBT to wager',BTC:'Bitcoin · Convert to UBT to wager',UBT:'Wagering balance'})[b.asset]+'</p></div>');
  if(playTokens!==null)cards.push('<div class="wallet-asset"><h3>PLAY</h3><strong>'+escape(playTokens)+'</strong><p>Free tokens · Not withdrawable</p></div>');
  if(exchangeBalance!==null)cards.push('<div class="wallet-asset"><h3>UBT · provider</h3><strong>'+escape(fmt(exchangeBalance,6))+'</strong><p>Credited for payout'+(app.exchangeUrl?' <a class="card-link" href="'+escape(app.exchangeUrl)+'" rel="noopener">Open ↗</a>':'')+'</p></div>');
  $('balances').innerHTML=cards.join('');
  if($('homeBalances'))$('homeBalances').innerHTML=cards.join('');
  $('deposit').disabled=!app.ready||!app.signedIn;
  $('withdraw').disabled=!app.ready||!app.signedIn;
  if($('convert'))$('convert').disabled=!app.ready||!app.signedIn;
  if($('redeem'))$('redeem').disabled=!app.ready||!app.signedIn;
  if(app.signedIn)loadRedemptions();
}

async function resumeActiveRound(){
  if(!app.signedIn)return;
  try{
    const account=await api('/api/account');
    if(account.active&&!app.active){showGame('blackjack');renderResult(account.active);}
  }catch{}
}

async function loadHistory(){
  if(!app.signedIn)return;try{const rounds=await api('/api/history');$('historyMessage').textContent=rounds.length?'Settled rounds':'No settled rounds.';$('historyRows').innerHTML=rounds.map(r=>'<div class="activity-row"><span>'+escape(r.game)+'</span><span>'+fmt(r.stake,decimals[r.asset])+' '+escape(r.asset)+'</span><span>Return '+fmt(r.payout,decimals[r.asset])+'</span></div>').join('');}catch(e){$('historyMessage').textContent=e.message;}
}
document.addEventListener('click',e=>{
  const nav=e.target.closest('[data-page]');if(nav)page(nav.dataset.page);
  const category=e.target.closest('[data-filter]');if(category){document.querySelectorAll('[data-filter]').forEach(x=>x.classList.toggle('selected',x===category));games(category.dataset.filter);}
  const game=e.target.closest('[data-game]');if(game)showGame(game.dataset.game);
  const num=e.target.closest('[data-number]');if(num){const n=Number(num.dataset.number),max=app.game.id==='bingo'?5:3;if(app.picks.includes(n))app.picks=app.picks.filter(x=>x!==n);else if(app.picks.length<max)app.picks.push(n);num.classList.toggle('picked',app.picks.includes(n));$('pickCount').textContent=app.picks.length+' selected';}
});
document.addEventListener('input',e=>{if(e.target.id==='threshold'){const n=Number(e.target.value);$('thresholdValue').textContent=n+'.00';$('diceOdds').textContent=n+'% chance · '+(99/n).toFixed(4)+'× gross return';}});
$('asset').addEventListener('change',e=>{if(app.active){e.target.value=app.asset;notify('Finish your round before changing currency.');return;}app.asset=e.target.value;});
$('browse').onclick=()=>$('games').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'});
$('closeGame').onclick=()=>{if(app.busy||app.active){notify(app.busy?'Please wait for the current request.':'Finish your active round first.');return;}window.HSITEffects?.reset();$('gameDialog').close();};
$('gameDialog').addEventListener('cancel',e=>{if(app.active||app.busy)e.preventDefault();else window.HSITEffects?.reset();});
$('bet').onclick=wager;['hit','stand','double'].forEach(id=>$(id).onclick=()=>blackjack(id));
$('login').onclick=async()=>{if(app.signedIn){try{await api('/api/session/logout',{});app.signedIn=false;$('login').textContent='Sign in';notify('Signed out.');loadWallet();}catch(e){notify(e.message);}}else $('loginDialog').showModal();};$('closeLogin').onclick=()=>$('loginDialog').close();
async function ensureSkill(){
  try{
    const challenge=await api('/api/skill/challenge',{});
    if(challenge.verified)return true;
    const answer=prompt('Skill-testing question: '+challenge.question);
    if(answer===null)return false;
    await api('/api/skill/answer',{id:challenge.id,answer:Number(answer)});
    notify('Skill-testing question completed.');
    return true;
  }catch(e){notify(e.message);return false;}
}
$('registerForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const button=e.currentTarget.querySelector('button[type="submit"]');
  const message=$('registerMessage');
  const username=$('registerUsername').value.trim(),email=$('registerEmail').value.trim(),password=$('registerPassword').value;
  if(!/^[a-zA-Z0-9_-]{3,40}$/.test(username)){message.textContent='Use 3–40 letters, numbers, underscores or hyphens for your username.';return;}
  if(password.length<12){message.textContent='Use a password of at least 12 characters.';return;}
  button.disabled=true;message.textContent='Creating your account…';
  try{
    await api('/api/session/register',{username,email,password});
    app.signedIn=true;$('login').textContent='Sign out';
    $('loginDialog').close();$('exclude').disabled=false;loadWallet();
    $('registerPassword').value='';
    notify('Account created. Deposits and wagering require verification.');
    await ensureSkill();
  }catch(e){message.textContent=e.message;}
  finally{button.disabled=false;}
});
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{await api('/api/session/login',{email:$('email').value,password:$('password').value});app.signedIn=true;await resumeActiveRound();$('login').textContent='Sign out';$('loginDialog').close();$('exclude').disabled=false;loadWallet();notify('Signed in.');await ensureSkill();}catch(e){$('loginMessage').textContent=e.message;}finally{$('password').value='';button.disabled=false;}});
$('deposit').onclick=async()=>{try{const result=await api('/api/wallet/address',{asset:$('walletAsset').value});$('walletMessage').textContent=result.address+' · '+result.chain;}catch(e){$('walletMessage').textContent=e.message;}};
$('withdraw').onclick=async()=>{try{const result=await api('/api/wallet/withdraw',{asset:$('walletAsset').value,amount:$('withdrawAmount').value,destination:$('destination').value},crypto.randomUUID());$('walletMessage').textContent='Withdrawal '+result.id+' is '+result.status+'.';loadWallet();}catch(e){$('walletMessage').textContent=e.message;}};
if($('convert'))$('convert').onclick=async()=>{
  if(app.busy)return;app.busy=true;$('convert').disabled=true;
  try{
    const result=await api('/api/wallet/convert',{asset:$('convertAsset').value,amount:$('convertAmount').value},crypto.randomUUID());
    $('convertMessage').textContent='Converted '+fmt(result.amount,decimals[result.asset])+' '+result.asset+' to '+fmt(result.ubt,6)+' UBT.';
    $('convertAmount').value='';await loadWallet();
  }catch(e){$('convertMessage').textContent=e.message;}
  finally{app.busy=false;$('convert').disabled=!app.ready||!app.signedIn;}
};
if($('redeem'))$('redeem').onclick=async()=>{
  if(app.busy)return;app.busy=true;$('redeem').disabled=true;
  try{
    const result=await api('/api/wallet/redeem',{amount:$('redeemAmount').value},crypto.randomUUID());
    app.redemptions=[result].concat(app.redemptions||[]);renderRedemptions();
    $('redeemMessage').textContent='Request '+result.id+' queued.';
    $('redeemAmount').value='';loadWallet();
  }catch(e){$('redeemMessage').textContent=e.message;}
  finally{app.busy=false;$('redeem').disabled=!app.ready||!app.signedIn;}
};
$('exclude').onclick=async()=>{try{await api('/api/account/exclude',{days:Number($('exclusionDays').value)},crypto.randomUUID());$('excludeMessage').textContent='Self-exclusion applied.';}catch(e){$('excludeMessage').textContent=e.message;}};
const RELEASE_CHECKS=[
  ['LICENSE_ID','Operator reference'],
  ['LICENSE_JURISDICTION','Operator jurisdiction'],
  ['GAME_CERTIFICATION_REFERENCE','Game and RNG certification'],
  ['SECURITY_AUDIT_REFERENCE','Security review'],
  ['SEED_ENCRYPTION_KEY','Seed key'],
  ['WALLET_KEY_ENCRYPTION_KEY','Wallet key'],
  ['OPERATIONS_TOKEN','Operator token'],
  ['PUBLIC_ORIGIN','Origin pinned'],
  ['ALLOWED_PLAYER_COUNTRIES','Country list'],
  ['MANUAL_VERIFICATION_POLICY_REFERENCE','Verification reference'],
  ['WALLET_RECONCILIATION_REFERENCE','Reconciliation reference'],
  ['SETTLEMENT_MODE_BLOCKCHAIR_MANUAL','Settlement mode'],
  ['LAUNCH_APPROVED','Launch']
];
function renderReadiness(status){
  const missing=new Set(Array.isArray(status.missing)?status.missing:[]);
  $('releaseList').innerHTML=RELEASE_CHECKS.map(([key,label])=>'<div class="release-row"><span>'+escape(label)+'</span><span class="'+(missing.has(key)?'pending':'set')+'">'+(missing.has(key)?'Pending':'Set')+'</span></div>').join('');
  const pill=typeof document.querySelector==='function'?document.querySelector('.status-pill'):null;
  if(pill){pill.classList.toggle('open',status.ready===true);pill.innerHTML='<span></span> '+(status.ready===true?'Open':'Launch pending');}
}

async function initialize(){
  const config=await fetch('/catalog.json').then(r=>r.json());app.catalog=config.catalog;app.plinko=config.plinko;app.plinkoDenom=config.plinkoDenom;games();
  $('clientSeed').value=crypto.randomUUID();
  sessionStorage.removeItem('hsit-casino-token');
  try{const status=await api('/api/status.json');app.ready=status.ready===true;app.identityConfigured=status.identityConfigured===true;app.exchangeUrl=status.exchangeOrigin||'';renderReadiness(status);}catch{app.ready=false;renderReadiness({missing:[]});}
  if(app.identityConfigured){try{await api('/api/session');app.signedIn=true;}catch{}}
  $('login').disabled=!app.identityConfigured;
  if(!app.identityConfigured)$('login').textContent='Sign in unavailable';
  $('exclude').disabled=!app.signedIn;
  if(app.signedIn){
    try{
      const pending=JSON.parse(sessionStorage.getItem('hsit-pending-bet')||'null');
      if(pending){const outcome=await api('/api/requests?key='+encodeURIComponent(pending.key));if(outcome.found){showGame(pending.input.game);renderResult(outcome.response);sessionStorage.removeItem('hsit-pending-bet');}else notify('A pending request needs reconciliation. New wagers remain blocked.');}
      const account=await api('/api/account');
      const active=account.active||account.playActive;
      if(active&&!app.active){app.asset=active.asset||app.asset;$('asset').value=app.asset;showGame('blackjack');renderResult(active);}
    }catch{}
  }
  if(app.signedIn)$('login').textContent='Sign out';
  loadWallet();
}
initialize().catch(()=>{$('games').textContent='Game catalog could not load. Please reload.';});
