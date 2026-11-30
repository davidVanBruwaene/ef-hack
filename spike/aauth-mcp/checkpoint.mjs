// Signed checkpoints of a chained log: where it stood, signed by its server, so whoever keeps one can prove a later rewrite or truncation.
import { SIGNING_ALG } from '@aauth/protocol'
import { SignJWT, createLocalJWKSet, jwtVerify } from 'jose'
import { canonical, checkChain } from './chain.mjs'
import { sha256 } from './store.mjs'

export const CHECKPOINT_TYP = 'log-checkpoint+jwt'
export const CHECKPOINT_PATH = '/log/checkpoint'

// The rows before hashing began carry no hash of their own, so a checkpoint commits to them as a whole.
const prefixOf = (list, n) => sha256(canonical(list.slice(0, n)))

// The JSON body a server answers GET /log/checkpoint with, or null when its own log does not verify.
export async function checkpointBody(key, iss, log, list) {
  const chain = checkChain(list)
  if (!chain.ok) return null
  const claims = { log, length: chain.length, first_chained: chain.first_chained, head: chain.head, prefix: prefixOf(list, chain.first_chained ?? chain.length) }
  const checkpoint = await new SignJWT(claims).setProtectedHeader({ alg: SIGNING_ALG, kid: key.kid, typ: CHECKPOINT_TYP }).setIssuer(iss).setIssuedAt().sign(key.privateKey)
  return { checkpoint, ...claims }
}

const count = n => Number.isInteger(n) && n >= 0

// The claims of a checkpoint jws, or throws if it is not a well-formed checkpoint of log by iss.
export async function readCheckpoint(jws, jwks, iss, log) {
  const { payload: c } = await jwtVerify(jws, createLocalJWKSet(jwks), { issuer: iss, typ: CHECKPOINT_TYP, algorithms: [SIGNING_ALG], requiredClaims: ['iat'] })
  if (c.log !== log) throw new Error(`checkpoint is for log "${c.log}", not "${log}"`)
  const shaped = count(c.length) && typeof c.prefix === 'string'
    && (c.first_chained === null ? c.head === null : count(c.first_chained) && c.first_chained < c.length && typeof c.head === 'string')
  if (!shaped) throw new Error('checkpoint claims are malformed')
  return c
}

// Checks list against every checkpoint: each must describe a prefix of it, its unhashed rows and its last hash alike. A receipt ({log, index, checkpoint}) counts as its checkpoint and must also cover its entry.
export async function verifyLog(list, checkpoints, jwks, iss, log) {
  const chain = checkChain(list)
  const problems = chain.ok ? [] : [`the chain breaks at entry ${chain.broken_at}`]
  for (const given of checkpoints) {
    const receipt = typeof given === 'string' ? null : given
    let c
    try { c = await readCheckpoint(receipt ? receipt.checkpoint : given, jwks, iss, log) } catch (err) { problems.push(`a ${receipt ? 'receipt' : 'checkpoint'} does not verify: ${err.message}`); continue }
    const when = new Date(c.iat * 1000).toISOString()
    if (receipt && !(receipt.log === log && count(receipt.index) && receipt.index < c.length)) problems.push(`a receipt names entry ${receipt.index} of "${receipt.log}", which the checkpoint signed at ${when} does not cover`)
    if (c.length > list.length) { problems.push(`the log has ${list.length} entries, fewer than the ${c.length} signed at ${when}`); continue }
    if (prefixOf(list, c.first_chained ?? c.length) !== c.prefix) problems.push(`the entries before ${c.first_chained === null ? `entry ${c.length}` : `hashing began at entry ${c.first_chained}`} are not the ones signed at ${when}`)
    if (c.head !== null && list[c.length - 1].hash !== c.head) problems.push(`entry ${c.length - 1} is not the one signed at ${when}`)
  }
  return { ok: !problems.length, chain, problems }
}
