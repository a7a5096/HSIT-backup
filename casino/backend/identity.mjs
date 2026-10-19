import { createHash, randomBytes } from 'node:crypto';

const SESSION_COOKIE='__Host-hsit_session';
const tokenHash=token=>createHash('sha256').update(token).digest('hex');
const fail=(status,message)=>Object.assign(new Error(message),{status});
const projection={_id:1,email:1,username:1,password:1};
export class Identity {
  constructor(store,env,{findUser,comparePassword,clock=Date.now}={}){
    this.store=store;this.env=env;this.findUser=findUser;this.comparePassword=comparePassword;this.clock=clock;this.client=null;
    store.db.exec('CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,player TEXT NOT NULL,expires INTEGER NOT NULL,created INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);');
  }
  configured(){return this.env.IDENTITY_BRIDGE_VERIFIED==='true'&&!!(this.findUser||this.env.CASINO_IDENTITY_MONGODB_URI);}
  async lookup(email){
    if(this.findUser)return this.findUser(email,projection);
    if(!this.env.CASINO_IDENTITY_MONGODB_URI)throw fail(503,'Read-only account database is not configured');
    if(!this.client){
      const {MongoClient}=await import('mongodb');
      this.client=new MongoClient(this.env.CASINO_IDENTITY_MONGODB_URI,{maxPoolSize:5,serverSelectionTimeoutMS:8000,connectTimeoutMS:8000});
      await this.client.connect();
    }
    // Read only: no User model, payout service, updateOne, save or legacy HTTP auth call.
    const escaped=email.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return this.client.db().collection('users').findOne({email:{$regex:'^'+escaped+'$',$options:'i'}},{projection});
  }
  async login(input){
    if(!this.configured())throw fail(503,'Read-only identity integration is not configured');
    if(typeof input.email!=='string'||input.email.length>254||typeof input.password!=='string'||input.password.length<1||Buffer.byteLength(input.password,'utf8')>72)throw fail(400,'Invalid sign-in fields');
    const email=input.email.trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw fail(400,'Invalid sign-in fields');
    const user=await this.lookup(email);
    const compare=this.comparePassword||((await import('bcryptjs')).default.compare);
    // Use a bcrypt cost-10 dummy hash when there is no user to reduce account-enumeration timing differences.
    const hash=user?.password||'$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
    const valid=await compare(input.password,hash);
    const id=user?._id?.toString();
    if(!valid||typeof id!=='string'||!/^[a-f0-9]{24}$/i.test(id))throw fail(401,'Invalid email or password');
    const player='hsit:'+id.toLowerCase(),token=randomBytes(32).toString('hex'),now=this.clock(),expires=now+3600000;
    this.store.transaction(()=>{
      this.store.run('INSERT OR IGNORE INTO players(id) VALUES(?)',player);
      this.store.run('DELETE FROM sessions WHERE expires<=?',now);
      this.store.run('INSERT INTO sessions VALUES(?,?,?,?)',tokenHash(token),player,expires,now);
      this.store.audit('session-created',player,'password-authentication');
    });
    return {cookie:`${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=3600`,profile:{id:player,username:String(user.username||''),email:String(user.email||email)},expires};
  }
  authenticate(request){
    const cookies=String(request.headers.cookie||'').split(';').map(x=>x.trim()),values=cookies.filter(x=>x.startsWith(SESSION_COOKIE+'='));
    if(values.length!==1)throw fail(401,'Sign in required');
    const token=values[0].slice(SESSION_COOKIE.length+1);if(!/^[a-f0-9]{64}$/.test(token))throw fail(401,'Sign in required');
    const session=this.store.one('SELECT player,expires FROM sessions WHERE hash=?',tokenHash(token));
    if(!session||session.expires<=BigInt(this.clock()))throw fail(401,'Session expired; sign in again');
    return session.player;
  }
  logout(request){
    const value=String(request.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(SESSION_COOKIE+'='));
    if(value){const token=value.slice(SESSION_COOKIE.length+1);if(/^[a-f0-9]{64}$/.test(token))this.store.run('DELETE FROM sessions WHERE hash=?',tokenHash(token));}
    return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
  }
  async close(){await this.client?.close();}
}
