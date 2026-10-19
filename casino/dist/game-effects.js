'use strict';
/* Result scenes never determine the wager outcome. */
(() => {
const e=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const symbols=['♠','♥','♦','♣','★','7'];
const caption=v=>'<p class="fx-caption">'+e(v)+'</p>';
const card=n=>n===null?'<span class="fx-card fx-hidden">✦</span>':'<span class="fx-card">'+e(['A','2','3','4','5','6','7','8','9','10','J','Q','K'][n%13]+['♠','♥','♦','♣'][Math.floor(n/13)])+'</span>';
function scene(game,r){
if(game==='slot3'||game==='slot5')return '<div class="fx-slots">'+(r.reels||[]).map((n,i)=>'<div class="fx-reel" style="--delay:'+i*140+'ms">'+e(symbols[n])+'</div>').join('')+'</div>'+caption('Reels stopped');
if(game==='dice')return '<div class="fx-dice"><span class="fx-die">⚄</span><div><small>ROLL</small><strong>'+(Number(r.roll)/100).toFixed(2)+'</strong><small>Target below '+e(r.threshold)+'.00</small></div></div>'+caption('Result: '+(Number(r.roll)<Number(r.threshold)*100?'Below target':'At or above target'));
if(game==='roulette'||game==='wheel'){const fortune=game==='wheel';return '<div class="fx-wheel-stage"><div class="'+(fortune?'fx-fortune':'fx-roulette')+'" style="--spin:'+(-360*Number(fortune?r.segment:r.number)/(fortune?32:37))+'deg"><span>'+e(fortune?r.multiplier+'×':r.number)+'</span></div><span class="fx-pointer">▼</span></div>'+caption(fortune?'Multiplier '+r.multiplier+'×':'Number '+r.number+' · '+r.color);}
if(game==='plinko'){let x=50,markers='';(r.path||[]).forEach((d,i)=>{x+=d?3.1:-3.1;markers+='<i class="fx-path-dot" style="left:'+x+'%;top:'+(i*7+8)+'%;animation-delay:'+(i*100)+'ms"></i>';});let pins='';for(let row=0;row<12;row++)for(let col=0;col<=row;col++)pins+='<i class="fx-pin" style="left:'+(50-row*3.1+col*6.2)+'%;top:'+(row*7+8)+'%"></i>';return '<div class="fx-plinko">'+pins+markers+'</div>'+caption('Landed in slot '+(Number(r.slot)+1)+' of 13');}
if(game==='bingo'||game==='lottery'){const matches=new Set(r.matches||[]);return '<div class="fx-numbers">'+(r.drawn||[]).map((n,i)=>'<span class="fx-chip '+(matches.has(n)?'fx-match':'')+'" style="animation-delay:'+Math.min(i*55,900)+'ms">'+e(n)+'</span>').join('')+'</div>'+caption((r.matches||[]).length+' matching numbers');}
if(game==='blackjack')return '<div class="fx-table"><p>DEALER</p><div class="fx-hand">'+(r.dealer||[]).map(card).join('')+'</div><p>YOUR HAND · '+e(r.playerValue)+'</p><div class="fx-hand">'+(r.player||[]).map(card).join('')+'</div></div>'+caption(r.status==='active'?'Choose hit, stand or double':'Hand complete');
return '';}
window.HSITEffects={render(game,response){const el=document.getElementById('gameStage');if(!el)return;const html=scene(game,response.result||{});if(!html)return;const payout=BigInt(response.payout||0),stake=BigInt(response.stake||0);el.innerHTML='<div class="fx-scene">'+html+'</div>'+(response.status==='active'?'':'<div class="fx-settlement"><span>Gross return</span><strong>'+e(payout)+' '+e(response.asset)+'</strong><small>Stake '+e(stake)+' '+e(response.asset)+'</small></div>');}};
})();