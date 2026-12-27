import { requireAllowedLocation } from './jurisdiction.mjs';
import { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { VERSION, newSeed, seedHash, rng, validate, maxReturn, resolveInstant, startBlackjack, actBlackjack, blackjackPayout, publicBlackjack } from './games.mjs';
import { atomicAmount, json, ASSETS } from './store.mjs';
const assert = (condition, message) => {
  if (!condition) throw Error(message);
};
const hash = data => createHash('sha256').update(data).digest('hex');
export function releaseReadiness(env) {
  const required = [
    'LICENSE_ID','LICENSE_JURISDICTION','GAME_CERTIFICATION_REFERENCE','SECURITY_AUDIT_REFERENCE',
    'SEED_ENCRYPTION_KEY','WALLET_KEY_ENCRYPTION_KEY','OPERATIONS_TOKEN','PUBLIC_ORIGIN',
    'ALLOWED_PLAYER_COUNTRIES','MANUAL_VERIFICATION_POLICY_REFERENCE','WALLET_RECONCILIATION_REFERENCE'
  ];
  const missing = required.filter(k => !env[k]);
  if (env.LAUNCH_APPROVED !== 'true') missing.push('LAUNCH_APPROVED');
  if (env.SETTLEMENT_MODE !== 'blockchair-manual') missing.push('SETTLEMENT_MODE_BLOCKCHAIR_MANUAL');
  if (env.SEED_ENCRYPTION_KEY && !/^[a-f0-9]{64}$/i.test(env.SEED_ENCRYPTION_KEY)) missing.push('VALID_SEED_ENCRYPTION_KEY');
  if (env.WALLET_KEY_ENCRYPTION_KEY && !/^[a-f0-9]{64}$/i.test(env.WALLET_KEY_ENCRYPTION_KEY)) missing.push('VALID_WALLET_KEY_ENCRYPTION_KEY');
  if (env.OPERATIONS_TOKEN && env.OPERATIONS_TOKEN.length < 32) missing.push('STRONG_OPERATIONS_TOKEN');
  if (env.PUBLIC_ORIGIN) {
    try { assert(new URL(env.PUBLIC_ORIGIN).protocol === 'https:','HTTPS'); } catch { missing.push('VALID_PUBLIC_ORIGIN'); }
  }
  if (env.LICENSE_JURISDICTION && !['CGA','AGLC'].includes(env.LICENSE_JURISDICTION)) missing.push('SUPPORTED_LICENSE_JURISDICTION');
  // These are fail-closed configuration gates. They do not independently verify a licence, audit or certification.
  return {ready: missing.length === 0, missing};
}
export class Engine {
  constructor(store, env) {
    this.store = store;
    this.env = env;
  }
  ready() {
    const state = releaseReadiness(this.env);
    assert(state.ready, 'Real-money operations unavailable: release requirements incomplete');
  }
  seal(value, id) {
    assert(/^[a-f0-9]{64}$/i.test(this.env.SEED_ENCRYPTION_KEY || ''), 'Seed encryption is not configured');
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', Buffer.from(this.env.SEED_ENCRYPTION_KEY, 'hex'), iv);
    cipher.setAAD(Buffer.from(id));
    const encrypted = Buffer.concat([cipher.update(json(value)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }
  unseal(value, id) {
    const buf = Buffer.from(value, 'base64'),
      cipher = createDecipheriv('aes-256-gcm', Buffer.from(this.env.SEED_ENCRYPTION_KEY, 'hex'), buf.subarray(0, 12));
    cipher.setAAD(Buffer.from(id));
    cipher.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]).toString());
  }
  async idempotent(player, key, payload, fn) {
    assert(typeof key === 'string' && /^[a-zA-Z0-9_-]{16,100}$/.test(key), 'A valid idempotency key is required');
    const fingerprint = hash(json(payload));
    return await this.store.transaction(async () => {
      const old = await this.store.one("requests", {
        "player": player,
        "key": key
      }, {});
      if (old) {
        assert(old.hash === fingerprint, 'Idempotency key reused with different request');
        return JSON.parse(old.response);
      }
      const response = await fn();
      await this.store.insert("requests", {
        "player": player,
        "key": key,
        "hash": fingerprint,
        "response": json(response),
        "created": Date.now()
      }, false);
      return response;
    });
  }
  async eligible(player, asset, stake) {
    assert(asset === 'UBT', 'Convert your crypto balance to UBT before wagering');
    const p = await this.store.one("players", {
      "id": player
    }, {});
    assert(p, 'Player verification required');
    assert(p.kyc === 'approved' && p.age_verified === 1n && p.aml === 'approved', 'KYC, age and AML approval required');
    assert((p.skill_verified_at || 0n) > 0n, 'Skill-testing question must be completed before play');
    requireAllowedLocation(p,this.env);
    assert(p.excluded_until < BigInt(Date.now()), 'Player is self-excluded');
    assert(p.session_expires > BigInt(Date.now()), 'Session time limit reached');
    const limits = await this.store.one("limits", {
      "player": player,
      "asset": asset
    }, {});
    assert(limits, 'Currency spending limits must be configured');
    assert(stake > 0n && stake <= limits.maximum_stake, 'Stake exceeds the player limit');
    const a = await this.store.one("activity", {
      "player": player,
      "asset": asset,
      "day": new Date().toISOString().slice(0, 10)
    }, {});
    assert((a?.wager || 0n) + stake <= limits.daily_wager_limit, 'Daily wager limit reached');
    const openRisk = (await this.store.sum("activity", "at_risk", {
      "player": player,
      "asset": asset
    }, "risk")).risk;
    assert((a?.loss || 0n) + openRisk + stake <= limits.daily_loss_limit, 'Daily loss limit reached');
    return {
      ...p,
      ...limits
    };
  }
  async wagerActivity(player, asset, stake, roundId) {
    const day = new Date().toISOString().slice(0, 10);
    await this.store.increment("activity", {
      "player": player,
      "asset": asset,
      "day": day
    }, {
      "wager": stake,
      "at_risk": stake
    }, {
      "player": player,
      "asset": asset,
      "day": day,
      "wager": stake,
      "at_risk": stake
    });
    await this.store.increment("round_wagers", {
      "round_id": roundId,
      "day": day
    }, {
      "stake": stake
    }, {
      "round_id": roundId,
      "player": player,
      "asset": asset,
      "day": day,
      "stake": stake
    });
  }
  async prepare(player, clientSeed, key) {
    this.ready();
    assert(typeof clientSeed === 'string' && clientSeed.length >= 8 && clientSeed.length <= 128, 'Client seed must have 8–128 characters');
    return await this.idempotent(player, key, {
      action: 'prepare',
      clientSeed
    }, async () => {
      assert(!(await this.store.one("rounds", {
        "player": player,
        "status": "active"
      }, {
        "projection": {
          "id": 1
        }
      })), 'Finish active round first');
      const id = randomUUID(),
        seed = newSeed(),
        commitment = seedHash(seed),
        created = Date.now();
      await this.store.insert("rounds", {
        "id": id,
        "player": player,
        "sealed_seed": this.seal({
          seed
        }, id),
        "commitment": commitment,
        "client_seed": clientSeed,
        "created": created,
        "expires": created + 300000
      }, false);
      await this.store.audit('round-prepared', player, id);
      return {
        id,
        commitment,
        clientSeed,
        version: VERSION,
        expires: created + 300000
      };
    });
  }
  async settle(round, win, result, seed, totalStake) {
    const s = this.store,
      escrow = await s.account(round.id, round.asset, 'escrow'),
      player = await s.account(round.player, round.asset),
      house = await s.account('house', round.asset);
    assert(win <= escrow.balance, 'House liability reserve exhausted');
    await s.transfer(escrow.id, player.id, win, 'game-payout', round.id);
    await s.transfer(escrow.id, house.id, escrow.balance - win, 'game-settlement', round.id);
    const loss = totalStake > win ? totalStake - win : 0n;
    const wagers = await s.find("round_wagers", {
      "round_id": round.id
    }, {
      "sort": {
        "day": 1
      }
    });
    let assigned = 0n;
    for (let i = 0; i < wagers.length; i++) {
      const entry = wagers[i],
        share = i === wagers.length - 1 ? loss - assigned : loss * entry.stake / totalStake;
      assigned += share;
      await s.update("activity", {
        "player": round.player,
        "asset": round.asset,
        "day": entry.day
      }, {
        "$inc": {
          "loss": share,
          "at_risk": -entry.stake
        }
      });
    }
    const response = {
      id: round.id,
      status: 'settled',
      game: round.game,
      asset: round.asset,
      stake: totalStake,
      payout: win,
      result,
      proof: {
        version: VERSION,
        serverSeed: seed,
        commitment: round.commitment,
        clientSeed: round.client_seed,
        roundId: round.id
      },
      balance: (await s.one("accounts", {
        "id": player.id
      }, {
        "projection": {
          "balance": 1
        }
      })).balance
    };
    await s.update("rounds", {
      "id": round.id
    }, {
      "$set": {
        "status": "settled",
        "result": json(response),
        "state": null
      },
      "$inc": {
        "step": 1n
      }
    });
    await s.audit('round-settled', round.player, round.id);
    return response;
  }
  async bet(player, key, input) {
    assert(typeof input.roundId==='string'&&/^[a-f0-9-]{36}$/.test(input.roundId),'Invalid round identifier');
    this.ready();
    validate(input.game, input.options);
    const stake = atomicAmount(input.amount, input.asset);
    return await this.idempotent(player, key, {
      action: 'bet',
      ...input
    }, async () => {
      const s = this.store,
        round = await s.one("rounds", {
          "id": input.roundId,
          "player": player
        }, {});
      assert(round && round.status === 'prepared' && round.expires > BigInt(Date.now()), 'Round is unavailable or expired');
      assert(!(await s.one("rounds", {
        "player": player,
        "status": "active"
      }, {
        "projection": {
          "id": 1
        }
      })), 'Finish active round first');
      await this.eligible(player, input.asset, stake);
      const seed = this.unseal(round.sealed_seed, round.id).seed;
      assert(seedHash(seed) === round.commitment, 'Seed commitment mismatch');
      const random = rng(seed, round.client_seed, round.id),
        maximum = maxReturn(input.game, stake, input.options);
      const user = await s.account(player, input.asset),
        house = await s.account('house', input.asset),
        escrow = await s.account(round.id, input.asset, 'escrow');
      assert(user.balance >= stake, 'Insufficient UBT balance. Convert crypto to UBT before wagering');
      const reserve = maximum > stake ? maximum - stake : 0n;
      await s.transfer(user.id, escrow.id, stake, 'game-stake', round.id);
      await s.transfer(house.id, escrow.id, reserve, 'game-liability', round.id);
      Object.assign(round, {
        asset: input.asset,
        game: input.game,
        stake,
        options: json(input.options)
      });
      await s.update("rounds", {
        "id": round.id
      }, {
        "$set": {
          "asset": input.asset,
          "game": input.game,
          "stake": stake,
          "options": round.options
        }
      });
      await this.wagerActivity(player, input.asset, stake, round.id);
      if (input.game === 'blackjack') {
        const state = startBlackjack(random);
        if (state.status === 'settled') return await this.settle(round, blackjackPayout(state, stake), publicBlackjack(state), seed, stake);
        await s.update("rounds", {
          "id": round.id
        }, {
          "$set": {
            "status": "active",
            "state": this.seal(state, round.id),
            "step": 1n,
            "expires": Date.now() + 900000
          }
        });
        await s.audit('blackjack-started', player, round.id);
        return {
          id: round.id,
          status: 'active',
          game: 'blackjack',
          asset: input.asset,
          stake,
          step: 1,
          result: publicBlackjack(state),
          commitment: round.commitment
        };
      }
      const resolved = resolveInstant(input.game, stake, input.options, random);
      return await this.settle(round, resolved.payout, resolved.result, seed, stake);
    });
  }
  async blackjack(player, key, input) {
    assert(typeof input.roundId==='string'&&/^[a-f0-9-]{36}$/.test(input.roundId),'Invalid round identifier');
    // Completing a funded round remains possible during a platform launch pause.
    return await this.idempotent(player, key, {
      action: 'blackjack',
      ...input
    }, async () => {
      const s = this.store,
        round = await s.one("rounds", {
          "id": input.roundId,
          "player": player
        }, {});
      assert(round && round.status === 'active' && round.game === 'blackjack', 'No active blackjack round');
      assert(Number(round.step) === input.step, 'Blackjack state changed; refresh before retrying');
      const previous = this.unseal(round.state, round.id);
      if (input.action === 'double') {
        this.ready();
        const limits = await this.eligible(player, round.asset, round.stake);
        assert(round.stake * 2n <= limits.maximum_stake, 'Double exceeds the maximum round stake');
        assert(previous.player.length === 2 && !previous.doubled, 'Double is unavailable');
        await s.transfer((await s.account(player, round.asset)).id, (await s.account(round.id, round.asset, 'escrow')).id, round.stake, 'blackjack-double', round.id);
        await this.wagerActivity(player, round.asset, round.stake, round.id);
      }
      const state = actBlackjack(previous, input.action);
      if (state.status === 'settled') return await this.settle(round, blackjackPayout(state, round.stake), publicBlackjack(state), this.unseal(round.sealed_seed, round.id).seed, round.stake * (state.doubled ? 2n : 1n));
      await s.update("rounds", {
        "id": round.id
      }, {
        "$set": {
          "state": this.seal(state, round.id)
        },
        "$inc": {
          "step": 1n
        }
      });
      return {
        id: round.id,
        status: 'active',
        step: Number(round.step) + 1,
        result: publicBlackjack(state)
      };
    });
  }
  async exclude(player, key, days) {
    assert(Number.isInteger(days) && days >= 1 && days <= 36500, 'Invalid exclusion period');
    return await this.idempotent(player, key, {
      action: 'exclude',
      days
    }, async () => {
      await this.store.insert("players", {
        "id": player
      }, true);
      await this.store.update("players", {
        "id": player
      }, {
        "$max": {
          "excluded_until": Date.now() + days * 86400000
        }
      });
      await this.store.audit('self-excluded', player, String(days));
      return {
        excluded: true
      };
    });
  }
  async balances(player) {
    return this.store.transaction(async () => {
      const result=[];
      for(const asset of Object.keys(ASSETS))result.push({asset,atomic:(await this.store.account(player,asset)).balance,decimals:ASSETS[asset]});
      return result;
    });
  }
}
