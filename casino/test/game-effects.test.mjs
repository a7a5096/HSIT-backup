import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../dist/game-effects.js',import.meta.url),'utf8');
class Node {
  constructor(tag){ this.tag=tag; this.children=[];this.attrs={};this.styles={};this.className='';this.textContent='';this.style={setProperty:(k,v)=>{this.styles[k]=v}}; }
  append(...children){this.children.push(...children)}
  replaceChildren(...children){this.children=children}
  setAttribute(k,v){this.attrs[k]=v}
  animate(frames,options){this.animation={frames,options,cancelled:false,cancel(){this.cancelled=true}};return this.animation;}
}
function harness(reduced=false) {
  const stage=new Node('div');
  const window={matchMedia:()=>({matches:reduced})};
  runInNewContext(source,{window,document:{getElementById:()=>stage,createElement:tag=>new Node(tag)}});
  return {stage,fx:window.HSITEffects};
}
const visit=(node,predicate)=>[...(predicate(node)?[node]:[]),...node.children.flatMap(x=>visit(x,predicate))];
const by=(node,cls)=>visit(node,n=>n.className.split(' ').includes(cls));
const texts=node=>[node.textContent,...node.children.flatMap(texts)].filter(Boolean).join(' ');
const settled=(result,extra={})=>({id:'round',status:'settled',asset:'PLAY',stake:'2',payout:'0',result,...extra});

test('both slot games display the exact returned symbols and multiplier',()=>{
  const {stage,fx}=harness();
  for(const [game,reels] of [['slot3',[2,1,4]],['slot5',[5,5,5,0,3]]]){
    fx.render(game,settled({reels,multiplierNumerator:0,multiplierDenominator:1}));
    assert.deepEqual(by(stage,'motion-symbol').map(n=>n.textContent),reels.map(n=>['♠','♥','♦','♣','★','7'][n]));
    assert.equal(by(stage,'motion-reel').length,reels.length);
    assert.equal(by(stage,'motion-settlement').length,1);
  }
});
test('dice shows exact hundredth, threshold and correct marker',()=>{
  const {stage,fx}=harness();
  fx.render('dice',settled({roll:4999,threshold:50}));
  assert.match(texts(stage),/49\.99/);
  assert.equal(by(stage,'motion-marker')[0].styles.left,'49.99%');
  assert.equal(by(stage,'motion-range')[0].styles['--threshold'],'50%');
  assert.match(texts(stage),/Below selected threshold/);
  fx.render('dice',settled({roll:5000,threshold:50}));
  assert.match(texts(stage),/At or above selected threshold/);
});
test('all wheel segments align exactly with the pointer and have correct labels',()=>{
  const {stage,fx}=harness();
  const roulette=[0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26];
  for(let i=0;i<37;i++){
    fx.render('roulette',settled({number:roulette[i],color:'red'}));
    assert.equal(by(stage,'motion-wedge')[i].textContent,String(roulette[i]));
    assert.equal(by(stage,'motion-disc')[0].styles.transform,'rotate('+(-i*(360/37))+'deg)');
  }
  for(let i=0;i<32;i++){
    const multiplier=i<16?0:i<24?1:i<28?2:i<30?3:i===30?4:5;
    fx.render('wheel',settled({segment:i,multiplier}));
    assert.equal(by(stage,'motion-wedge')[i].textContent,multiplier+'×');
    assert.equal(by(stage,'motion-disc')[0].styles.transform,'rotate('+(-i*(360/32))+'deg)');
  }
});
test('Plinko follows each server path and lands in each of the 13 slots',()=>{
  const {stage,fx}=harness();
  for(let slot=0;slot<=12;slot++){
    const path=Array.from({length:12},(_,i)=>i<slot?1:0);
    fx.render('plinko',settled({path,slot,multiplierNumerator:1,multiplierDenominator:2}));
    const ball=by(stage,'motion-ball')[0];
    assert.equal(ball.animation.frames.length,14);
    assert.equal(ball.animation.frames.at(-1).left,(50+(2*slot-12)*3.5)+'%');
    assert.equal(ball.styles.left,ball.animation.frames.at(-1).left);
    assert.equal(by(stage,'motion-bin').length,13);
    assert.equal(by(stage,'motion-bin')[slot].className,'motion-bin is-landed');
  }
});
test('bingo and lottery show exactly the draw and only actual matches',()=>{
  const {stage,fx}=harness();
  for(const [game,drawn,matches] of [['bingo',Array.from({length:20},(_,i)=>i+1),[1,6,12,20]],['lottery',[3,9,14],[9]]]){
    fx.render(game,settled({drawn,matches}));
    assert.deepEqual(by(stage,'motion-number').map(n=>Number(n.textContent)),drawn);
    assert.deepEqual(by(stage,'is-match').map(n=>Number(n.textContent)),matches);
  }
});
test('blackjack animates only new cards and dealer reveal; no active settlement',()=>{
  const {stage,fx}=harness();
  const active=(player)=>({id:'round',status:'active',result:{player,dealer:[0,null],playerValue:17,dealerValue:null}});
  fx.render('blackjack',active([4,11]));
  assert.equal(by(stage,'is-hidden').length,1);
  assert.equal(by(stage,'motion-settlement').length,0);
  fx.render('blackjack',active([4,11,1]));
  assert.equal(by(stage,'motion-card').filter(n=>n.animation).length,1);
  fx.render('blackjack',settled({player:[4,11,1],dealer:[0,14],playerValue:17,dealerValue:13}));
  assert.equal(by(stage,'is-hidden').length,0);
  assert.equal(by(stage,'motion-card').filter(n=>n.animation).length,1);
  assert.equal(by(stage,'motion-settlement').length,1);
});
test('reduced motion immediately shows exact atomic amounts in every currency',()=>{
  const {stage,fx}=harness(true);
  for(const [asset,value,expected] of [['PLAY','100','100 PLAY'],['BTC','1','0.00000001 BTC'],['ETH','1','0.000000000000000001 ETH'],['USDT','1000001','1.000001 USDT']]){
    fx.render('dice',settled({roll:2,threshold:50},{asset,payout:value}));
    assert.ok(texts(stage).includes(expected));
    assert.equal(visit(stage,n=>n.animation).length,0);
  }
  fx.render('blackjack',settled({player:[0,12],dealer:[4,6],playerValue:21,dealerValue:12,doubled:true},{stake:'5',payout:'20'}));
  assert.match(texts(stage),/Total stake 10 PLAY/);
});
test('new results cancel animations from the previous scene',()=>{
  const {stage,fx}=harness();
  const result=settled({roll:2,threshold:50});
  fx.render('dice',result);
  const animation=by(stage,'motion-die')[0].animation;
  fx.render('dice',result);
  assert.equal(animation.cancelled,true);
  fx.reset();
  assert.equal(by(stage,'motion-die')[0].animation.cancelled,true);
});
