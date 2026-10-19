# MongoDB persistence migration — 2026-10-19

All casino runtime storage now uses the MongoDB Node driver. SQLite is removed. Configure `CASINO_MONGODB_URI`, or use the original HSIT environment convention `MONGODB_URI` / `MONGO_URI`. The connection can use the existing Atlas cluster; the casino database defaults to `hsit_casino`. The store rejects database names outside `hsit_casino` and its underscore-prefixed variants, protecting the original `hsit_app` namespace from accidental configuration.

No original balance, address pool, private key or historical SQLite record is imported. The previous casino backend was never deployed and contains no live financial records to migrate. Original HSIT identity remains a separately configured read-only connection.

Money is represented as JavaScript BigInt and BSON signed 64-bit Long, with the existing 9e18 atomic-unit bound. Sessions, rounds, idempotency responses, account balances, transfers, funding events, withdrawals, limits, activity and audit events persist in MongoDB. Unique indexes protect economic funding references, request keys, account identities and active rounds.

Application mutations use MongoDB multi-document transactions with snapshot reads and majority writes. A shared ledger lock document serializes transactions across clients; transaction conflict retries use the driver's `withTransaction` implementation. Provider HTTP calls remain outside transactions. This design prioritizes consistency over throughput and is not a completed scaling benchmark.

The application disallows updates/deletes to ledger history and audit events. This does not constrain Atlas administrators or clients using broad database credentials. Production needs appropriately restricted roles, tamper-evident external audit export, backup/restore testing and monitoring.

Startup checks MongoDB topology, creates indexes and commits a transaction before listening. `/healthz` checks database connectivity. A standalone MongoDB server is unsupported; use Atlas, a replica set or a sharded cluster. No Render disk is required.

Validation: the test suite uses a real temporary MongoDB replica set with artificial data, and covers transactional rollback, precision, duplicate economic events, concurrent idempotent bets, concurrent overspending, and client-restart persistence in addition to existing game/session tests. The authoring container refused to start mongod (`Operation not permitted`); its external Atlas connection also failed (`ECONNREFUSED`). Passing the tests is therefore a mandatory Docker build step before this revision can run on Render. This document does not claim those tests passed locally.

The test fixture does not read production database environment variables. It creates its own temporary replica set. No test balances can be written to the real Atlas cluster by `npm test`.
