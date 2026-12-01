// RFC 9162 §2.1 Merkle tree hashes, inclusion and consistency proofs over a chained log's entries.
import { createHash } from 'node:crypto'
import { canonical } from './chain.mjs'

const H = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest()
const LEAF = Buffer.from([0])
const NODE = Buffer.from([1])
const b64 = buf => buf.toString('base64url')
const bytes = s => Buffer.from(s, 'base64url')

export const leafHash = input => H(LEAF, input)
const nodeHash = (left, right) => H(NODE, left, right)

// The largest power of two smaller than n (n > 1).
const split = n => { let k = 1; while (k * 2 < n) k *= 2; return k }

// MTH(D[n]) over leaf hashes.
function mth(hashes) {
  if (hashes.length === 0) return H(Buffer.alloc(0))
  if (hashes.length === 1) return hashes[0]
  const k = split(hashes.length)
  return nodeHash(mth(hashes.slice(0, k)), mth(hashes.slice(k)))
}

// PATH(m, D[n]).
function path(m, hashes) {
  if (hashes.length <= 1) return []
  const k = split(hashes.length)
  return m < k ? [...path(m, hashes.slice(0, k)), mth(hashes.slice(k))] : [...path(m - k, hashes.slice(k)), mth(hashes.slice(0, k))]
}

// SUBPROOF(m, D[n], b).
function subproof(m, hashes, complete) {
  const n = hashes.length
  if (m === n) return complete ? [] : [mth(hashes)]
  const k = split(n)
  return m <= k ? [...subproof(m, hashes.slice(0, k), complete), mth(hashes.slice(k))]
    : [...subproof(m - k, hashes.slice(k), false), mth(hashes.slice(0, k))]
}

// Leading entries without a salt are folded into one leaf: their hashes alone are guessable, so no proof may expose one.
export function treeOf(list) {
  let sealed = 0
  for (const [i, e] of list.entries()) if (!e.salt) sealed = i + 1
  const leaves = sealed ? [leafHash(Buffer.from(canonical({ sealed: list.slice(0, sealed) })))] : []
  for (const e of list.slice(sealed)) leaves.push(leafHash(Buffer.from(canonical({ entry: e.hash }))))
  return { sealed, leaves }
}

// The leaf an entry sits in, or null when it was folded into the sealed leaf.
export const leafIndexOf = (sealed, index) => (index < sealed ? null : sealed ? index - sealed + 1 : index)

export const rootOf = (leaves, size = leaves.length) => b64(mth(leaves.slice(0, size)))
export const inclusionProof = (leaves, index, size) => path(index, leaves.slice(0, size)).map(b64)
export const consistencyProof = (leaves, first, second) => (first === 0 || first === second ? [] : subproof(first, leaves.slice(0, second), true).map(b64))
export const leafOf = leaves => i => b64(leaves[i])

// RFC 9162 §2.1.3.2.
export function verifyInclusion(leaf, index, size, proof, root) {
  if (!Number.isInteger(index) || !Number.isInteger(size) || index < 0 || index >= size || !Array.isArray(proof)) return false
  let fn = index
  let sn = size - 1
  let r = bytes(leaf)
  for (const p of proof) {
    if (sn === 0) return false
    if (fn % 2 === 1 || fn === sn) {
      r = nodeHash(bytes(p), r)
      if (fn % 2 === 0) while (fn % 2 === 0 && fn !== 0) { fn = Math.floor(fn / 2); sn = Math.floor(sn / 2) }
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
  if (!Number.isInteger(first) || !Number.isInteger(second) || first < 0 || first > second || !Array.isArray(proof)) return false
  if (first === second) return proof.length === 0 && firstRoot === secondRoot
  if (first === 0) return proof.length === 0
  const p = (first & (first - 1)) === 0 ? [firstRoot, ...proof] : [...proof]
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
      if (fn % 2 === 0) while (fn % 2 === 0 && fn !== 0) { fn = Math.floor(fn / 2); sn = Math.floor(sn / 2) }
    } else {
      sr = nodeHash(sr, bytes(c))
    }
    fn = Math.floor(fn / 2)
    sn = Math.floor(sn / 2)
  }
  return b64(fr) === firstRoot && b64(sr) === secondRoot && sn === 0
}
