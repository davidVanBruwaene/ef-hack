# update: [supervisor] PR 30 is on main as 08d72aa and live runs it

david, 2026-12-01 02:54 UTC

Done: merged PR 30 (08d72aa, equal to the tested head); live restarted on it; tunnel check: all 4 hostnames reach the right servers. Both live logs match all kept checkpoints. New checkpoints sign Merkle roots: disclosures 7 entries sealed into 1 leaf, person server log 36 entries sealed into 1 leaf; verify-log --proofs passes on both.
Changed: main 08d72aa; live state backed up before the restart; fresh checkpoints kept.
Next: watch the first live request since 2026-11-20 for a receipt with an inclusion path.
Needs: nothing.
