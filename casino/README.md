# HSIT-backup

This is a separate casino development build, not a certified or production-ready gambling service. No real-money operation has been enabled. The original HSIT services and accounts have not been modified.

## What is implemented

- Nine server-side game engines: fixed-ticket bingo, 12-row Plinko, dice, European roulette, six-deck blackjack, three-wheel slot, five-reel slot, a 32-segment wheel, and an instant fixed-prize lottery.
- Responsive casino lobby, game rules and controls, wallet and account screens.
- Integer amounts in BTC satoshis, ETH wei and USDT atomic units. UBT is not accepted as a blockchain asset because its redemption and backing were not verified.
- MongoDB replica-set storage, multi-document transactions with majority writes, application-enforced append-only ledger history, stake and house-liability escrow, encrypted unrevealed server seeds, commit/reveal verification, per-currency limits, risk reservations and self-exclusion.
- Persisted idempotent bet and withdrawal requests, versioned blackjack actions, signed callback validation, duplicate deposit prevention, and reserved withdrawals that are not refunded after an ambiguous provider timeout.
- A generic wallet-provider integration contract. No actual provider has been selected or connected. No blockchain payout was tested.
- Read-only HSIT account authentication using the source-confirmed MongoDB `users` collection and bcrypt password hashes. Sessions use separate opaque server-side tokens, stored as SHA-256 digests and transported only in Secure, HttpOnly, SameSite cookies. The original `/api/auth` endpoint is not called because its GET and login handlers process bot payouts and mutate the original database. The new integration requires a new MongoDB credential with read-only access to users; it remains closed until configured and accepted.

## Recovery

`recovered-hsit/` contains 41 public frontend files recovered from the live site on 2026-10-14. `recovery-manifest.json` records the origin, sizes, SHA-256 hashes and failed links. This is not the original repository, Git history, a database backup, complete media archive, or recovered backend source. The public deposit UI provides ETH and USDT ERC20 choices; the public withdrawal UI provides BTC, ETH and USDT choices. Those choices do not establish custody, successful settlement, reserve backing or compliance.

## Run

Use Node 24 or later. The identity integration uses pinned `mongodb` and `bcryptjs` versions matched to the original repository. Install locked dependencies first.

```sh
npm ci --ignore-scripts
npm test
PUBLIC_ORIGIN=http://localhost:10000 CASINO_MONGODB_URI="<Atlas URI>" npm start
```

The server binds to `0.0.0.0:$PORT` and serves both the frontend and API. It starts with real-money operations closed. For Render, the supplied Dockerfile runs MongoDB integration tests before starting. All persistent state is held in Atlas; no Render disk is required. Set `CASINO_MONGODB_URI` (or the existing `MONGODB_URI` / `MONGO_URI` convention). The connection may point to the existing HSIT cluster, but this app explicitly selects `hsit_casino`. A replica set or sharded cluster with transaction support is mandatory. Startup verifies connectivity, creates collections/indexes and commits a test transaction before listening. The existing Render service is untouched.

The private Sites publication contains the frontend only. It does not run the Node backend, expose original account operations or make live wallets available. Its status JSON explicitly reports `ready:false`.

## Tests and their limits

The test suite checks exact money parsing, transactional rollback, immutable history, idempotent bets, round ownership, self-exclusion, liability reserves, reproducible outcomes, complete slot outcome enumeration, Plinko and wheel expected returns, blackjack natural/push/double rules, hidden persisted shoes, signed callbacks, duplicate deposits and unbroadcast withdrawal refunds.

Tests start an actual temporary MongoDB replica set using mongodb-memory-server, including client restart, concurrent idempotent bets, double-spend prevention and duplicate funding rollback. These are tests with artificial fixtures, not certification, a security audit, real payment tests, a production load test or a regulatory assessment. Blackjack RTP is strategy-dependent and has not been calculated or certified. Bingo is a five-number fixed-ticket variation and the lottery is instant fixed-prize, not a scheduled pooled draw. These variations need operator approval and lab review before commercial use.

## Requirements still unresolved

1. The original source and full Git history were retrieved on 2026-10-19. Complete a reviewed account-migration and opening-balance reconciliation; no balances, address pools or private keys are automatically imported. Rotate the credentials exposed in the conversation at the original providers. No exposed credentials have been added here.
2. Select and implement a real wallet/custody provider or blockchain node infrastructure. Confirm supported networks and token contracts, address checksum handling, confirmation/finality policy, chain reorganization behavior, sanctions screening, fee funding, treasury and player-fund segregation, reconciliation and disaster recovery. This build's generic provider trusts authenticated provider finality assertions; it is not an independent chain verifier.
3. Implement the compliance provider's actual verified integration, player onboarding, live geolocation, age/identity screening, source-of-funds controls, jurisdiction rules, limit-setting policy and account restrictions. The current compliance URL fields are launch requirements, not a working integration.
4. Obtain and verify operator authorization, game scope and target-market permissions. Use the current official AGLC or CGA requirements and independent counsel/lab review. This build makes no licensing claim. The references in the environment are operator-supplied configuration, not regulator verification.
5. Obtain game/RNG mathematics certification and independent security testing. Add external tamper-evident audit export, certified release controls, a complaints/ADR workflow, backups, restore tests, alerting, an operator dashboard and tested incident procedures.
6. Complete expired-blackjack recovery, withdrawal dispatch/reconciliation scheduling, client reconciliation after ambiguous requests, session renewal, production database migrations, durable throttling, high availability and realistic concurrency/load testing. MongoDB transactions currently acquire a shared ledger write lock to serialize application mutations across instances. This is intentionally conservative and requires throughput/load testing before scale-out. Database administrators can alter records outside the application; restricted database roles and external tamper-evident audit export remain required.
7. Finish browser and mobile QA, end-to-end authentication, real deposit/wager/withdrawal tests in an approved environment, and production acceptance. Browser QA was unavailable in this execution environment.

Do not set `LAUNCH_APPROVED=true` merely to bypass missing requirements. Required environment flags prevent accidental default activation; arbitrary values in those fields do not make the system production-ready.

## Provider contract

Outbound HTTPS calls use a server-held bearer key and persistent `Idempotency-Key`:

- `POST /v1/deposit-addresses`: `{customerReference,asset}` -> `{id,address,asset,chain}`.
- `POST /v1/withdrawals`: `{customerReference,asset,atomicAmount,destination,reference}` -> `{id}`. The provider must implement idempotency, validate full address checksums/networks, screen destinations and support finality/reconciliation.

Inbound callbacks use `X-Provider-Timestamp` (Unix milliseconds) and `X-Provider-Signature` (HMAC-SHA256 of `timestamp + '.' + exactRawBody`). Freshness window is five minutes. Callbacks are subject to persistent economic-identity duplicate checks. Use dedicated production secrets and a documented retry protocol.

- `POST /api/provider/deposit`: `{addressId,address,asset,chain,amount,txid,output,finalized:true,screening:'approved'}`. `output` must be the unique BTC output or EVM log/native transfer index, never a user-selected string.
- `POST /api/provider/withdrawal`: `{reference,providerReference,status,finalized,txid}` or rejection with `neverBroadcast:true`. No automatic refund is permitted when broadcast status is uncertain.
- `POST /api/operations/dispatch`: operations bearer token and `{withdrawalId}`. Dispatch is currently explicit rather than unattended.

The provider contract is an implementation boundary, not a claim that an existing vendor implements these endpoints.
