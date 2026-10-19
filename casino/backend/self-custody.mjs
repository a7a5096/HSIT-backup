import { randomBytes, randomUUID, createCipheriv, createDecipheriv } from 'node:crypto';
import { Wallet } from 'ethers';
import * as bitcoin from 'bitcoinjs-lib';
import ECPairFactory from 'ecpair';
import * as ecc from 'tiny-secp256k1';

const ECPair=ECPairFactory(ecc);
const need=(ok,msg)=>{if(!ok)throw Error(msg);};

function cryptoKey(env){
  const hex=env.WALLET_KEY_ENCRYPTION_KEY||'';
  need(/^[a-f0-9]{64}$/i.test(hex),'Wallet key encryption is not configured');
  return Buffer.from(hex,'hex');
}
function seal(secret,id,env){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',cryptoKey(env),iv);
  cipher.setAAD(Buffer.from(id));
  const data=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
  return {ciphertext:data.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64')};
}
function unseal(row,env){
  const decipher=createDecipheriv('aes-256-gcm',cryptoKey(env),Buffer.from(row.iv,'base64'));
  decipher.setAAD(Buffer.from(row.id));
  decipher.setAuthTag(Buffer.from(row.tag,'base64'));
  return Buffer.concat([decipher.update(Buffer.from(row.ciphertext,'base64')),decipher.final()]).toString('utf8');
}

export class SelfCustody {
  constructor(store,env){this.store=store;this.env=env;}
  async keyFor(player,chain){
    return this.store.one('wallet_keys',{player,chain},{});
  }
  async issueEvm(player){
    let row=await this.keyFor(player,'ethereum');
    if(row)return row;
    const wallet=Wallet.createRandom(), id=randomUUID(), encrypted=seal(wallet.privateKey,id,this.env);
    await this.store.insert('wallet_keys',{id,player,chain:'ethereum',address:wallet.address.toLowerCase(),...encrypted,created:Date.now()},false);
    return this.keyFor(player,'ethereum');
  }
  async issueBitcoin(player){
    let row=await this.keyFor(player,'bitcoin');
    if(row)return row;
    const pair=ECPair.makeRandom({network:bitcoin.networks.bitcoin});
    const payment=bitcoin.payments.p2wpkh({pubkey:Buffer.from(pair.publicKey),network:bitcoin.networks.bitcoin});
    need(payment.address,'Bitcoin address generation failed');
    const id=randomUUID(), encrypted=seal(pair.toWIF(),id,this.env);
    await this.store.insert('wallet_keys',{id,player,chain:'bitcoin',address:payment.address,...encrypted,created:Date.now()},false);
    return this.keyFor(player,'bitcoin');
  }
  async issue(player,asset){
    need(['BTC','ETH','USDT'].includes(asset),'Unsupported asset');
    const chain=asset==='BTC'?'bitcoin':'ethereum';
    const key=chain==='bitcoin'?await this.issueBitcoin(player):await this.issueEvm(player);
    const existing=await this.store.one('addresses',{player,asset},{});
    if(existing)return existing;
    const row={id:randomUUID(),player,asset,address:key.address,chain};
    await this.store.insert('addresses',row,true);
    return this.store.one('addresses',{player,asset},{});
  }
  async exportKey(addressId){
    const address=await this.store.one('addresses',{id:addressId},{});
    need(address,'Unknown deposit address');
    const key=await this.keyFor(address.player,address.chain);
    need(key && key.address.toLowerCase()===address.address.toLowerCase(),'Wallet key mismatch');
    return {addressId,address:address.address,chain:address.chain,asset:address.asset,secret:unseal(key,this.env)};
  }
}
