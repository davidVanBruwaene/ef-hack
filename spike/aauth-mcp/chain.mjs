import { randomBytes } from 'node:crypto'
import { sha256 } from './store.mjs'

// Entries linked from now on carry v: 2 and hash their RFC 8785 form; earlier ones keep sha256(prev + JSON.stringify(body)).
export const FORMAT = 2

// RFC 8785 (JCS) for JSON values: keys sorted by UTF-16 code unit, ECMAScript number and string serialization.
export function canonical(value) {
  const walk = x => Array.isArray(x) ? `[${x.map(walk).join(',')}]`
    : x !== null && typeof x === 'object' ? `{${Object.keys(x).sort().map(k => `${JSON.stringify(k)}:${walk(x[k])}`).join(',')}}`
    : JSON.stringify(x)
  return walk(JSON.parse(JSON.stringify(value)))
}

const hashOf = ({ hash, ...body }) => body.v === FORMAT ? sha256(canonical(body)) : sha256(body.prev + JSON.stringify(body))

// Appends entry to list, hashing it with the previous entry's hash so an edited or dropped entry breaks the chain.
export function link(list, entry) {
  // The salt keeps a published head from confirming guesses: a requester knows almost every other field of its own entry.
  const body = { ...entry, salt: randomBytes(16).toString('base64url'), v: FORMAT, prev: list.at(-1)?.hash ?? '' }
  const linked = { ...body, hash: hashOf(body) }
  list.push(linked)
  return linked
}

// Entries written before a list was chained carry no hash and are skipped while they lead the list; first_chained says where hashing began.
export function checkChain(list) {
  let prev = ''
  let first = null
  let v2 = false
  for (const [i, e] of list.entries()) {
    if (!e.hash && first === null) continue
    first ??= i
    // Once an entry is format 2 every later one must be, so a verifier never needs the key-order-dependent legacy formula after it.
    if (e.prev !== prev || e.hash !== hashOf(e) || (v2 && e.v !== FORMAT)) return { ok: false, length: list.length, broken_at: i }
    v2 ||= e.v === FORMAT
    prev = e.hash
  }
  return { ok: true, length: list.length, first_chained: first, head: first === null ? null : prev }
}
