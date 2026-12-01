// Checks how alice-state.mjs ages out writes its member never answered, its disclosure chain, checkpoints, receipts and Merkle proofs, on a throwaway data dir. Usage: node alice-state-check.mjs
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const TMP = mkdtempSync(join(tmpdir(), 'alice-state-check-'))
process.env.AAUTH_DATA_DIR = TMP
const { WRITE_PENDING_MS, openState } = await import('./alice-state.mjs')
const { FORMAT, canonical, checkChain, link } = await import('./chain.mjs')
const { CONSISTENCY_PATH, INCLUSION_PATH, checkpointBody, proofAnswer, receiptTree, verifyLog, verifyProofs } = await import('./checkpoint.mjs')
const { consistencyProof, inclusionProof, leafHash, rootOf, treeOf, verifyConsistency, verifyInclusion } = await import('./merkle.mjs')
const { newKey } = await import('./keys.mjs')
const { SignJWT } = await import('jose')
const { SIGNING_ALG } = await import('@aauth/protocol')
const { sha256 } = await import('./store.mjs')

const check = (ok, what) => { if (!ok) throw new Error(what) }
const aged = ms => new Date(Date.now() - ms).toISOString()
const ISS = 'https://ps.example'
const strip = list => list.map(({ hash, prev, v, ...e }) => e)
// RFC 8785 §3.2.2 input and §3.2.3 output.
const JCS_IN = String.raw`{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/","literals":[null,true,false]}`
const JCS_OUT = String.raw`{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\u000f\nA'B\"\\\\\"/"}`
const change = n => ({ owner: 'dana', requester: 'r_x', agent: 'aauth:a@x', mission_s256: 'm', item_id: null, before: null, after: { label: `L${n}`, value: `https://x.example/${n}`, rule: 'everyone' }, reason: '', asked: true })

// The server's proof endpoints, called in process: a stand-in for fetching them.
const proofs = list => async (first, second) => {
  const r = proofAnswer(new URL(`${ISS}${CONSISTENCY_PATH}?first=${first}&second=${second}`), list)
  if (r.status !== 200) throw new Error(r.body.error_description ?? r.body.error)
  return r.body
}
const flip = s => { const b = Buffer.from(s, 'base64url'); b[0] ^= 1; return b.toString('base64url') }

let failed = 0
const cases = {
  merkle_vectors: () => {
    // RFC 6962 / certificate-transparency test leaves and the roots of their first n.
    const leaves = ['', '00', '10', '2021', '3031', '40414243', '5051525354555657', '606162636465666768696a6b6c6d6e6f'].map(h => leafHash(Buffer.from(h, 'hex')))
    const roots = ['6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d', 'fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125',
      'aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77', 'd37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7',
      '4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4', '76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef',
      'ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c', '5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328']
    roots.forEach((r, i) => check(Buffer.from(rootOf(leaves, i + 1), 'base64url').toString('hex') === r, `the root of the first ${i + 1} test leaves is wrong`))
    check(Buffer.from(rootOf([]), 'base64url').toString('hex') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'the empty tree\'s root is not SHA-256 of nothing')
    check(!verifyConsistency(0, 3, flip(rootOf([])), rootOf(leaves, 3), []), 'an empty tree with a wrong root is consistent with a later one')
  },
  merkle_proofs: () => {
    const N = 33
    const leaves = [...Array(N).keys()].map(i => leafHash(Buffer.from([i])))
    const b64 = i => leaves[i].toString('base64url')
    for (let n = 1; n <= N; n++) {
      const root = rootOf(leaves, n)
      for (let i = 0; i < n; i++) {
        const p = inclusionProof(leaves, i, n)
        check(verifyInclusion(b64(i), i, n, p, root), `leaf ${i} of ${n} does not verify`)
        check(!verifyInclusion(b64(i), i, n, p, flip(root)), `leaf ${i} of ${n} verifies against another root`)
        if (n > 1) check(!verifyInclusion(b64((i + 1) % n), i, n, p, root), `another leaf verifies at ${i} of ${n}`)
        if (p.length) check(!verifyInclusion(b64(i), i, n, [...p.slice(0, -1), flip(p.at(-1))], root), `a tampered path verifies leaf ${i} of ${n}`)
        if (p.length) check(!verifyInclusion(b64(i), i, n, p.slice(0, -1), root), `a short path verifies leaf ${i} of ${n}`)
      }
      // An interior node passed off as a leaf, with the path above it, must not verify.
      if (n >= 4) {
        const inner = rootOf(leaves.slice(0, 2))
        check(!verifyInclusion(inner, 0, n, inclusionProof(leaves, 0, n).slice(1), root), `an interior node verifies as leaf 0 of ${n}`)
      }
      for (let m = 0; m <= n; m++) {
        const p = consistencyProof(leaves, m, n)
        check(verifyConsistency(m, n, rootOf(leaves, m), root, p), `${m} → ${n} is not consistent`)
        if (m > 0 && m < n) {
          check(!verifyConsistency(m, n, flip(rootOf(leaves, m)), root, p), `${m} → ${n} verifies from another first root`)
          check(!verifyConsistency(m, n, rootOf(leaves, m), flip(root), p), `${m} → ${n} verifies to another second root`)
          p.forEach((_, j) => check(!verifyConsistency(m, n, rootOf(leaves, m), root, p.map((h, k) => (k === j ? flip(h) : h))), `${m} → ${n} verifies with element ${j} tampered`))
          // A tree whose early leaf was rewritten has no honest proof back to the original.
          const forged = leaves.map((l, k) => (k === m - 1 ? leafHash(Buffer.from('forged')) : l))
          check(!verifyConsistency(m, n, rootOf(leaves, m), rootOf(forged, n), consistencyProof(forged, m, n)), `${m} → ${n} verifies after leaf ${m - 1} was rewritten`)
        }
      }
    }
  },
  merkle_sealed: () => {
    // Unhashed rows and entries hashed before salting are folded into leaf 0, so no proof exposes their guessable hashes.
    const list = [{ at: 't0', event: 'unhashed' }]
    const body = { at: 't1', tool: 'x', prev: '' }
    list.push({ ...body, hash: sha256(body.prev + JSON.stringify(body)) })
    const legacy = new Set([list[1].hash])
    const before = treeOf(list)
    check(before.sealed === 2 && before.leaves.length === 1, `a log of two unsalted entries makes ${JSON.stringify({ sealed: before.sealed, leaves: before.leaves.length })}`)
    for (const n of [2, 3, 4]) link(list, { at: `t${n}`, tool: 'x', n })
    const after = treeOf(list)
    check(after.sealed === 2 && after.leaves.length === 4 && after.leaves[0].equals(before.leaves[0]), 'appending entries changed the sealed leaf')
    const seen = []
    for (let first = 1; first <= 4; first++) for (let second = first; second <= 4; second++) seen.push(...proofAnswer(new URL(`${ISS}${CONSISTENCY_PATH}?first=${first}&second=${second}`), list).body.consistency)
    for (let i = 0; i < 4; i++) seen.push(proofAnswer(new URL(`${ISS}${INCLUSION_PATH}?leaf_index=${i}&tree_size=4`), list).body.leaf)
    check(!seen.some(h => legacy.has(h)), 'a proof exposed an unsalted entry\'s hash')
    for (const q of ['first=2&second=1', 'first=1&second=5', 'first=-1&second=2', 'first=a&second=2']) check(proofAnswer(new URL(`${ISS}${CONSISTENCY_PATH}?${q}`), list).status === 400, `consistency ?${q} was answered`)
    for (const q of ['leaf_index=4&tree_size=4', 'leaf_index=0&tree_size=5', 'leaf_index=0']) check(proofAnswer(new URL(`${ISS}${INCLUSION_PATH}?${q}`), list).status === 400, `inclusion ?${q} was answered`)
  },
  merkle_cache: async () => {
    // A server's cached view, grown entry by entry and across a moved sealed boundary, answers as one built from scratch.
    const key = await newKey('test-log-1')
    const list = [{ at: 't0', event: 'unhashed' }]
    const fresh = l => ({ root: rootOf(treeOf(l)), size: treeOf(l).leaves.length })
    for (let n = 1; n <= 40; n++) {
      if (n === 20) {
        list.push({ at: 'bad', tool: 'x', prev: 'nope', hash: 'nope' })
        check(await checkpointBody(key, ISS, 'disclosures', list) === null, 'a server signed a log whose chain broke')
        list.pop()
      }
      if (n === 40) {
        // A chained entry without a salt moves the sealed boundary past it, so the tree is built again over a single leaf.
        const body = { at: 't40', tool: 'x', v: FORMAT, prev: list.at(-1).hash }
        list.push({ ...body, hash: sha256(canonical(body)) })
      } else link(list, { at: `t${n}`, tool: 'x', n })
      const body = await checkpointBody(key, ISS, 'disclosures', list)
      const f = fresh(list)
      check(body.root === f.root && body.tree_size === f.size, `after ${n} entries the cached tree says ${body.tree_size}/${body.root}, a fresh one ${f.size}/${f.root}`)
      const m = Math.max(1, Math.floor(f.size / 2))
      const p = proofAnswer(new URL(`${ISS}${CONSISTENCY_PATH}?first=${m}&second=${f.size}`), list).body
      check(verifyConsistency(m, f.size, rootOf(treeOf(list), m), f.root, p.consistency), `the cached consistency proof ${m} → ${f.size} does not verify`)
    }
    // The same length with a different newest entry is a rewrite the cache must not answer from.
    const before = await checkpointBody(key, ISS, 'disclosures', list)
    list.pop()
    link(list, { at: 'rewritten', tool: 'x' })
    const after = await checkpointBody(key, ISS, 'disclosures', list)
    check(after.head === list.at(-1).hash && after.root === rootOf(treeOf(list)) && after.root !== before.root, 'the cache answered for a log whose newest entry was replaced')
    const big = []
    for (let i = 0; i < 20000; i++) link(big, { at: `t${i}`, tool: 'x' })
    await checkpointBody(key, ISS, 'disclosures', big)
    const t0 = performance.now()
    for (let i = 0; i < 50; i++) proofAnswer(new URL(`${ISS}${INCLUSION_PATH}?leaf_index=${i * 97}&tree_size=${19000 + i}`), big)
    const each = (performance.now() - t0) / 50
    check(each < 5, `a proof on a 20,000-entry log takes ${each.toFixed(1)} ms once the view is built`)
  },
  merkle_receipt: async () => {
    const key = await newKey('test-log-1')
    const jwks = { keys: [key.publicJwk] }
    const list = [{ at: 't0', event: 'unhashed' }]
    for (const n of [1, 2, 3]) link(list, { at: `t${n}`, tool: 'search_context', disclosed: [`i${n}`] })
    const signed = await checkpointBody(key, ISS, 'disclosures', list)
    check(signed.sealed === 1 && signed.tree_size === 4 && signed.root === rootOf(treeOf(list).leaves), `the checkpoint's tree claims are ${JSON.stringify(signed)}`)
    const receipt = { log: 'disclosures', index: 2, ...receiptTree(list, 2, signed), checkpoint: signed.checkpoint }
    check(receipt.leaf_index === 2, `entry 2 after one sealed row sits at leaf ${receipt.leaf_index}`)
    for (const n of [4, 5]) link(list, { at: `t${n}`, tool: 'search_context', disclosed: [`i${n}`] })
    const now = await checkpointBody(key, ISS, 'disclosures', list)
    check((await verifyLog(list, [receipt], jwks, ISS, 'disclosures')).ok, 'a receipt with an inclusion proof fails the log it came from')
    const held = await verifyProofs([receipt, signed.checkpoint], now.checkpoint, proofs(list), jwks, ISS)
    check(held.ok, `a receipt fails, without the log, against a log that only grew: ${held.problems}`)

    const rewritten = []
    for (const e of [list[0], ...strip(list.slice(1))]) rewritten.length ? link(rewritten, e.at === 't2' ? { ...e, disclosed: [] } : e) : rewritten.push(e)
    const forged = await checkpointBody(key, ISS, 'disclosures', rewritten)
    check(!(await verifyProofs([receipt], forged.checkpoint, proofs(rewritten), jwks, ISS)).ok, 'a receipt holds, without the log, against a rewritten one')
    check(!(await verifyProofs([receipt], forged.checkpoint, proofs(list), jwks, ISS)).ok, 'the honest log\'s proof carries a receipt to a rewritten log\'s root')
    const fork = await verifyProofs([signed.checkpoint, (await checkpointBody(key, ISS, 'disclosures', rewritten.slice(0, 4))).checkpoint], now.checkpoint, proofs(list), jwks, ISS)
    check(fork.problems.some(p => /different roots/.test(p)), `two roots for one tree size went unnoticed: ${fork.problems}`)
    const cut = await checkpointBody(key, ISS, 'disclosures', list.slice(0, 3))
    check((await verifyProofs([receipt], cut.checkpoint, proofs(list.slice(0, 3)), jwks, ISS)).problems.some(p => /cut short/.test(p)), 'a receipt holds against a log cut short')

    for (const [what, r] of [
      ['another leaf', { ...receipt, leaf: flip(receipt.leaf) }],
      ['a tampered path', { ...receipt, inclusion: receipt.inclusion.map(flip) }],
      ['another leaf index', { ...receipt, leaf_index: 1 }],
    ]) {
      check(!(await verifyProofs([r], now.checkpoint, proofs(list), jwks, ISS)).ok, `a receipt with ${what} verifies without the log`)
      check(!(await verifyLog(list, [r], jwks, ISS, 'disclosures')).ok, `a receipt with ${what} verifies against the log`)
    }
    // Checkpoints signed before the tree existed still verify against the log, but not without it.
    const { sealed, tree_size, root, ...older } = signed
    const old = await new SignJWT({ ...older, checkpoint: undefined }).setProtectedHeader({ alg: SIGNING_ALG, kid: key.kid, typ: 'log-checkpoint+jwt' }).setIssuer(ISS).setIssuedAt().sign(key.privateKey)
    check((await verifyLog(list, [old], jwks, ISS, 'disclosures')).ok, 'a checkpoint without tree claims fails the log')
    check((await verifyProofs([old], now.checkpoint, proofs(list), jwks, ISS)).problems.some(p => /predates the Merkle tree/.test(p)), 'a checkpoint without tree claims passed without the log')
    // Garbage from a server or in a receipt is a problem to report, not a crash that skips the rest.
    const junk = await verifyProofs([{ ...receipt, leaf: undefined }, signed.checkpoint], now.checkpoint, async () => ({ consistency: [5, null] }), jwks, ISS)
    check(!junk.ok && junk.problems.length === 3, `malformed proofs gave ${JSON.stringify(junk.problems)}`)
    const emptyWrong = await new SignJWT({ log: 'disclosures', length: 0, first_chained: null, head: null, prefix: sha256(canonical([])), sealed: 0, tree_size: 0, root: flip(rootOf([])) }).setProtectedHeader({ alg: SIGNING_ALG, kid: key.kid, typ: 'log-checkpoint+jwt' }).setIssuer(ISS).setIssuedAt().sign(key.privateKey)
    check(!(await verifyProofs([emptyWrong], now.checkpoint, proofs(list), jwks, ISS)).ok, 'an empty tree signed with a wrong root passed')
  },
  chain: s => {
    for (const n of [1, 2, 3]) s.disclose({ owner: 'dana', requester: 'r_x', tool: 'search_context', disclosed: [`i${n}`], request: { content_digest: `sha-256=:${n}:`, token_jti: `j${n}` } })
    check(s.checkDisclosures().ok, `three disclosures do not chain: ${JSON.stringify(s.checkDisclosures())}`)
    const entry = s.view('dana').disclosures.find(d => d.disclosed[0] === 'i2')
    entry.request.token_jti = 'forged'
    const broken = s.checkDisclosures()
    entry.request.token_jti = 'j2'
    check(!broken.ok && s.checkDisclosures().ok, `editing a bound jti left the chain ${JSON.stringify(broken)}`)
  },
  chain_format: () => {
    // Entries hashed before chain.mjs existed must still verify, and unhashed ones may lead the list.
    const old = []
    for (const n of [1, 2]) {
      const prev = old.at(-1)?.hash ?? ''
      const body = { at: `t${n}`, tool: 'x', prev }
      old.push({ ...body, hash: sha256(prev + JSON.stringify(body)) })
    }
    check(checkChain(old).ok, 'a chain in the earlier format does not verify')
    const legacy = [{ at: 't0', event: 'proposed' }]
    link(legacy, { at: 't1', event: 'approved' })
    link(legacy, { at: 't2', event: 'supervised' })
    check(checkChain(legacy).ok, `a log chained after unhashed rows does not verify: ${JSON.stringify(checkChain(legacy))}`)
    legacy.splice(1, 1)
    check(!checkChain(legacy).ok, 'dropping a chained row went unnoticed')
  },
  canonical_format: () => {
    check(canonical(JSON.parse(JCS_IN)) === JCS_OUT, `canonical() does not match RFC 8785's example: ${canonical(JSON.parse(JCS_IN))}`)
    const list = [{ at: 't0', event: 'proposed' }]
    link(list, { at: 't1', event: 'approved', detail: { z: 1, a: [2, { y: null, b: 'é' }] } })
    check(list[1].v === FORMAT, `a new entry is not format ${FORMAT}: ${JSON.stringify(list[1])}`)
    // Another serializer may write the keys in any order; a format-2 entry still verifies.
    list[1] = Object.fromEntries(Object.entries(list[1]).reverse())
    check(checkChain(list).ok, `a format-${FORMAT} entry stops verifying once its keys are reordered`)
    const legacy = structuredClone(list)
    const { hash, v, ...body } = { at: 't2', tool: 'x', prev: list[1].hash }
    legacy.push({ ...body, hash: sha256(body.prev + JSON.stringify(body)) })
    check(!checkChain(legacy).ok, `an earlier-format entry after a format-${FORMAT} one verified`)
  },
  salted: () => {
    // A requester knows its own entry but for which of the ids it named are hidden; it tries every split against the head.
    const named = ['a', 'b', 'c']
    const entry = hidden => ({ at: 't1', requester: 'r_x', tool: 'search_context', disclosed: [], withheld: hidden, decisions: Object.fromEntries(hidden.map(id => [id, 'hidden'])) })
    const splits = [...Array(2 ** named.length).keys()].map(m => named.filter((_, i) => m >> i & 1))
    const list = []
    link(list, entry(['b']))
    const { salt, hash, prev } = list[0]
    const guess = withSalt => splits.filter(h => sha256(canonical({ ...entry(h), ...(withSalt ? { salt } : {}), v: FORMAT, prev })) === hash)
    check(/^[\w-]{22}$/.test(salt ?? ''), `a new entry carries no 16-byte salt: ${JSON.stringify(list[0])}`)
    check(guess(true).map(h => h.join()).join('|') === 'b', 'the hash is not that of the entry with its salt')
    check(guess(false).length === 0, 'the head confirms which ids are hidden to someone without the salt')
    const twice = []
    link(twice, { ...entry(['b']), salt: list[0].salt })
    check(twice[0].salt !== list[0].salt && twice[0].hash !== list[0].hash, 'a caller chose the salt, or the same entry hashed the same twice')
  },
  receipt: async () => {
    const key = await newKey('test-log-1')
    const jwks = { keys: [key.publicJwk] }
    const list = []
    for (const n of [1, 2, 3]) link(list, { at: `t${n}`, tool: 'search_context', disclosed: [`i${n}`] })
    const receipt = { log: 'disclosures', index: 1, checkpoint: (await checkpointBody(key, ISS, 'disclosures', list)).checkpoint }
    link(list, { at: 't4', tool: 'search_context', disclosed: ['i4'] })
    check((await verifyLog(list, [receipt], jwks, ISS, 'disclosures')).ok, 'a receipt fails a log that only grew after it')
    const rewritten = []
    for (const e of strip(list)) link(rewritten, e.at === 't2' ? { ...e, disclosed: [] } : e)
    for (const [what, l, r, k] of [
      ['a log rewritten after it', rewritten, receipt, jwks],
      ['an entry past the checkpoint it carries', list, { ...receipt, index: 3 }, jwks],
      ['another log', list, { ...receipt, log: 'log' }, jwks],
      ['another key', list, receipt, { keys: [(await newKey('test-log-1')).publicJwk] }],
    ]) check(!(await verifyLog(l, [r], k, ISS, 'disclosures')).ok, `a receipt checked against ${what} verified`)
  },
  checkpoint: async () => {
    const key = await newKey('test-log-1')
    const jwks = { keys: [key.publicJwk] }
    const list = [{ at: 't0', event: 'before chaining' }]
    const unchained = await checkpointBody(key, ISS, 'log', list)
    for (const n of [1, 2, 3]) link(list, { at: `t${n}`, event: 'supervised', n })
    const early = await checkpointBody(key, ISS, 'log', list.slice(0, 3))
    const late = await checkpointBody(key, ISS, 'log', list)
    check(late.length === 4 && late.first_chained === 1 && late.head === list[3].hash, `the checkpoint claims ${JSON.stringify(late)}`)
    link(list, { at: 't4', event: 'supervised', n: 4 })
    const all = await verifyLog(list, [unchained.checkpoint, early.checkpoint, late.checkpoint], jwks, ISS, 'log')
    check(all.ok, `a log that only grew fails its checkpoints: ${all.problems.join('; ')}`)
    const other = { keys: [(await newKey('test-log-1')).publicJwk] }
    for (const [what, r] of [
      ['another key', await verifyLog(list, [late.checkpoint], other, ISS, 'log')],
      ['another issuer', await verifyLog(list, [late.checkpoint], jwks, 'https://other.example', 'log')],
      ['another log', await verifyLog(list, [late.checkpoint], jwks, ISS, 'disclosures')],
    ]) check(!r.ok, `a checkpoint checked against ${what} verified`)
    const undated = await new SignJWT({ log: 'log', length: 4, first_chained: 1, head: list[3].hash, prefix: late.prefix }).setProtectedHeader({ alg: SIGNING_ALG, kid: key.kid, typ: 'log-checkpoint+jwt' }).setIssuer(ISS).sign(key.privateKey)
    const r = await verifyLog(list, [undated], jwks, ISS, 'log')
    check(!r.ok && /"iat" claim/.test(r.problems.join()), `a checkpoint without iat gave ${JSON.stringify(r.problems)}`)
  },
  tampering: async () => {
    const key = await newKey('test-log-1')
    const jwks = { keys: [key.publicJwk] }
    const list = []
    for (const n of [1, 2, 3, 4]) link(list, { at: `t${n}`, tool: 'search_context', disclosed: [`i${n}`] })
    const { checkpoint } = await checkpointBody(key, ISS, 'disclosures', list)
    const edited = strip(list)
    edited[1].disclosed = ['forged']
    const rechained = []
    for (const e of strip(list)) link(rechained, e.at === 't2' ? { ...e, disclosed: ['forged'] } : e)
    for (const [what, t] of [['every hash stripped and an entry edited', edited], ['an entry edited and re-chained', rechained], ['the newest entry dropped', list.slice(0, 3)]]) {
      check(checkChain(t).ok, `the chain alone already catches ${what}`)
      const r = await verifyLog(t, [checkpoint], jwks, ISS, 'disclosures')
      check(!r.ok, `a checkpoint did not catch ${what}`)
    }
    // Rows from before chaining have no hash of their own; the checkpoint's prefix covers them, signed with hashing begun or not.
    const mixed = [{ at: 'u0', event: 'proposed', n: 0 }, { at: 'u1', event: 'approved', n: 1 }]
    const unchained = await checkpointBody(key, ISS, 'log', mixed)
    link(mixed, { at: 't2', event: 'supervised', n: 2 })
    const chained = await checkpointBody(key, ISS, 'log', mixed)
    link(mixed, { at: 't3', event: 'supervised', n: 3 })
    check((await verifyLog(mixed, [unchained.checkpoint, chained.checkpoint], jwks, ISS, 'log')).ok, 'a log that started hashing after a checkpoint fails it')
    for (const [what, edit] of [['an unhashed row edited', t => { t[0].n = 99 }], ['two unhashed rows swapped', t => { [t[0], t[1]] = [t[1], t[0]] }], ['an unhashed row replaced', t => { t[1] = { at: 'u1', event: 'denied', n: 1 } }]]) {
      for (const [when, cp] of [['before hashing began', unchained], ['after', chained]]) {
        const t = structuredClone(mixed)
        edit(t)
        check(checkChain(t).ok, `the chain alone already catches ${what}`)
        check(!(await verifyLog(t, [cp.checkpoint], jwks, ISS, 'log')).ok, `a checkpoint signed ${when} did not catch ${what}`)
      }
    }
  },
  expires: s => {
    const w = s.proposeWrite(change(1))
    check(Date.parse(w.pending_until) - Date.parse(w.created_at) === WRITE_PENDING_MS, `pending_until is not created_at + ${WRITE_PENDING_MS / 1000}s: ${JSON.stringify(w)}`)
    w.pending_until = aged(1000)
    check(s.write(w.id).status === 'expired', `an unanswered write past its pending_until reads ${JSON.stringify(s.write(w.id))}`)
  },
  fresh_stays: s => {
    const w = s.proposeWrite(change(2))
    w.pending_until = aged(-60_000)
    check(s.write(w.id).status === 'pending', `a write a minute short of expiry reads ${s.write(w.id).status}`)
  },
  older_write: s => {
    const w = s.proposeWrite(change(6))
    delete w.pending_until
    w.created_at = aged(WRITE_PENDING_MS + 1000)
    check(s.write(w.id).status === 'expired', `a write from before pending_until, past the window, reads ${s.write(w.id).status}`)
  },
  no_late_answer: s => {
    const w = s.proposeWrite(change(3))
    w.pending_until = aged(1000)
    const d = s.decideWrite(w.id, 'approve', 'dana')
    check(d.status === 'expired' && !d.decided_at, `approving an expired write left it ${JSON.stringify(d)}`)
  },
  asks_again: s => {
    const w = s.proposeWrite(change(4))
    w.pending_until = aged(1000)
    const again = s.proposeWrite(change(4))
    check(again.id !== w.id && again.status === 'pending', `the same change after expiry answered ${JSON.stringify(again)}`)
    check(s.write(w.id).status === 'expired', `the old write reads ${s.write(w.id).status}`)
  },
  view_sweeps: s => {
    const w = s.proposeWrite(change(5))
    w.pending_until = aged(1000)
    const shown = s.view('dana').writes.find(x => x.id === w.id)
    check(shown?.status === 'expired', `the console view shows ${JSON.stringify(shown)}`)
  },
  restart_mid_save: s => {
    const w = s.proposeWrite(change(7))
    s.decideWrite(w.id, 'approve', 'dana')
    const reopened = openState(new URL('./alice.json', import.meta.url))
    const after = reopened.write(w.id)
    check(after.status === 'failed' && after.error === 'interrupted', `an approved write after a restart reads ${JSON.stringify(after)}`)
    const again = reopened.proposeWrite(change(7))
    check(again.id !== w.id && again.status === 'pending', `asking again after the restart answered ${JSON.stringify(again)}`)
  },
  bad_window: () => {
    const r = spawnSync(process.execPath, ['-e', "import('./alice-state.mjs')"], { cwd: HERE, env: { ...process.env, ALICE_WRITE_PENDING_S: '24h' }, encoding: 'utf8' })
    check(r.status !== 0 && /ALICE_WRITE_PENDING_S must be a positive number/.test(r.stderr), `ALICE_WRITE_PENDING_S=24h loaded: exit ${r.status} ${r.stderr.slice(0, 200)}`)
  },
}

try {
  const state = openState(new URL('./alice.json', import.meta.url))
  for (const [name, run] of Object.entries(cases)) {
    try { await run(state); console.log(`✓ ${name}`) } catch (err) { failed++; console.log(`✗ ${name}: ${err.message}`) }
  }
} finally {
  rmSync(TMP, { recursive: true, force: true })
}
const total = Object.keys(cases).length
console.log(failed ? `${failed} of ${total} failed` : `all ${total} passed`)
process.exitCode = failed ? 1 : 0
