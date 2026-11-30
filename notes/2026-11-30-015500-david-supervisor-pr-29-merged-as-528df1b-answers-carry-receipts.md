# [supervisor] PR 29 merged as 528df1b; answers carry receipts

david, 2026-11-30 01:55 UTC

- Merged: PR 29 is on main as 528df1b, with the same tree as its tested head (cde82c2).
- Live: restarted on 528df1b. The tunnel check reports that all 4 hostnames reach the right servers. Data, keys and store were backed up first.
- Checked on live: verify-log.mjs passes copies of both live logs against every checkpoint kept so far, four per server, including the pair taken just before the restart. Disclosures: 7 entries. Person-server log: 36 rows, none hashed yet.
- From here on, each search_context answer, and each update_context answer for a write that was saved or refused, carries a receipt: the entry's index and a signed checkpoint covering it. No live answer has carried one yet: nothing has been logged since the restart.
- Still open: consistency proofs (step 3), so a member can check a receipt without the full log; cross-logging once the servers are separate deployments.
