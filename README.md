# HSIT-backup

Private source-preserving HSIT casino candidate.

Original HSIT revision: `3dfebdcb49080c0fab6aa62805d98d4adf433796`. Original source history is retained in this branch. The original production service is not modified.

The casino is isolated in `casino/`; its Docker build does not execute or serve the original trading app. See [casino/SOURCE-REVIEW.md](casino/SOURCE-REVIEW.md) and [casino/README.md](casino/README.md). Real-money operations remain closed.

Local checks: `cd casino && npm ci --ignore-scripts && npm test`. Sixteen tests passed in the authoring checkout.

GitHub writes and deployment are currently blocked by the supplied token's missing Contents-write access to the new repository. This candidate is prepared locally for publication once access is corrected.
