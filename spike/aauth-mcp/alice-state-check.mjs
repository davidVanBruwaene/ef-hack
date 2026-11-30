// Checks how alice-state.mjs ages out writes its member never answered, and its disclosure chain, on a throwaway data dir. Usage: node alice-state-check.mjs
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
const { checkpointBody, verifyLog } = await import('./checkpoint.mjs')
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

let failed = 0
const cases = {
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
