# Self-custody settlement

HSIT-backup uses fresh casino-only deposit wallets. It never reuses legacy HSIT addresses or keys.

## Deposits
- BTC: fresh Bitcoin mainnet address per player. Blockchair address-dashboard transaction details are polled. Positive confirmed balance changes are credited once.
- ETH: fresh Ethereum address per player. Blockchair address and transaction dashboards are polled and direct native transfers to the address are credited after the configured confirmation threshold.
- USDT: uses the same fresh EVM address as ETH. Only Ethereum-mainnet transfers for the configured USDT contract and 6 decimals are credited.
- Every credit is represented in MongoDB atomic units and protected by a unique chain/transaction/output identity inside a MongoDB transaction.
- The scanner runs periodically and can also be triggered through the authenticated operations endpoint.

## Private keys
Fresh wallet secrets are generated inside the backend and AES-256-GCM encrypted using WALLET_KEY_ENCRYPTION_KEY. The key-encryption key is supplied only by the deployment secret store and is never committed. Key export is disabled by default. If ALLOW_KEY_EXPORT=true, an operator holding OPERATIONS_TOKEN can export one wallet secret over the operations API for import into a non-custodial wallet. Never log or retain exported secrets in browser history, notes or source code.

## Withdrawals
Withdrawal requests immediately reserve the requested balance in MongoDB. The application never signs or broadcasts a payout.
1. Operator lists queued withdrawals.
2. Operator sends the requested asset manually using a non-custodial wallet.
3. Operator records the resulting blockchain transaction hash.
4. The scanner verifies destination, amount and confirmations through Blockchair.
5. Only after verified finality is the reserved ledger balance settled as an outflow.
6. An unbroadcast queued withdrawal can be cancelled and atomically refunded. A submitted transaction is never automatically refunded because broadcast state is no longer safely reversible.

## Operations endpoints
All operations endpoints require a strong bearer OPERATIONS_TOKEN.
- GET /api/operations/withdrawals
- POST /api/operations/withdrawal/broadcast
- POST /api/operations/withdrawal/cancel
- POST /api/operations/scan
- POST /api/operations/wallet-key (only when ALLOW_KEY_EXPORT=true)
- POST /api/operations/player/verify
- POST /api/operations/invites

The manual player-verification endpoint records operator evidence, jurisdiction, age/KYC/AML approval and exact per-asset limits. It is a technical enforcement mechanism, not a substitute for whatever verification and authorization the applicable law or regulator requires.

## Confirmation defaults
BTC_CONFIRMATIONS=3 and ETH_CONFIRMATIONS=12. USDT uses the Ethereum threshold. These values are configuration, not guarantees against every chain reorganization.

## Launch gate
LAUNCH_APPROVED remains false by default. Real-money deposit address issuance and wagering remain fail-closed until all releaseReadiness requirements are configured.
