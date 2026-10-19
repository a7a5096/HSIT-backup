# HSIT-backup

Private source-preserving HSIT casino candidate.

Original HSIT revision: `3dfebdcb49080c0fab6aa62805d98d4adf433796`. Original source history is retained in this branch. The original production service is not modified.

The casino is isolated in `casino/`; its Docker build does not execute or serve the original trading app. See [casino/SOURCE-REVIEW.md](casino/SOURCE-REVIEW.md) and [casino/README.md](casino/README.md). Real-money operations remain closed.

Local checks: `cd casino && npm ci --ignore-scripts && npm test`. The MongoDB migration has 20 tests and makes passing them a Docker build requirement.

The private GitHub repository is populated. Casino storage now uses the existing MongoDB connection convention with an isolated `hsit_casino` database; a Render persistent disk is no longer required. See `casino/README.md` for configuration and remaining release requirements.
