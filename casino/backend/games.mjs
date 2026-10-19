import { createHmac, createHash, randomBytes } from 'node:crypto';

export const VERSION = 'hsit-games-1';
export const seedHash = seed => createHash('sha256').update(seed).digest('hex');
export const newSeed = () => randomBytes(32).toString('hex');
export function rng(seed, clientSeed, roundId) {
  let cursor = 0;
  return n => {
    if (!Number.isSafeInteger(n) || n < 1 || n > 2 ** 32) throw Error('Invalid RNG bound');
    const ceiling = Math.floor(2 ** 32 / n) * n;
    for (;;) {
      const word = createHmac('sha256', Buffer.from(seed, 'hex'))
        .update(JSON.stringify([VERSION, clientSeed, roundId, cursor++])).digest().readUInt32BE();
      if (word < ceiling) return word % n;
    }
  };
}
const need = (test, message) => { if (!test) throw new Error(message); };
const int = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;
export const payout = (stake, numerator, denominator = 1) => stake * BigInt(numerator) / BigInt(denominator);
const shuffle = (list, random) => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = random(i + 1); [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};
const range = n => Array.from({length:n}, (_, i) => i + 1);
export const RED = [1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36];
export const WHEEL = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1,2,2,2,2,3,3,4,5];
export const PLINKO = [1000,120,30,12,6,3,2,3,6,12,30,120,1000];
// Normalize the complete binomial distribution to 97%, before atomic-unit rounding.
export const PLINKO_DENOM = PLINKO.reduce((sum,v,i) => {
  let c = 1; for (let j = 1; j <= i; j++) c = c * (13-j) / j;
  return sum + v * c;
},0) * 100;
export const CATALOG = [
  {id:'bingo',name:'Bingo',category:'Numbers',rtp:'95% before rounding',rule:'Pick 5 different numbers from 1–40. Twenty numbers are drawn. All 5 must match. Gross return is 95% of fair odds.'},
  {id:'plinko',name:'Plinko',category:'Originals',rtp:'97% before rounding',rule:'12 independent left/right steps. All 13 binomial-weighted multipliers are displayed. No physics affects results.'},
  {id:'dice',name:'Dice',category:'Originals',rtp:'99% before rounding',rule:'Roll from 0.00 to 99.99. Win below the selected whole-percent threshold (1–98). Gross multiplier: 99 / threshold.'},
  {id:'roulette',name:'Roulette',category:'Tables',rtp:'97.297% before rounding',rule:'European single-zero wheel. Straight number pays 36× gross; red, black, odd or even pays 2×. Zero loses all outside bets.'},
  {id:'blackjack',name:'Blackjack',category:'Tables',rtp:'Not certified; strategy dependent',rule:'Six decks, freshly shuffled each round. Dealer stands on all 17s. Natural pays 3:2 profit. Hit, stand or double first two cards. No split, surrender or insurance. Dealer checks blackjack before player action.'},
  {id:'slot3',name:'Three Wheel Slot',category:'Slots',rtp:'97.222% before rounding',rule:'6 equally likely symbols per wheel. Three identical symbols pay 32× gross; exactly one pair pays 0.2× gross; otherwise zero.'},
  {id:'slot5',name:'Five Reel Slot',category:'Slots',rtp:'97.222% before rounding',rule:'One payline; 6 equally likely symbols per reel. Consecutive matching symbols from the left: 3 pay 20×, 4 pay 80×, 5 pay 260× gross. Longest combination only.'},
  {id:'wheel',name:'Wheel of Fortune',category:'Originals',rtp:'96.875% before rounding',rule:'32 equally likely segments: sixteen 0×, eight 1×, four 2×, two 3×, one 4× and one 5× gross.'},
  {id:'lottery',name:'Lottery',category:'Numbers',rtp:'95% before rounding',rule:'Instant fixed-prize lottery. Pick 3 different numbers from 1–20. Three numbers are drawn without replacement. All 3 must match, in any order. Gross return: 1083×. This is not a scheduled pooled jackpot.'}
];
export function validate(game, options = {}) {
  need(CATALOG.some(x => x.id === game), 'Unknown game');
  need(options && typeof options === 'object' && !Array.isArray(options), 'Invalid options');
  if (game === 'dice') need(int(options.threshold,1,98), 'Dice threshold must be 1–98');
  if (game === 'roulette') {
    need(['number','red','black','odd','even'].includes(options.type), 'Invalid roulette bet');
    if (options.type === 'number') need(int(options.number,0,36), 'Roulette number must be 0–36');
  }
  if (game === 'bingo' || game === 'lottery') {
    const count = game === 'bingo' ? 5 : 3, max = game === 'bingo' ? 40 : 20;
    need(Array.isArray(options.numbers) && options.numbers.length === count && new Set(options.numbers).size === count && options.numbers.every(n=>int(n,1,max)), `Select ${count} unique numbers from 1–${max}`);
  }
  return options;
}
export function maxReturn(game, stake, o = {}) {
  validate(game,o);
  switch(game) {
    case 'dice': return payout(stake,99,o.threshold);
    case 'roulette': return stake * (o.type === 'number' ? 36n : 2n);
    case 'slot3': return stake*32n;
    case 'slot5': return stake*260n;
    case 'wheel': return stake*5n;
    case 'plinko': return payout(stake, Math.max(...PLINKO)*4096*97,PLINKO_DENOM);
    case 'bingo': return payout(stake, 95*40*39*38*37*36, 100*20*19*18*17*16);
    case 'lottery': return stake*1083n;
    case 'blackjack': return stake*4n; // escrow capacity also covers first-action double down
  }
}
export function resolveInstant(game, stake, o, random) {
  validate(game,o); let result, win = 0n;
  switch(game) {
    case 'dice': {
      const roll = random(10000); result={roll,threshold:o.threshold};
      if (roll < o.threshold*100) win=payout(stake,99,o.threshold); break;
    }
    case 'roulette': {
      const number = random(37); const color = number === 0 ? 'green' : RED.includes(number) ? 'red' : 'black';
      result={number,color};
      const hit=o.type==='number' ? number===o.number : number!==0 && (o.type===color || (o.type==='odd'&&number%2===1) || (o.type==='even'&&number%2===0));
      if(hit) win=stake*(o.type==='number'?36n:2n); break;
    }
    case 'plinko': {
      const path=Array.from({length:12},()=>random(2)), slot=path.reduce((a,b)=>a+b,0);
      result={path,slot,multiplierNumerator:PLINKO[slot]*4096*97,multiplierDenominator:PLINKO_DENOM};
      win=payout(stake,result.multiplierNumerator,result.multiplierDenominator); break;
    }
    case 'slot3': case 'slot5': {
      const reels=Array.from({length:game==='slot3'?3:5},()=>random(6)); let count=1, numerator=0,denominator=1;
      if(game==='slot3') {
        const unique=new Set(reels).size; if(unique===1) numerator=32; else if(unique===2){numerator=1;denominator=5;}
      } else {
        while(count<5&&reels[count]===reels[0]) count++;
        numerator=({3:20,4:80,5:260})[count]||0;
      }
      result={reels,matching:count,multiplierNumerator:numerator,multiplierDenominator:denominator};win=payout(stake,numerator,denominator);break;
    }
    case 'wheel': {
      const segment=random(32); result={segment,multiplier:WHEEL[segment]};win=stake*BigInt(WHEEL[segment]);break;
    }
    case 'bingo': case 'lottery': {
      const drawn=shuffle(range(game==='bingo'?40:20),random).slice(0,game==='bingo'?20:3);
      const matches=o.numbers.filter(n=>drawn.includes(n));result={drawn,matches};
      if(matches.length===o.numbers.length) win=maxReturn(game,stake,o);break;
    }
    default: throw Error('Stateful game requires blackjack engine');
  }
  return {result, payout:win};
}
export function handValue(cards) {
  let total=0,aces=0; for(const card of cards){const rank=card%13; if(rank===0){aces++;total+=11;}else total+=Math.min(rank+1,10);}
  while(total>21&&aces){total-=10;aces--;}
  return total;
}
const natural = cards => cards.length===2&&handValue(cards)===21;
export function startBlackjack(random) {
  const shoe=shuffle(Array.from({length:312},(_,i)=>i%52),random);
  const player=[shoe.pop(),shoe.pop()],dealer=[shoe.pop(),shoe.pop()];
  return {shoe,player,dealer,doubled:false,status:natural(player)||natural(dealer)?'settled':'active'};
}
export function actBlackjack(previous, action) {
  need(previous.status==='active','Blackjack round already finished');
  need(['hit','stand','double'].includes(action),'Invalid blackjack action');
  const s=structuredClone(previous);
  if(action==='double'){need(s.player.length===2&&!s.doubled,'Double only on initial two cards');s.doubled=true;}
  if(action!=='stand') s.player.push(s.shoe.pop());
  if(action==='stand'||action==='double'||handValue(s.player)>=21){
    if(handValue(s.player)<=21) while(handValue(s.dealer)<17) s.dealer.push(s.shoe.pop());
    s.status='settled';
  }
  return s;
}
export function blackjackPayout(state, originalStake) {
  need(state.status==='settled','Blackjack round still active');
  const stake=originalStake*(state.doubled?2n:1n),p=handValue(state.player),d=handValue(state.dealer);
  if(natural(state.player)&&natural(state.dealer)) return stake;
  if(natural(state.dealer)) return 0n;
  if(natural(state.player)) return payout(stake,5,2);
  if(p>21) return 0n;
  if(d>21||p>d) return stake*2n;
  if(p===d) return stake;
  return 0n;
}
export function publicBlackjack(s) {
  return {player:s.player,dealer:s.status==='active'?[s.dealer[0],null]:s.dealer,playerValue:handValue(s.player),dealerValue:s.status==='active'?null:handValue(s.dealer),status:s.status,doubled:s.doubled};
}
