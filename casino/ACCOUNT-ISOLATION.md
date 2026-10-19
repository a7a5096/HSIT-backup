# Fresh casino accounts; legacy HSIT retained as historical archive

The casino uses its own `hsit_casino.casino_users` collection. Registration starts with zero balances, no deposit addresses, no keys and unverified KYC/AML. Login never queries `hsit_app.users` or the legacy address/key collections. Existing `hsit_app` data and source history are not deleted or migrated.

**Archival state:** legacy data remains in the original MongoDB database and preserved Git history, but no independent verified backup of the live MongoDB users/wallet collection has been made by this repository. An operator must export and verify encrypted backup(s) using a restricted administrative connection before calling the historical records archived. Backups containing private keys must never be committed, logged, shared with this frontend or stored in the casino database.

New deposit addresses must be freshly generated and must not reuse any historical HSIT key or address. The wallet provider integration is not configured and live deposits/withdrawals are not enabled. Manual withdrawals should reserve balances transactionally, require an admin decision, use external signing, record signed transaction identifiers, wait for verified finality and reconcile before settlement. No original key should ever be imported into the new casino.

Release controls, licensing, independent game/RNG and security assessment, live age/location/AML verification, chain monitoring, automatic finality-based crediting, and tested manual payout reconciliation remain required for real-money activation.
