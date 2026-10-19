import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export const ASSETS = Object.freeze({BTC:8, ETH:18, USDT:6});
export function atomicAmount(text, asset) {
  if (!(asset in ASSETS) || typeof text !== 'string' || !/^(0|[1-9]\d*)(\.\d+)?$/.test(text)) throw Error('Invalid asset or amount');
  const [whole,fraction=''] = text.split('.'), precision = ASSETS[asset];
  if(fraction.length > precision) throw Error('Amount has too many decimal places');
  const n = BigInt(whole)*10n**BigInt(precision) + BigInt(fraction.padEnd(precision,'0') || '0');
  if(n<=0n || n>9_000_000_000_000_000_000n) throw Error('Amount is outside supported limits');
  return n;
}
export const json = value => JSON.stringify(value,(_,v)=>typeof v==='bigint'?v.toString():v);
export class Store {
  constructor(path = ':memory:') {
    if(path!==':memory:') mkdirSync(dirname(path),{recursive:true,mode:0o700});
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, owner TEXT NOT NULL, asset TEXT NOT NULL CHECK(asset IN ('BTC','ETH','USDT')), bucket TEXT NOT NULL, balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0), UNIQUE(owner,asset,bucket));
      CREATE TABLE IF NOT EXISTS transfers(id TEXT PRIMARY KEY, debit TEXT NOT NULL REFERENCES accounts(id), credit TEXT NOT NULL REFERENCES accounts(id), amount INTEGER NOT NULL CHECK(amount>0), reason TEXT NOT NULL, reference TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TRIGGER IF NOT EXISTS transfer_check BEFORE INSERT ON transfers BEGIN
        SELECT CASE WHEN NEW.debit=NEW.credit THEN RAISE(ABORT,'Same account transfer') END;
        SELECT CASE WHEN (SELECT asset FROM accounts WHERE id=NEW.debit)!=(SELECT asset FROM accounts WHERE id=NEW.credit) THEN RAISE(ABORT,'Asset mismatch') END;
        SELECT CASE WHEN (SELECT balance FROM accounts WHERE id=NEW.debit)<NEW.amount THEN RAISE(ABORT,'Insufficient funds') END;
        SELECT CASE WHEN (SELECT balance FROM accounts WHERE id=NEW.credit)>9000000000000000000-NEW.amount THEN RAISE(ABORT,'Balance overflow') END;
      END;
      CREATE TRIGGER IF NOT EXISTS transfer_apply AFTER INSERT ON transfers BEGIN UPDATE accounts SET balance=balance-NEW.amount WHERE id=NEW.debit; UPDATE accounts SET balance=balance+NEW.amount WHERE id=NEW.credit; END;
      CREATE TRIGGER IF NOT EXISTS transfer_no_update BEFORE UPDATE ON transfers BEGIN SELECT RAISE(ABORT,'Immutable ledger'); END;
      CREATE TRIGGER IF NOT EXISTS transfer_no_delete BEFORE DELETE ON transfers BEGIN SELECT RAISE(ABORT,'Immutable ledger'); END;
      CREATE TABLE IF NOT EXISTS players(id TEXT PRIMARY KEY, kyc TEXT NOT NULL DEFAULT 'pending', age_verified INTEGER NOT NULL DEFAULT 0, jurisdiction TEXT, aml TEXT NOT NULL DEFAULT 'pending', excluded_until INTEGER NOT NULL DEFAULT 0, daily_loss_limit INTEGER NOT NULL DEFAULT 0, daily_wager_limit INTEGER NOT NULL DEFAULT 0, maximum_stake INTEGER NOT NULL DEFAULT 0, session_expires INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS limits(player TEXT NOT NULL, asset TEXT NOT NULL, daily_loss_limit INTEGER NOT NULL DEFAULT 0 CHECK(daily_loss_limit>=0), daily_wager_limit INTEGER NOT NULL DEFAULT 0 CHECK(daily_wager_limit>=0), maximum_stake INTEGER NOT NULL DEFAULT 0 CHECK(maximum_stake>=0), PRIMARY KEY(player,asset));
      CREATE TABLE IF NOT EXISTS activity(player TEXT NOT NULL, asset TEXT NOT NULL, day TEXT NOT NULL, wager INTEGER NOT NULL DEFAULT 0, loss INTEGER NOT NULL DEFAULT 0, at_risk INTEGER NOT NULL DEFAULT 0 CHECK(at_risk>=0), PRIMARY KEY(player,asset,day));
      CREATE TABLE IF NOT EXISTS round_wagers(round_id TEXT NOT NULL, player TEXT NOT NULL, asset TEXT NOT NULL, day TEXT NOT NULL, stake INTEGER NOT NULL CHECK(stake>0), PRIMARY KEY(round_id,day));
      CREATE TABLE IF NOT EXISTS rounds(id TEXT PRIMARY KEY, player TEXT NOT NULL, asset TEXT, game TEXT, stake INTEGER, options TEXT, sealed_seed TEXT NOT NULL, commitment TEXT NOT NULL, client_seed TEXT NOT NULL, state TEXT, step INTEGER NOT NULL DEFAULT 0, result TEXT, status TEXT NOT NULL DEFAULT 'prepared', created INTEGER NOT NULL, expires INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_round ON rounds(player) WHERE status='active';
      CREATE TABLE IF NOT EXISTS requests(player TEXT NOT NULL, key TEXT NOT NULL, hash TEXT NOT NULL, response TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(player,key));
      CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, event TEXT NOT NULL, actor TEXT NOT NULL, reference TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'Immutable audit'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'Immutable audit'); END;
      CREATE TABLE IF NOT EXISTS withdrawals(id TEXT PRIMARY KEY, player TEXT NOT NULL, asset TEXT NOT NULL, amount INTEGER NOT NULL, destination TEXT NOT NULL, status TEXT NOT NULL, provider_reference TEXT, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS deposits(id TEXT PRIMARY KEY, player TEXT NOT NULL, asset TEXT NOT NULL, amount INTEGER NOT NULL, txid TEXT NOT NULL, chain TEXT NOT NULL, credited INTEGER NOT NULL DEFAULT 0, UNIQUE(chain,txid,player,asset));
      CREATE TABLE IF NOT EXISTS addresses(id TEXT PRIMARY KEY, player TEXT NOT NULL, asset TEXT NOT NULL, address TEXT NOT NULL, chain TEXT NOT NULL, UNIQUE(chain,address,asset));
      CREATE TABLE IF NOT EXISTS fundings(id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), amount INTEGER NOT NULL CHECK(amount>0), chain TEXT NOT NULL, txid TEXT NOT NULL, output TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(chain,txid,output));
      CREATE TRIGGER IF NOT EXISTS funding_check BEFORE INSERT ON fundings BEGIN SELECT CASE WHEN (SELECT balance FROM accounts WHERE id=NEW.account)>9000000000000000000-NEW.amount THEN RAISE(ABORT,'Balance overflow') END; END;
      CREATE TRIGGER IF NOT EXISTS funding_apply AFTER INSERT ON fundings BEGIN UPDATE accounts SET balance=balance+NEW.amount WHERE id=NEW.account; END;
      CREATE TRIGGER IF NOT EXISTS funding_no_update BEFORE UPDATE ON fundings BEGIN SELECT RAISE(ABORT,'Immutable funding'); END;
      CREATE TRIGGER IF NOT EXISTS funding_no_delete BEFORE DELETE ON fundings BEGIN SELECT RAISE(ABORT,'Immutable funding'); END;
      CREATE TABLE IF NOT EXISTS outflows(id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), amount INTEGER NOT NULL CHECK(amount>0), provider_reference TEXT NOT NULL UNIQUE, txid TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TRIGGER IF NOT EXISTS outflow_apply AFTER INSERT ON outflows BEGIN UPDATE accounts SET balance=balance-NEW.amount WHERE id=NEW.account; END;
      CREATE TRIGGER IF NOT EXISTS outflow_no_update BEFORE UPDATE ON outflows BEGIN SELECT RAISE(ABORT,'Immutable outflow'); END;
      CREATE TRIGGER IF NOT EXISTS outflow_no_delete BEFORE DELETE ON outflows BEGIN SELECT RAISE(ABORT,'Immutable outflow'); END;
    `);
  }
  query(sql,...args){const q=this.db.prepare(sql);q.setReadBigInts(true);return q.all(...args);}
  one(sql,...args){return this.query(sql,...args)[0];}
  run(sql,...args){return this.db.prepare(sql).run(...args);}
  transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const result=fn();if(result?.then)throw Error('Async work inside transaction');this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
  account(owner,asset,bucket='available') {
    if(!(asset in ASSETS))throw Error('Unsupported asset');
    this.run('INSERT OR IGNORE INTO accounts(id,owner,asset,bucket) VALUES(?,?,?,?)',randomUUID(),owner,asset,bucket);
    return this.one('SELECT * FROM accounts WHERE owner=? AND asset=? AND bucket=?',owner,asset,bucket);
  }
  transfer(debit,credit,amount,reason,reference){
    if(amount===0n)return;
    if(typeof amount!=='bigint'||amount<0n)throw Error('Invalid transfer amount');
    this.run('INSERT INTO transfers VALUES(?,?,?,?,?,?,?)',randomUUID(),debit,credit,amount,reason,reference,Date.now());
  }
  audit(event,actor,reference){this.run('INSERT INTO audit(event,actor,reference,created) VALUES(?,?,?,?)',event,actor,reference,Date.now());}
  close(){this.db.close();}
}
