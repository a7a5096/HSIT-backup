import test from 'node:test';
import assert from 'node:assert/strict';
import { Blockchair } from '../backend/blockchair.mjs';

test('Blockchair parser accepts confirmed BTC deposits and rejects shallow ones',async()=>{
  const api=new Blockchair({BTC_CONFIRMATIONS:'3'});
  api.get=async()=>({data:{bc1test:{transactions:[
    {block_id:100,hash:'a'.repeat(64),balance_change:5000},
    {block_id:102,hash:'b'.repeat(64),balance_change:7000},
    {block_id:101,hash:'c'.repeat(64),balance_change:-2000}
  ]}},context:{state:102}});
  const rows=await api.bitcoinDeposits('bc1test');
  assert.equal(rows.length,2);
  assert.equal(rows[0].finalized,true);
  assert.equal(rows[1].finalized,false);
  assert.equal(rows[0].atomic,5000n);
});

test('Blockchair parser verifies ETH and USDT recipients and confirmations',async()=>{
  const address='0x1111111111111111111111111111111111111111', usdt='0xdac17f958d2ee523a2206206994597c13d831ec7';
  const api=new Blockchair({ETH_CONFIRMATIONS:'12'});
  api.get=async path=>{
    if(path.includes('/dashboards/address/'))return {data:{[address]:{transactions:['0x'+'a'.repeat(64)]}},context:{state:220,state_layer_2:220}};
    return {data:{['0x'+'a'.repeat(64)]:{
      transaction:{block_id:200,recipient:address,value:'1000000000000000',failed:false},
      layer_2:{erc_20:[{token_address:usdt,token_decimals:6,recipient:address,value:'2500000'}]}
    }},context:{state:220,state_layer_2:220}};
  };
  const eth=await api.evmDeposits(address,'ETH'), token=await api.evmDeposits(address,'USDT');
  assert.equal(eth[0].atomic,1000000000000000n);
  assert.equal(eth[0].finalized,true);
  assert.equal(token[0].atomic,2500000n);
  assert.equal(token[0].finalized,true);
});
