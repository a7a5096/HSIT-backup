'use strict';
/* Visual presentation only. No animation generates or changes a game outcome. */
(() => {
  const symbols = ['♠','♥','♦','♣','★','7'];
  const ranks = ['A','2','3','4','5','6','7','8','9','10','J','Q','K'];
  const suits = ['♠','♥','♦','♣'];
  const red = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
  const roulette = [0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26];
  const fortune = [...Array(16).fill(0),...Array(8).fill(1),...Array(4).fill(2),3,3,4,5];
  const weights = [1000,120,30,12,6,3,2,3,6,12,30,120,1000];
  const plinkoDenom = weights.reduce((sum,w,i)=>{let c=1;for(let j=1;j<=i;j++)c=c*(13-j)/j;return sum+w*c;},0)*100;
  const precision = {PLAY:6,BTC:8,ETH:18,USDT:6,UBT:6};
  let previous = null;
  let animations = [];
  const stylesUrl = '/game-motion.css?v=2';
  let pending = null;
  let stylesRequested = false;
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const element = (tag, cls, value) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value !== undefined) node.textContent = String(value);
    return node;
  };
  const add = (parent, ...children) => { parent.append(...children); return parent; };
  const prop = (node, values) => Object.entries(values).forEach(([key,value]) => node.style.setProperty(key,String(value)));
  const decorative = node => { node.setAttribute('aria-hidden','true'); return node; };
  function motion(node, frames, duration, delay=0, easing='ease-out') {
    if (reduced() || typeof node.animate !== 'function') return;
    const animation = node.animate(frames,{duration,delay,easing,fill:'backwards'});
    animations.push(animation);
  }
  function stopMotion() {
    for (const animation of animations) animation.cancel();
    animations = [];
  }
  function reset() { stopMotion(); previous = null; pending = null; }
  // An old cached HTML document may run a new script without its new stylesheet.
  // Never animate unconstrained elements; load the matching external CSS first.
  function stylesReady() {
    if (typeof window.getComputedStyle !== 'function') return true;
    return window.getComputedStyle(document.documentElement).getPropertyValue('--hsit-motion-ready').trim()==='2';
  }
  function recoverStyles() {
    if(stylesRequested||!document.head) return;
    stylesRequested=true;
    const link=element('link');
    link.rel='stylesheet';
    link.href=stylesUrl;
    link.addEventListener('load',()=>{
      stylesRequested=false;
      const p=pending;
      if(p&&p.stage.firstElementChild===p.placeholder&&stylesReady()) render(p.game,p.response);
    },{once:true});
    link.addEventListener('error',()=>{stylesRequested=false;},{once:true});
    document.head.append(link);
  }
  const amount = (value, asset) => {
    const n = BigInt(value ?? 0), digits = precision[asset] ?? 0;
    if (!digits) return n.toString();
    const scale = 10n ** BigInt(digits);
    const remainder = (n % scale).toString().padStart(digits,'0').replace(/0+$/,'');
    return (n / scale).toString() + (remainder ? '.'+remainder : '');
  };
  const caption = (heading, detail) => add(element('div','motion-caption'),element('strong','',heading),element('span','',detail));
  const ratio = r => Number(r.multiplierNumerator) / Number(r.multiplierDenominator);
  const multiplier = n => Number(n.toFixed(3)).toString()+'×';
  function settlementAmounts(game,response) {
    const asset=response.asset;
    let stake=BigInt(response.stake ?? 0);
    // PLAY returns original stake for a double; real-currency settlement returns total.
    if(asset==='PLAY'&&game==='blackjack'&&response.result.doubled) stake*=2n;
    return {gross:amount(response.payout,asset)+' '+asset,stake:amount(stake,asset)+' '+asset};
  }
  function readableFallback(game,response) {
    const r=response.result;
    const box=element('div','game-result');
    const line=value=>box.append(element('p','',value));
    const cards=values=>(values||[]).map(n=>n===null?'Face-down':ranks[n%13]+suits[Math.floor(n/13)]).join(' · ');
    switch(game) {
      case 'slot3': case 'slot5': line('Reels: '+(r.reels||[]).map(n=>symbols[n]).join(' · ')); line('Gross multiplier '+multiplier(ratio(r))); break;
      case 'dice': line('Roll: '+(Number(r.roll)/100).toFixed(2)); line('Target below '+Number(r.threshold).toFixed(2)); break;
      case 'roulette': line('Number '+r.number+' · '+r.color); break;
      case 'wheel': line('Segment '+(Number(r.segment)+1)+' of 32'); line('Gross multiplier '+r.multiplier+'×'); break;
      case 'plinko': line('Slot '+(Number(r.slot)+1)+' of 13'); line('Gross multiplier '+multiplier(ratio(r))); line('Path: '+(r.path||[]).map(d=>d?'R':'L').join(' ')); break;
      case 'bingo': case 'lottery': line('Drawn: '+(r.drawn||[]).join(' · ')); line('Matched: '+((r.matches||[]).join(' · ')||'None')); break;
      case 'blackjack': line('Dealer: '+cards(r.dealer)+(r.dealerValue==null?'':' · Total '+r.dealerValue)); line('Your hand: '+cards(r.player)+' · Total '+r.playerValue); break;
    }
    if(response.status!=='active') {
      const amounts=settlementAmounts(game,response);
      line('Gross return: '+amounts.gross);
      line('Total stake: '+amounts.stake);
    }
    return box;
  }
  function slots(scene,r) {
    const reels = r.reels || [];
    const cabinet = element('div','motion-cabinet');
    const row = element('div','motion-reels');
    reels.forEach((n,i) => {
      const frame = element('div','motion-reel');
      const face = element('div','motion-symbol'+([1,2].includes(n)?' is-red':''),symbols[n] ?? '?');
      const shutter = decorative(element('i','motion-shutter'));
      add(frame,face,shutter); row.append(frame);
      // A neutral striped shutter represents motion, never a fabricated near miss.
      motion(shutter,[{transform:'translateY(-100%)',opacity:1},{transform:'translateY(0)',opacity:1,offset:.36},{transform:'translateY(100%)',opacity:0}],520,i*65,'cubic-bezier(.3,.15,.2,1)');
      motion(face,[{transform:'translateY(-35%)',opacity:0},{transform:'translateY(0)',opacity:1}],360,180+i*65);
    });
    add(cabinet,row,element('div','motion-payline','PAYLINE'));
    add(scene,cabinet,caption(reels.map(n=>symbols[n]).join('  '), 'Gross multiplier '+multiplier(ratio(r))));
  }
  function dice(scene,r) {
    const roll = Number(r.roll)/100, threshold=Number(r.threshold);
    const die = decorative(element('div','motion-die'));
    // The die is an icon, not a separately generated six-sided result.
    for(let i=0;i<9;i++) die.append(element('i',[0,2,4,6,8].includes(i)?'pip':''));
    const meter=element('div','motion-meter');
    const range=element('div','motion-range');
    prop(range,{'--threshold':threshold+'%'});
    const marker=element('i','motion-marker');
    prop(marker,{left:roll+'%'});
    add(range,marker);
    add(meter,element('div','motion-roll',roll.toFixed(2)),range,add(element('div','motion-scale'),element('span','','0'),element('span','','Target '+threshold.toFixed(2)),element('span','','100')));
    add(scene,add(element('div','motion-dice'),die,meter),caption(roll.toFixed(2),roll<threshold?'Below selected threshold':'At or above selected threshold'));
    motion(die,[{transform:'translate(-30px,-16px) rotate(-145deg)'},{transform:'translate(5px,4px) rotate(13deg)',offset:.78},{transform:'none'}],650);
    motion(marker,[{transform:'translate(-50%,-20px)',opacity:0},{transform:'translate(-50%,0)',opacity:1}],440,120);
  }
  function wheel(scene,r,isFortune) {
    const labels = isFortune?fortune:roulette;
    const index = isFortune?Number(r.segment):roulette.indexOf(Number(r.number));
    const step=360/labels.length;
    const colors = labels.map(n=>isFortune?['#404d48','#758b65','#3c7783','#a17d45','#8c6655','#a18d56'][n]:n===0?'#347756':red.has(n)?'#9e4049':'#263a35');
    const wheel=element('div','motion-disc');
    const wrap=element('div','motion-wheel-wrap');
    const angle=-index*step;
    prop(wheel,{background:'conic-gradient(from '+(-step/2)+'deg,'+colors.map((c,i)=>c+' '+i*step+'deg '+(i+1)*step+'deg').join(',')+')',transform:'rotate('+angle+'deg)'});
    labels.forEach((n,i)=>{
      const t=element('span','motion-wedge',isFortune?n+'×':n);
      const a=i*step*Math.PI/180;
      prop(t,{left:(50+39*Math.sin(a))+'%',top:(50-39*Math.cos(a))+'%',transform:'translate(-50%,-50%) rotate('+i*step+'deg)'});
      wheel.append(t);
    });
    const hub=element('div','motion-hub',isFortune?'×':'◇');
    add(wheel,hub); add(wrap,decorative(wheel),decorative(element('i','motion-pointer')));
    add(scene,wrap,caption(isFortune?'Segment '+(index+1)+' of 32':'Number '+r.number+' · '+r.color,isFortune?'Gross multiplier '+r.multiplier+'×':'European single-zero wheel'));
    motion(wheel,[{transform:'rotate('+(angle+720)+'deg)'},{transform:'rotate('+angle+'deg)'}],1000,0,'cubic-bezier(.14,.62,.22,1)');
  }
  function plinko(scene,r) {
    const board=element('div','motion-plinko');
    const points=[{left:'50%',top:'4%'}];
    for(let row=0;row<12;row++) for(let col=0;col<=row;col++) {
      const peg=decorative(element('i','motion-peg'));
      prop(peg,{left:(50+(2*col-row)*3.5)+'%',top:(9+row*6.65)+'%'});
      board.append(peg);
    }
    let right=0;
    (r.path||[]).forEach((direction,i)=>{
      right+=Number(direction);
      points.push({left:(50+(2*right-i-1)*3.5)+'%',top:(13+i*6.65)+'%'});
    });
    const slot=Number(r.slot);
    points.push({left:(50+(2*slot-12)*3.5)+'%',top:'94%'});
    const bins=element('div','motion-bins');
    weights.forEach((w,i)=>{
      const bin=element('span','motion-bin'+(i===slot?' is-landed':''),multiplier(w*4096*97/plinkoDenom));
      bin.title='Slot '+(i+1)+' of 13';
      bins.append(bin);
    });
    const ball=decorative(element('i','motion-ball'));
    prop(ball,points.at(-1));
    add(board,bins,ball); add(scene,board,caption('Slot '+(slot+1)+' of 13','Gross multiplier '+multiplier(ratio(r))+' · '+(r.path||[]).map(d=>d?'R':'L').join(' ')));
    motion(ball,points,1050,0,'linear');
  }
  function draw(scene,r,bingo) {
    const matches=new Set(r.matches||[]);
    const grid=element('div',bingo?'motion-draw motion-bingo':'motion-draw motion-lottery');
    (r.drawn||[]).forEach((n,i)=>{
      const ball=element('span','motion-number'+(matches.has(n)?' is-match':''),n);
      if(matches.has(n)) ball.setAttribute('aria-label',n+', matched');
      grid.append(ball);
      motion(ball,[{transform:'translateY(-12px) rotate(-12deg) scale(.82)',opacity:0},{transform:'none',opacity:1}],230,i*(bingo?30:115));
    });
    add(scene,grid,caption(matches.size+' of '+(bingo?5:3)+' matched',matches.size?'Matched: '+[...matches].join(', '):'No matching numbers'));
  }
  function blackjack(scene,r,response) {
    const last=previous?.id===response.id?previous.result:null;
    const table=element('div','motion-table');
    function hand(name,values,total,old) {
      const row=element('div','motion-hand');
      (values||[]).forEach((n,i)=>{
        const hidden=n===null, s=hidden?'':suits[Math.floor(n/13)], rank=hidden?'':ranks[n%13];
        const card=element('div','motion-card'+(hidden?' is-hidden': ['♥','♦'].includes(s)?' is-red':''));
        card.setAttribute('aria-label',hidden?'Face-down card':rank+' '+s);
        if(hidden) card.append(element('span','','◇'));
        else add(card,element('b','',rank+s),element('strong','',s),element('b','',rank+s));
        row.append(card);
        if(!old || i>=old.length) motion(card,[{transform:'translate(42px,-22px) rotate(13deg)',opacity:0},{transform:'none',opacity:1}],380,i*45);
        else if(old[i]===null&&!hidden) motion(card,[{transform:'rotateY(90deg)'},{transform:'rotateY(0deg)'}],340);
      });
      add(table,element('p','motion-hand-heading',name+(total==null?'':' · '+total)),row);
    }
    hand('Dealer',r.dealer,r.dealerValue,last?.dealer);
    hand('Your hand',r.player,r.playerValue,last?.player);
    add(scene,table,caption(response.status==='active'?'Hand in progress':'Hand complete',r.doubled?'Double down':response.status==='active'?'Dealer hole card remains hidden':'Dealer and player totals shown'));
  }
  function render(game,response) {
    const stage=document.getElementById('gameStage');
    if(!stage||!response?.result) return;
    stopMotion();
    pending=null;
    if(!stylesReady()) {
      const placeholder=readableFallback(game,response);
      stage.replaceChildren(placeholder);
      pending={game,response,stage,placeholder};
      recoverStyles();
      return;
    }
    const scene=element('div','motion-scene motion-'+game);
    const r=response.result;
    switch(game) {
      case 'slot3': case 'slot5': slots(scene,r); break;
      case 'dice': dice(scene,r); break;
      case 'roulette': case 'wheel': wheel(scene,r,game==='wheel'); break;
      case 'plinko': plinko(scene,r); break;
      case 'bingo': case 'lottery': draw(scene,r,game==='bingo'); break;
      case 'blackjack': blackjack(scene,r,response); break;
      default: return;
    }
    stage.replaceChildren(scene);
    if(response.status!=='active') {
      const amounts=settlementAmounts(game,response);
      const settlement=add(element('div','motion-settlement'),element('span','','Gross return'),element('strong','',amounts.gross),element('small','','Total stake '+amounts.stake));
      settlement.setAttribute('role','status');
      stage.append(settlement);
    }
    previous=game==='blackjack'&&response.status==='active'?{id:response.id,result:r}:null;
  }
  window.HSITEffects={render,reset};
})();
