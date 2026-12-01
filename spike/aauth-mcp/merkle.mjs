// RFC 9162 §2.1 Merkle tree hashes, inclusion and consistency proofs over a chained log's entries.
import { createHash } from 'node:crypto'
import { canonical } from './chain.mjs'

const H = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest()
const LEAF = Buffer.from([0])
const NODE = Buffer.from([1])
const b64 = buf => buf.toString('base64url')
const HASH = /^[A-Za-z0-9_-]{43}$/
const bytes = s => Buffer.from(s, 'base64url')

export const EMPTY_ROOT = b64(H(Buffer.alloc(0)))
export const leafHash = input => H(LEAF, input)
const nodeHash = (left, right) => H(NODE, left, right)
const isPow2 = n => n > 0 && 2 ** Math.round(Math.log2(n)) === n

// The largest power of two smaller than n (n > 1).
const split = n => { let k = 1; while (k * 2 < n) k *= 2; return k }

// A tree over leaf hashes; a range's hash depends only on its leaves, which never change once appended, so each is computed once.
const treeOver = leaves => ({ sealed: 0, leaves, memo: new Map() })
const asTree = x => (Array.isArray(x) ? treeOver(x) : x)

// MTH over leaves [lo, lo + n).
function mth(t, lo, n) {
  if (n === 0) return H(Buffer.alloc(0))
  if (n === 1) return t.leaves[lo]
  const key = `${lo},${n}`
  let h = t.memo.get(key)
  if (!h) {
    const k = split(n)
    h = nodeHash(mth(t, lo, k), mth(t, lo + k, n - k))
    t.memo.set(key, h)
  }
  return h
}

// PATH(m, D[lo, lo + n)).
function path(t, m, lo, n) {
  if (n <= 1) return []
  const k = split(n)
  return m < k ? [...path(t, m, lo, k), mth(t, lo + k, n - k)] : [...path(t, m - k, lo + k, n - k), mth(t, lo, k)]
}

// SUBPROOF(m, D[lo, lo + n), b).
function subproof(t, m, lo, n, complete) {
  if (m === n) return complete ? [] : [mth(t, lo, n)]
  const k = split(n)
  return m <= k ? [...subproof(t, m, lo, k, complete), mth(t, lo + k, n - k)]
    : [...subproof(t, m - k, lo + k, n - k, false), mth(t, lo, k)]
}

const sealedLeaf = list => leafHash(Buffer.from(canonical({ sealed: list })))
const entryLeaf = e => leafHash(Buffer.from(canonical({ entry: e.hash })))
// Entries a tree covers: the sealed ones in leaf 0, then one per leaf.
const covered = t => (t.sealed ? t.sealed + t.leaves.length - 1 : t.leaves.length)

// Extends t over list's entries past those it covers. A new unsalted entry moves the sealed boundary, so the tree is built again.
export function growTree(t, list) {
  const from = covered(t)
  if (from > list.length || list.slice(from).some(e => !e.salt)) return treeOf(list)
  for (const e of list.slice(from)) t.leaves.push(entryLeaf(e))
  return t
}

// Leading entries without a salt are folded into one leaf, so no proof exposes one of their hashes on its own; the leaf is as guessable as all of them together.
export function treeOf(list) {
  let sealed = 0
  for (const [i, e] of list.entries()) if (!e.salt) sealed = i + 1
  const t = treeOver(sealed ? [sealedLeaf(list.slice(0, sealed))] : [])
  t.sealed = sealed
  for (const e of list.slice(sealed)) t.leaves.push(entryLeaf(e))
  return t
}

// The leaf an entry sits in, or null when it was folded into the sealed leaf.
export const leafIndexOf = (sealed, index) => (index < sealed ? null : sealed ? index - sealed + 1 : index)

// Each takes a tree from treeOf or growTree, or a plain array of leaf hashes.
export const rootOf = (x, size) => { const t = asTree(x); return b64(mth(t, 0, size ?? t.leaves.length)) }
export const inclusionProof = (x, index, size) => path(asTree(x), index, 0, size).map(b64)
export const consistencyProof = (x, first, second) => (first === 0 || first === second ? [] : subproof(asTree(x), first, 0, second, true).map(b64))
export const leafAt = (x, i) => b64(asTree(x).leaves[i])

const hashes = proof => Array.isArray(proof) && proof.every(h => typeof h === 'string' && HASH.test(h))

// RFC 9162 §2.1.3.2.
export function verifyInclusion(leaf, index, size, proof, root) {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size || !hashes([leaf, root]) || !hashes(proof)) return false
  let fn = index
  let sn = size - 1
  let r = bytes(leaf)
  for (const p of proof) {
    if (sn === 0) return false
    if (fn % 2 === 1 || fn === sn) {
      r = nodeHash(bytes(p), r)
      while (fn % 2 === 0 && fn !== 0) { fn = Math.floor(fn / 2); sn = Math.floor(sn / 2) }
    } else {
      r = nodeHash(r, bytes(p))
    }
    fn = Math.floor(fn / 2)
    sn = Math.floor(sn / 2)
  }
  return sn === 0 && b64(r) === root
}

// RFC 9162 §2.1.4.2; a tree of size 0 is consistent with any later one.
export function verifyConsistency(first, second, firstRoot, secondRoot, proof) {
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(second) || first < 0 || first > second || !hashes([firstRoot, secondRoot]) || !hashes(proof)) return false
  if (first === 0) return proof.length === 0 && firstRoot === EMPTY_ROOT
  if (first === second) return proof.length === 0 && firstRoot === secondRoot
  const p = isPow2(first) ? [firstRoot, ...proof] : [...proof]
  if (!p.length) return false
  let fn = first - 1
  let sn = second - 1
  while (fn % 2 === 1) { fn = Math.floor(fn / 2); sn = Math.floor(sn / 2) }
  let fr = bytes(p[0])
  let sr = bytes(p[0])
  for (const c of p.slice(1)) {
    if (sn === 0) return false
    if (fn % 2 === 1 || fn === sn) {
      fr = nodeHash(bytes(c), fr)
      sr = nodeHash(bytes(c), sr)
      while (fn % 2 === 0 && fn !== 0) { fn = Math.floor(fn / 2); sn = Math.floor(sn / 2) }
    } else {
      sr = nodeHash(sr, bytes(c))
    }
    fn = Math.floor(fn / 2)
    sn = Math.floor(sn / 2)
  }
  return b64(fr) === firstRoot && b64(sr) === secondRoot && sn === 0
}
