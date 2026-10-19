import { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { VERSION, newSeed, seedHash, rng, validate, maxReturn, resolveInstant, startBlackjack, actBlackjack, blackjackPayout, publicBlackjack } from './games.mjs';
import { atomicAmount, json, ASSETS } from './store.mjs';
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const hash = data => createHash('sha256').update(data).digest('hex');
export function releaseReadiness(env) {
  const required=['LICENSE_ID','LICENSE_JURISDICTION','GAME_CERTIFICATION_REFERENCE','SECURITY_AUDIT_REFERENCE','WALLET_PROVIDER_URL','WALLET_PROVIDER_KEY','COMPLIANCE_PROVIDER_URL','COMPLIANCE_PROVIDER_KEY','SEED_ENCRYPTION_KEY','WEBHOOK_SECRET','ALLOWED_PLAYER_COUNTRIES','IDENTITY_BRIDGE_AUDIT_REFERENCE','WALLET_RECONCILIATION_REFERENCE','CASINO_IDENTITY_MONGODB_URI'];
  const missing=required.filter(k=>!env[k]);
  if(env.LAUNCH_APPROVED!=='true')missing.push('LAUNCH_APPROVED');
  if(env.IDENTITY_BRIDGE_VERIFIED!=='true')missing.push('IDENTITY_BRIDGE_VERIFIED');
  if(env.SEED_ENCRYPTION_KEY&&!/^[a-f0-9]{64}$/i.test(env.SEED_ENCRYPTION_KEY))missing.push('VALID_SEED_ENCRYPTION_KEY');
  if(env.LICENSE_JURISDICTION&&!['CGA','AGLC'].includes(env.LICENSE_JURISDICTION))missing.push('SUPPORTED_LICENSE_JURISDICTION');
  for(const key of ['WALLET_PROVIDER_URL','COMPLIANCE_PROVIDER_URL']){
    if(env[key]){try{assert(new URL(env[key]).protocol==='https:','HTTPS');}catch{missing.push('VALID_'+key);}}
  }
  // These gates express configured evidence references; they do not verify a licence or certify the software.
  return {ready:missing.length===0,missing};
}
export class Engine {
  constructor(store,env){this.store=store;this.env=env;}
  ready(){const state=releaseReadiness(this.env);assert(state.ready,'Real-money operations unavailable: release requirements incomplete');}
  seal(value,id){
    assert(/^[a-f0-9]{64}$/i.test(this.env.SEED_ENCRYPTION_KEY||''),'Seed encryption is not configured');
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(this.env.SEED_ENCRYPTION_KEY,'hex'),iv);cipher.setAAD(Buffer.from(id));
    const encrypted=Buffer.concat([cipher.update(json(value)),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64');
  }
  unseal(value,id){const buf=Buffer.from(value,'base64'),cipher=createDecipheriv('aes-256-gcm',Buffer.from(this.env.SEED_ENCRYPTION_KEY,'hex'),buf.subarray(0,12));cipher.setAAD(Buffer.from(id));cipher.setAuthTag(buf.subarray(12,28));return JSON.parse(Buffer.concat([cipher.update(buf.subarray(28)),cipher.final()]).toString());}
  idempotent(player,key,payload,fn){
    assert(typeof key==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(key),'A valid idempotency key is required');
    const fingerprint=hash(json(payload));
    return this.store.transaction(()=>{
      const old=this.store.one('SELECT * FROM requests WHERE player=? AND key=?',player,key);
      if(old){assert(old.hash===fingerprint,'Idempotency key reused with different request');return JSON.parse(old.response);}
      const response=fn();this.store.run('INSERT INTO requests VALUES(?,?,?,?,?)',player,key,fingerprint,json(response),Date.now());return response;
    });
  }
  eligible(player,asset,stake){
    const p=this.store.one('SELECT * FROM players WHERE id=?',player);assert(p,'Player verification required');
    assert(p.kyc==='approved'&&p.age_verified===1n&&p.aml==='approved','KYC, age and AML approval required');
    assert((this.env.ALLOWED_PLAYER_COUNTRIES||'').split(',').includes(p.jurisdiction),'Player jurisdiction is not approved');
    assert(p.excluded_until<BigInt(Date.now()),'Player is self-excluded');
    assert(p.session_expires>BigInt(Date.now()),'Session time limit reached');
    const limits=this.store.one('SELECT * FROM limits WHERE player=? AND asset=?',player,asset);
    assert(limits,'Currency spending limits must be configured');
    assert(stake>0n&&stake<=limits.maximum_stake,'Stake exceeds the player limit');
    const a=this.store.one('SELECT * FROM activity WHERE player=? AND asset=? AND day=?',player,asset,new Date().toISOString().slice(0,10));
    assert((a?.wager||0n)+stake<=limits.daily_wager_limit,'Daily wager limit reached');
    const openRisk=this.store.one('SELECT COALESCE(SUM(at_risk),0) AS risk FROM activity WHERE player=? AND asset=?',player,asset).risk;
    assert((a?.loss||0n)+openRisk+stake<=limits.daily_loss_limit,'Daily loss limit reached');
    return {...p,...limits};
  }
  wagerActivity(player,asset,stake,roundId){
    const day=new Date().toISOString().slice(0,10);
    this.store.run('INSERT INTO activity(player,asset,day,wager,at_risk) VALUES(?,?,?,?,?) ON CONFLICT(player,asset,day) DO UPDATE SET wager=wager+excluded.wager,at_risk=at_risk+excluded.at_risk',player,asset,day,stake,stake);
    this.store.run('INSERT INTO round_wagers VALUES(?,?,?,?,?) ON CONFLICT(round_id,day) DO UPDATE SET stake=stake+excluded.stake',roundId,player,asset,day,stake);
  }
  prepare(player,clientSeed,key){
    this.ready();assert(typeof clientSeed==='string'&&clientSeed.length>=8&&clientSeed.length<=128,'Client seed must have 8–128 characters');
    return this.idempotent(player,key,{action:'prepare',clientSeed},()=>{
      assert(!this.store.one("SELECT id FROM rounds WHERE player=? AND status='active'",player),'Finish active round first');
      const id=randomUUID(),seed=newSeed(),commitment=seedHash(seed),created=Date.now();
      this.store.run('INSERT INTO rounds(id,player,sealed_seed,commitment,client_seed,created,expires) VALUES(?,?,?,?,?,?,?)',id,player,this.seal({seed},id),commitment,clientSeed,created,created+300000);
      this.store.audit('round-prepared',player,id);return {id,commitment,clientSeed,version:VERSION,expires:created+300000};
    });
  }
  settle(round,win,result,seed,totalStake){
    const s=this.store,escrow=s.account(round.id,round.asset,'escrow'),player=s.account(round.player,round.asset),house=s.account('house',round.asset);
    assert(win<=escrow.balance,'House liability reserve exhausted');
    s.transfer(escrow.id,player.id,win,'game-payout',round.id);
    s.transfer(escrow.id,house.id,escrow.balance-win,'game-settlement',round.id);
    const loss=totalStake>win?totalStake-win:0n;
    const wagers=s.query('SELECT * FROM round_wagers WHERE round_id=? ORDER BY day',round.id);let assigned=0n;
    for(let i=0;i<wagers.length;i++){const entry=wagers[i],share=i===wagers.length-1?loss-assigned:loss*entry.stake/totalStake;assigned+=share;s.run('UPDATE activity SET loss=loss+?,at_risk=at_risk-? WHERE player=? AND asset=? AND day=?',share,entry.stake,round.player,round.asset,entry.day);}
    const response={id:round.id,status:'settled',game:round.game,asset:round.asset,stake:totalStake,payout:win,result,proof:{version:VERSION,serverSeed:seed,commitment:round.commitment,clientSeed:round.client_seed,roundId:round.id},balance:s.one('SELECT balance FROM accounts WHERE id=?',player.id).balance};
    s.run("UPDATE rounds SET status='settled',result=?,state=NULL,step=step+1 WHERE id=?",json(response),round.id);s.audit('round-settled',round.player,round.id);return response;
  }
  bet(player,key,input){
    this.ready();validate(input.game,input.options);const stake=atomicAmount(input.amount,input.asset);
    return this.idempotent(player,key,{action:'bet',...input},()=>{
      const s=this.store,round=s.one('SELECT * FROM rounds WHERE id=? AND player=?',input.roundId,player);
      assert(round&&round.status==='prepared'&&round.expires>BigInt(Date.now()),'Round is unavailable or expired');
      assert(!s.one("SELECT id FROM rounds WHERE player=? AND status='active'",player),'Finish active round first');
      this.eligible(player,input.asset,stake);
      const seed=this.unseal(round.sealed_seed,round.id).seed;assert(seedHash(seed)===round.commitment,'Seed commitment mismatch');
      const random=rng(seed,round.client_seed,round.id),maximum=maxReturn(input.game,stake,input.options);
      const user=s.account(player,input.asset),house=s.account('house',input.asset),escrow=s.account(round.id,input.asset,'escrow');
      const reserve=maximum>stake?maximum-stake:0n;
      s.transfer(user.id,escrow.id,stake,'game-stake',round.id);s.transfer(house.id,escrow.id,reserve,'game-liability',round.id);
      Object.assign(round,{asset:input.asset,game:input.game,stake,options:json(input.options)});
      s.run('UPDATE rounds SET asset=?,game=?,stake=?,options=? WHERE id=?',input.asset,input.game,stake,round.options,round.id);
      this.wagerActivity(player,input.asset,stake,round.id);
      if(input.game==='blackjack'){
        const state=startBlackjack(random);
        if(state.status==='settled')return this.settle(round,blackjackPayout(state,stake),publicBlackjack(state),seed,stake);
        s.run("UPDATE rounds SET status='active',state=?,step=1,expires=? WHERE id=?",this.seal(state,round.id),Date.now()+900000,round.id);
        s.audit('blackjack-started',player,round.id);return {id:round.id,status:'active',game:'blackjack',asset:input.asset,stake,step:1,result:publicBlackjack(state),commitment:round.commitment};
      }
      const resolved=resolveInstant(input.game,stake,input.options,random);
      return this.settle(round,resolved.payout,resolved.result,seed,stake);
    });
  }
  blackjack(player,key,input){
    // Completing a funded round remains possible during a platform launch pause.
    return this.idempotent(player,key,{action:'blackjack',...input},()=>{
      const s=this.store,round=s.one('SELECT * FROM rounds WHERE id=? AND player=?',input.roundId,player);
      assert(round&&round.status==='active'&&round.game==='blackjack','No active blackjack round');
      assert(Number(round.step)===input.step,'Blackjack state changed; refresh before retrying');
      const previous=this.unseal(round.state,round.id);
      if(input.action==='double'){
        this.ready();const limits=this.eligible(player,round.asset,round.stake);assert(round.stake*2n<=limits.maximum_stake,'Double exceeds the maximum round stake');
        assert(previous.player.length===2&&!previous.doubled,'Double is unavailable');
        s.transfer(s.account(player,round.asset).id,s.account(round.id,round.asset,'escrow').id,round.stake,'blackjack-double',round.id);this.wagerActivity(player,round.asset,round.stake,round.id);
      }
      const state=actBlackjack(previous,input.action);
      if(state.status==='settled')return this.settle(round,blackjackPayout(state,round.stake),publicBlackjack(state),this.unseal(round.sealed_seed,round.id).seed,round.stake*(state.doubled?2n:1n));
      s.run('UPDATE rounds SET state=?,step=step+1 WHERE id=?',this.seal(state,round.id),round.id);
      return {id:round.id,status:'active',step:Number(round.step)+1,result:publicBlackjack(state)};
    });
  }
  exclude(player,key,days){
    assert(Number.isInteger(days)&&days>=1&&days<=36500,'Invalid exclusion period');
    return this.idempotent(player,key,{action:'exclude',days},()=>{
      this.store.run('INSERT OR IGNORE INTO players(id) VALUES(?)',player);
      this.store.run('UPDATE players SET excluded_until=MAX(excluded_until,?) WHERE id=?',Date.now()+days*86400000,player);
      this.store.audit('self-excluded',player,String(days));return {excluded:true};
    });
  }
  balances(player){return Object.keys(ASSETS).map(asset=>({asset,atomic:this.store.account(player,asset).balance,decimals:ASSETS[asset]}));}
}
