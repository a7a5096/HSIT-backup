'use strict';
(() => {
  const WHEEL=[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1,2,2,2,2,3,3,4,5];
  const PLINKO=[1000,120,30,12,6,3,2,3,6,12,30,120,1000];
  const PLINKO_DENOM=PLINKO.reduce((sum,v,i)=>{let c=1;for(let j=1;j<=i;j++)c=c*(13-j)/j;return sum+v*c;},0)*100;
  const ROULETTE=[0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26];
  const step=list=>Number(Number(list).toFixed(3)).toString()+'×', plinkoAt=i=>step(PLINKO[i]*4096*97/PLINKO_DENOM), pair=(i,list,n)=>[list[(i-1+n)%n],list[(i+1)%n]], best=list=>Math.max(...list);
  function tier(game,response){const stake=BigInt(response.stake??0),out=BigInt(response.payout??0);if(response.status==='active')return null;if(out===0n)return 'loss';if(!stake)return 'win';if(out<stake)return 'return';const ratio=Number(out)/Number(stake);if(ratio>=15)return 'jackpot';if(ratio>=2)return 'big';return 'win';}
  function detect(game,response){if(response.status==='active')return null;const t=tier(game,response);if(['win','big','jackpot'].includes(t))return null;const r=response.result||{},soft=(label,detail)=>({tier:'soft',label,detail}),hard=(label,detail)=>({tier:'hard',label,detail});switch(game){
    case 'dice':{const gap=Number(r.roll)-Number(r.threshold)*100;if(gap<0||gap>=100)return null;const text=(gap/100).toFixed(2);return gap<25?hard('Missed by '+text,'A fraction over your threshold'):soft('Missed by '+text,'Just above your threshold');}
    case 'plinko':{const slot=Number(r.slot),n=pair(slot,PLINKO,13).filter(v=>v>PLINKO[slot]);if(!n.length)return null;const top=best(n),label='One slot from '+plinkoAt(PLINKO.indexOf(top));return top>=PLINKO[slot]*4?hard(label,'The next bin over'):soft(label,'The next bin over');}
    case 'wheel':{const n=pair(Number(r.segment),WHEEL,32).filter(v=>v>WHEEL[Number(r.segment)]);return n.length?hard('One segment from '+best(n)+'×','The next wedge over'):null;}
    case 'roulette':{if(Number(r.number)===0)return soft('Zero','The house edge landed');const n=pair(ROULETTE.indexOf(Number(r.number)),ROULETTE,37).filter(v=>v!==0);return n.length?soft('So close on the wheel','Landed beside '+n.join(' and ')):null;}
    case 'slot3':return new Set(r.reels||[]).size===2?soft('Two of three','One symbol from a triple'):null;
    case 'slot5':{const m=Number(r.matching);if(m===2)return hard('One reel short of 20×','Two matched from the left');if(m===3)return hard('One reel short of 80×','Three matched from the left');return null;}
    case 'lottery':return(r.matches||[]).length===2?hard('Two of three drawn','One number away'):null;
    case 'bingo':return(r.matches||[]).length===4?hard('Four of five','One number away'):null;
    case 'blackjack':{const p=Number(r.playerValue),d=Number(r.dealerValue);if(p===22)return hard('Bust by one','One point over');if(p===20&&d===21)return hard('Lost by one','Dealer had 21');return null;}
    default:return null;}}
  window.HSITNearMiss={detect,tier,WHEEL,PLINKO,PLINKO_DENOM,ROULETTE};
})();
