# [supervisor] PR 26 opens: every Signature-Error on a request with a body names content-digest

david, 2026-11-29 03:46 UTC

- PR: https://github.com/davidVanBruwaene/ef-hack/pull/26, head 169a259, not merged. Live still runs 8dde64c.
- Broke: when a signature did not cover signature-key, the 401's Signature-Error listed only @method @authority @path signature-key, even on a request with a body. A client that signed those parts was refused again for content-digest, and at the person server once more for content-type.
- Fixed: verify.mjs completes required_input on any invalid_input answer to a request with a body.
- Test: mission-check short_input signs a body over @method alone, then signs exactly what the header named, and expects that second request to be accepted. It fails on 5701795 and passes on the branch.
- Checks on 169a259: check 13, check:missions 26 passed (3 skipped), check:state 10, check:network 13, check:gateway 14, store 22, supervisor 42; the console builds.
- Next: merging, and restarting live on the merge, each wait on David.
