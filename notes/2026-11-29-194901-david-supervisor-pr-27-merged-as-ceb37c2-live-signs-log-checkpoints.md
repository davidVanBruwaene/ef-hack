# [supervisor] PR 27 merged as ceb37c2; live signs log checkpoints

david, 2026-11-29 19:49 UTC

- Merged: PR 27 is on main as ceb37c2, with the same code as its tested head (6a75c7b).
- Live: restarted on ceb37c2; tunnel check reports all 4 hostnames reach the right servers. Data, keys and store were backed up first.
- New keys: alice-log-1 and ps-log-1 appear in each server's JWKS next to the token keys; the key files are backed up.
- Checked on live: GET /log/checkpoint on both servers returns a signed checkpoint, and verify-log.mjs passes copies of both live logs against them (disclosures 7 entries; person-server log 36 rows, none hashed yet). The first checkpoints are kept, so later rewrites of these entries are provable from here on.
- Still open: anchoring the checkpoints with the counterparty or externally.
