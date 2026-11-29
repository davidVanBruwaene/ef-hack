# [supervisor] PR 28 merged as 8dccc62; new log entries are salted

david, 2026-11-29 21:55 UTC

- Merged: PR 28 is on main as 8dccc62, with the same tree as its tested head (8e49c41).
- Live: restarted on 8dccc62. The tunnel check reports that all 4 hostnames reach the right servers. Data, keys and store were backed up first.
- Checked on live: verify-log.mjs passes copies of both live logs against every checkpoint kept so far, two per server, including the pair taken just before the restart. Disclosures: 7 entries. Person-server log: 36 rows, none hashed yet.
- From here on, every entry either log hashes carries a random salt, so the public checkpoint head confirms no guess about an entry. No live entry was exposed before this: none was written while the endpoint was public.
- Still open: receipts to agents, so a checkpoint copy is held outside the operator.
