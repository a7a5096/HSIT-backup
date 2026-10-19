# Source-backed integration review — 2026-10-19

Source repository: `a7a5096/hsit-app`.
Reviewed source revision: `3dfebdcb49080c0fab6aa62805d98d4adf433796`.
The main branch has 1,403 commits. A complete Git bundle also preserves all fetched branch references. The source was retrieved without modifying the original repository, Render services or MongoDB data.

## Findings affecting the casino

| Component | Actual implementation | Integration decision |
| --- | --- | --- |
| `backend/routes/auth.js` | Both GET `/api/auth` and password login call `processUserPayouts`. Login logs the complete request body. | Removed the proposed HTTP bridge. New authentication reads only the `users` collection, verifies bcrypt hashes locally and creates independent opaque sessions. It never calls the original payout path. |
| `backend/models/User.js` | Balances use JavaScript `Number`; includes BTC, ETH, USDT and UBT. Passwords are bcrypt hashes. | Reuse only the verified identity format through a restricted reader. Do not copy floating-point balances into a money ledger without reconciliation. |
| `backend/services/addressAssignmentService.js` | Current assignment is ETH-based. ETH, USDT and UBT share the Ethereum address, and BTC assignment fields are removed. | The new wallet configuration must explicitly identify each network and custody arrangement. Do not represent BTC deposits as functioning merely because old UI choices exist. |
| `backend/utils/privateKeyObfuscation.js`, `backend/models/CryptoAddress.js` | Key storage reverses strings and transparently reverses them back. This is not cryptographic encryption. | Do not import the old key pool into the casino. The new build uses a separate custody integration boundary. |
| `BITCOIN_KEYPAIRS_GENERATION_SUMMARY.md`, `backend/scripts/generateBitcoinKeyPairs.js` | Bitcoin key generation is based on a documented, predictable range. The summary publishes sample key material. | Never reuse these generated keys for new deposits. No old funds have been moved. |
| `backend/services/depositTrackingService.js` | `verifyDeposit` explicitly simulates verification and returns success rather than querying a blockchain. It also references APIs absent from the current model/export shape. | Do not use this verifier to credit money. The casino needs authenticated provider events backed by actual chain finality and reconciliation. |
| `backend/routes/transactions.js` | Withdrawal submission creates a pending request and notifies an administrator; it does not broadcast a blockchain payment. Balance deduction is deferred. Some required Transaction fields are omitted. | Use the new reserved-withdrawal ledger and a verified signing/custody service; do not describe old requests as automatic payouts. |
| `backend/routes/ubt.js` | Exchange POST has a placeholder body. Withdrawal requests are manual and use a transaction type not accepted by the active schema. | Do not count UBT as a verified crypto settlement mechanism. |
| `backend/routes/exchangeRates.js`, `backend/models/ExchangeRate.js` | Routes query/write fields inconsistent with the active model; fallback BTC/ETH rates are placeholders. The admin denial is commented out. | The new casino does not use legacy conversion rates or expose this update route. |
| `backend/routes/wheel.js` | Game draws use `Math.random`, and the wheel targets approximately 59.6% expected return. | Retain only as historical source. New server-side games use cryptographic seed material and their own published mathematics, pending certification. |

## Work completed after access became available

- Downloaded the complete source and cloned Git history and remote branches.
- Produced and verified a self-contained original Git bundle.
- Created a private `a7a5096/HSIT-backup` repository. Both Git push and an API file create were rejected because the supplied token lacks the required contents-write access to that repository. Its contents have therefore not been populated.
- Replaced the assumed HTTP identity bridge with a read-only MongoDB adapter and separate cookie sessions. Added tests for bcrypt compatibility, restricted projection, token hashing, expiry, logout, duplicate cookies and rejection of legacy JWTs.
- Preserved the existing launch gates. No original API was called with user credentials, no original balance was mutated and no old wallet private key was imported.

## Remaining external requirements

The token needs **Contents: Read and write**, and its repository selection must include `a7a5096/HSIT-backup`, before source can be pushed there. The original source clone can be restored from `HSIT-original-full.bundle` using `git clone HSIT-original-full.bundle hsit-original`.

Repository access does not provide an independently reviewed custody service, a read-only identity credential, regulator authorization or game/RNG certification. Those requirements remain. The new build must not be represented as production-ready until they and the documented production acceptance gates have been completed.

The full original history is sensitive historical material and is kept separate from the new deployable frontend. This document intentionally omits original key values, credentials and personal data.
