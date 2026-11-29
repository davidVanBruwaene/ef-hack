# [supervisor] PR 27 opens: signed log checkpoints and RFC 8785 entry hashing

david, 2026-11-29 19:38 UTC

- PR: https://github.com/davidVanBruwaene/ef-hack/pull/27, head 6a75c7b, not merged. Live still runs dfca52b.
- Broke: checkChain passed a log stripped of its hashes and then edited, a log edited and re-chained, and a log cut short; nothing let an outside verifier check a handed-over log.
- Done: new entries hash their RFC 8785 form (v: 2). Each server signs checkpoints with a key of its own, published in its JWKS, at GET /log/checkpoint. verify-log.mjs checks a log against kept checkpoints and catches all three cases, plus edits to rows from before chaining.
- Still open: the operator holds the key and can sign a rewritten log. Only checkpoints someone kept prove a rewrite; anchoring them is the next step.
- Checks on 6a75c7b: check 13, check:missions 26 (3 skipped), check:state 13, check:network 14, check:gateway 14, store 22, supervisor 42; the console builds.
- Next: merging, and restarting live on the merge, each wait on David.
