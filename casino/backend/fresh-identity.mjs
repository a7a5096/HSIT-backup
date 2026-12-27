import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

const COOKIE = '__Host-hsit_session';
const PLAY_SCALE = 1_000_000n;
const STARTING_PLAY = 100n * PLAY_SCALE;
const hashToken = token => createHash('sha256').update(token).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status });

export class FreshIdentity {
  constructor(store, env, {clock = Date.now, accessGate = null} = {}) {
    this.store = store;
    this.env = env;
    this.clock = clock;
    this.accessGate = accessGate;
  }
  configured() { return true; }
  async startSession(user) {
    const token = randomBytes(32).toString('hex');
    const now = this.clock();
    const expires = now + 3600000;
    await this.store.transaction(async () => {
      await this.store.insert('players', {id: user.id}, true);
      if (!(await this.store.one('play_tokens',{player:user.id},{}))) await this.store.insert('play_tokens',{player:user.id,balance:STARTING_PLAY,granted:STARTING_PLAY,unitScale:PLAY_SCALE,created:now},false);
      await this.store.update('players',{id:user.id},{$set:{session_expires:expires}});
      await this.store.remove('sessions', {expires: {$lte: now}});
      await this.store.insert('sessions', {hash: hashToken(token), player: user.id, expires, created: now}, false);
      await this.store.audit('session-created', user.id, 'casino-authentication');
    });
    return {
      cookie: `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=3600`,
      profile: {id: user.id, username: user.username, email: user.email},
      expires
    };
  }
  validate(input, isRegistration) {
    const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
    const password = input?.password;
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > 72 ||
      password.length < (isRegistration ? 12 : 1)) throw fail(400, 'Invalid account credentials');
    return {email, password};
  }
  async register(input) {
    const {email, password} = this.validate(input, true);
    const username = typeof input?.username === 'string' ? input.username.trim() : '';
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(username)) throw fail(400, 'Username must be 3–40 letters, digits, hyphens or underscores');
    const id = 'casino:' + randomUUID();
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      await this.store.transaction(async () => {
        await this.store.insert('casino_users', {
          id, email, username, passwordHash, created: this.clock(), status: 'unverified'
        }, false);
        await this.store.insert('play_tokens', {player:id, balance:STARTING_PLAY, granted:STARTING_PLAY, unitScale:PLAY_SCALE, created:this.clock()}, false);
        await this.store.audit('account-created', id, 'public-registration-casino-account');
      });
    } catch (error) {
      if (error.code === 11000) throw fail(409, 'Email or username already registered');
      throw error;
    }
    // Registration never inherits legacy balances, addresses, keys or identity-verification status.
    return this.startSession({id, email, username});
  }
  async login(input) {
    const {email, password} = this.validate(input, false);
    const user = await this.store.one('casino_users', {email}, {});
    const dummy = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
    const valid = await bcrypt.compare(password, user?.passwordHash || dummy);
    if (!valid || user?.status === 'blocked') throw fail(401, 'Invalid email or password');
    return this.startSession(user);
  }
  async authenticate(request) {
    const cookies = String(request.headers.cookie || '').split(';').map(x => x.trim());
    const values = cookies.filter(x => x.startsWith(COOKIE + '='));
    if (values.length !== 1) throw fail(401, 'Sign in required');
    const token = values[0].slice(COOKIE.length + 1);
    if (!/^[a-f0-9]{64}$/.test(token)) throw fail(401, 'Sign in required');
    const session = await this.store.one('sessions', {hash: hashToken(token)}, {});
    if (!session || session.expires <= BigInt(this.clock()) || !session.player.startsWith('casino:')) throw fail(401, 'Session expired; sign in again');
    const user = await this.store.one('casino_users', {id: session.player}, {});
    if (!user || user.status === 'blocked') throw fail(401, 'Account unavailable');
    return user.id;
  }
  async logout(request) {
    const value = String(request.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='));
    if (value) {
      const token = value.slice(COOKIE.length + 1);
      if (/^[a-f0-9]{64}$/.test(token)) await this.store.remove('sessions', {hash: hashToken(token)});
    }
    return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
  }
  async close() {}
}
