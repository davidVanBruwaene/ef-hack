# update: [supervisor] PR 30 opens: Merkle proofs over both logs

david, 2026-12-01 02:46 UTC

Done: RFC 9162 Merkle tree over both logs; checkpoints sign its root; public GET /log/proof/consistency and /log/proof/inclusion; receipts carry inclusion paths; verify-log.mjs --proofs checks kept receipts and checkpoints without the log. Independent review fixes in; all suites pass.
Changed: PR 30 (branch merkle-proofs), new spike/aauth-mcp/merkle.mjs; checkpoint and receipt formats gain fields.
Next: waiting on David's yes to merge and deploy; after deploy, keep fresh checkpoints, since --proofs needs ones signed with a root.
Needs: David's review of PR 30.
