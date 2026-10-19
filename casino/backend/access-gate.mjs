import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';

const hash = value => createHash('sha256').update(String(value)).digest('hex');
const fail = (status,message) => Object.assign(new Error(message),{status});

export class AccessGate {
  constructor(store,{clock=Date.now}={}) { this.store=store; this.clock=clock; }

  async createInvite({days=30}={}) {
    if (!Number.isInteger(days) || days < 1 || days > 365) throw fail(400,'Invalid invite lifetime');
    const code=randomBytes(24).toString('base64url'), now=this.clock();
    await this.store.insert('invites',{id:randomUUID(),code_hash:hash(code),created:now,expires:now+days*86400000,used_at:0n,used_by:null},false);
    return {code,expires:now+days*86400000};
  }

  async consumeInvite(code,player) {
    if (typeof code!=='string' || code.length<20 || code.length>128) throw fail(403,'Valid invitation required');
    return this.store.transaction(async()=>{
      const row=await this.store.one('invites',{code_hash:hash(code)},{});
      const now=BigInt(this.clock());
      if (!row || row.used_by || row.expires<=now) throw fail(403,'Valid invitation required');
      const changed=await this.store.update('invites',{id:row.id,used_by:null},{$set:{used_by:player,used_at:this.clock()}});
      if (changed!==1) throw fail(409,'Invitation was already used');
      await this.store.audit('invite-consumed',player,row.id);
      return true;
    });
  }

  async createChallenge(player) {
    const p=await this.store.one('players',{id:player},{});
    if (!p) throw fail(401,'Account unavailable');
    if ((p.skill_verified_at||0n)>0n) return {verified:true};
    const a=randomInt(7,20), b=randomInt(3,13), c=randomInt(10,51), d=randomInt(1,10);
    const answer=a*b+c-d, id=randomUUID(), now=this.clock();
    await this.store.insert('skill_challenges',{id,player,question:`(${a} × ${b}) + ${c} − ${d} = ?`,answer,attempts:0n,created:now,expires:now+10*60000,completed_at:0n},false);
    return {id,question:`(${a} × ${b}) + ${c} − ${d} = ?`,expires:now+10*60000,maxAttempts:3};
  }

  async answerChallenge(player,input) {
    if (typeof input?.id!=='string' || typeof input?.answer!=='number' || !Number.isSafeInteger(input.answer)) throw fail(400,'Invalid skill-testing answer');
    const result=await this.store.transaction(async()=>{
      const row=await this.store.one('skill_challenges',{id:input.id,player},{});
      const now=BigInt(this.clock());
      if (!row || row.completed_at>0n || row.expires<=now) throw fail(400,'Skill-testing question expired');
      if (row.attempts>=3n) throw fail(429,'Skill-testing attempt limit reached');
      await this.store.update('skill_challenges',{id:row.id},{$inc:{attempts:1n}});
      const correct=BigInt(input.answer)===row.answer;
      if(correct){
        await this.store.update('skill_challenges',{id:row.id},{$set:{completed_at:this.clock()}});
        await this.store.update('players',{id:player},{$set:{skill_verified_at:this.clock()}});
        await this.store.audit('skill-question-passed',player,row.id);
      }
      return {correct};
    });
    if(!result.correct)throw fail(400,'Incorrect skill-testing answer');
    return {verified:true};
  }
}
