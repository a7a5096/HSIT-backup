'use strict';
/* Presentation only: every outcome comes from the server. Never generate a wager result here. */
(function(){
 const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
 const wait=ms=>new Promise(r=>setTimeout(r,reduced()?0:ms));
 const safe=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const glyph=['🍒','🍋','🔔','⭐','💎','7️⃣'];
 const card=c=>c==null?'🂠':['A','2','3','4','5','6','7','8','9','10','J','Q','K'][c%13]+['♠','♥','♦','♣'][Math.floor(c/13)];
 const stage=()=>document.getElementById('gameStage');
 const label=(heading,sub='')=>'<div class="visual-label"><strong>'+safe(heading)+'</strong><small>'+safe(sub)+'</small></div>';
 const tiles=(numbers,chosen=[])=>'<div class="draw-balls">'+numbers.map(n=>'<span class="draw-ball '+(chosen.includes(n)?'matched':'')+'">'+safe(n)+'</span>').join('')+'</div>';
 const slots=reels=>'<div class="reel-case">'+reels.map(n=>'<span class="reel-cell">'+glyph[n%6]+'</span>').join('')+'</div>';
 const wheel=(n,selected)=>'<div class="spin-disc" style="--slices:'+n+';--angle:'+(-360*3-(selected+.5)*360/n)+'deg"><div class="disc-inner">✦</div></div><span class="disc-pointer">▼</span>';
 const pause=()=>reduced()?0:110;
 const show=(html)=>{if(stage())stage().innerHTML='<div class="visual-game">'+html+'</div>'};
 async function animate(game,serverResult){
  if(!serverResult||serverResult.status==='active')return;
  const d=serverResult.result||{},duration=reduced()?0:900;
  if(game==='slot3'||game==='slot5'){
   const reels=d.reels||[];
   show(label('Spinning the reels','The server has determined the outcome')+slots(reels.map((x,i)=>(x+i+1)%6)));
   stage().querySelectorAll('.reel-cell').forEach((el,i)=>{el.classList.add('reel-spin');el.style.animationDelay=i*90+'ms'});
   await wait(duration);
   show(label('Reels stopped',d.matching>=3?d.matching+' matching from the left':'Result revealed')+slots(reels));
  }else if(game==='roulette'||game==='wheel'){
   const count=game==='roulette'?37:32,position=game==='roulette'?d.number:d.segment;
   show(label(game==='roulette'?'Roulette wheel':'Wheel of Fortune','Spinning…')+'<div class="wheel-wrap">'+wheel(count,position||0)+'</div>');
   await wait(duration+350);
   show(label(game==='roulette'?'Number '+d.number+' · '+d.color:'Segment '+d.segment+' · '+d.multiplier+'×','Wheel stopped')+'<div class="wheel-wrap stopped">'+wheel(count,position||0)+'</div>');
  }else if(game==='plinko'){
   const path=d.path||[],slot=d.slot;
   let html=label('Plinko','Following the verified ball path')+'<div class="plinko-board">';
   for(let row=0;row<12;row++){html+='<div class="peg-row">'+Array.from({length:row+1},()=>'<i class="peg"></i>').join('')+'</div>'}
   html+='</div><div class="plinko-ball">●</div>';
   show(html);
   const ball=stage().querySelector('.plinko-ball');
   let right=0;
   for(let i=0;i<path.length;i++){right+=path[i];if(ball){ball.style.transform='translate(calc(-50% + '+((right-i/2)*19)+'px),'+(i*12)+'px)'}await wait(pause())}
   await wait(260);
   show(label('Ball landed in slot '+slot,'12 verified steps')+tiles([slot]));
  }else if(game==='dice'){
   show(label('Rolling','The server has determined the roll')+'<div class="dice-face tumbling">⚄</div>');
   await wait(duration);
   const roll=Number(d.roll)/100;
   show(label(roll.toFixed(2),'Winning threshold: '+d.threshold+'.00')+'<div class="dice-face">'+(roll<d.threshold?'✓':'×')+'</div>');
  }else if(game==='blackjack'){
   show(label('Blackjack','Dealer and player cards')+'<div class="blackjack-table"><div>Dealer</div>'+tiles((d.dealer||[]).map(card))+'<div>Player · '+d.playerValue+'</div>'+tiles((d.player||[]).map(card))+'</div>');
   await wait(300);
  }else if(game==='bingo'||game==='lottery'){
   const drawn=d.drawn||[];
   show(label(game==='bingo'?'Bingo draw':'Lottery draw','Revealing drawn numbers')+'<div id="reveal-balls" class="draw-balls"></div>');
   const el=document.getElementById('reveal-balls');
   for(const n of drawn){if(el)el.insertAdjacentHTML('beforeend','<span class="draw-ball '+((d.matches||[]).includes(n)?'matched':'')+'">'+safe(n)+'</span>');await wait(game==='bingo'?70:300)}
   await wait(220);
   show(label((d.matches||[]).length+' matched','Draw complete')+tiles(drawn,d.matches||[]));
  }else{
   show(label('Result revealed','Round settled'));
  }
 }
 window.HSITVisuals={animate};
})();