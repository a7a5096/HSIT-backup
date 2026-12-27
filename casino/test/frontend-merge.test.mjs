import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import {randomUUID} from 'node:crypto';

const read=name=>readFileSync(new URL('../dist/'+name,import.meta.url),'utf8');
test('merged wallet and animations load without a redemption button; signed-out play shows a message',async()=>{
  const html=read('index.html'),script=read('casino.js');
  const ids=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,{
    id,textContent:'',innerHTML:'',value:'',hidden:false,disabled:false,
    addEventListener(){},showModal(){this.open=true},close(){this.open=false}
  }]));
  assert.match(html,/href="\/casino\.css\?v=2"/);
  assert.match(html,/href="\/game-motion\.css\?v=2"/);
  assert.match(html,/href="\/wallet\.css\?v=2"/);
  assert.match(html,/src="\/game-effects\.js\?v=2"/);
  const requests=[];
  const context=createContext({
    document:{getElementById:id=>ids.get(id)||null,addEventListener(){}},
    window:{HSITEffects:{reset(){},render(){}}},
    crypto:{randomUUID},sessionStorage:{removeItem(){},getItem(){return null}},
    setTimeout(){},fetch:async(path)=>{
      requests.push(path);
      return {ok:path!='/api/session',json:async()=>path==='/catalog.json'?JSON.parse(read('catalog.json')):{ready:false,identityConfigured:true}};
    }
  });
  await runInContext(script,context);
  assert.match(ids.get('games').innerHTML,/game-card/);
  assert.match(ids.get('balances').innerHTML,/UBT/);
  runInContext('showGame("dice")',context);
  assert.match(ids.get('gameMessage').textContent,/sign in before playing/i);
  await runInContext('wager()',context);
  assert.match(ids.get('gameMessage').textContent,/sign in before playing/i);
  assert.ok(!requests.some(path=>path.includes('/bet')));
});
