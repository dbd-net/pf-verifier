import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { amounts, checkRound, describe, gameName, isProof, readLink } from './check.js'
import { verifyBarrelRound } from './originals.js'

const NAMES = readdirSync(new URL('./fixtures', import.meta.url)).map((f) => f.replace('.json', ''))
const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))
const kind = async (proof) => (await checkRound(proof)).kind
const sha = (s) => createHash('sha256').update(s).digest('hex')

test('there is a round for each of the 18 games', () => assert.equal(NAMES.length, 18))

for (const name of NAMES) {
  test(`${name}: a true round passes, and any change to it fails`, async () => {
    const proof = load(name)
    assert.ok(isProof(proof))
    assert.notEqual(gameName(proof.gameId), null)
    assert.deepEqual(await checkRound(proof), { kind: 'verified', reasons: [] })
    assert.equal(await kind({ ...proof, payoutUsd: (Number(proof.payoutUsd) + 1).toFixed(2) }), 'failed', 'payout')
    assert.equal(await kind({ ...proof, serverSeedHash: '0'.repeat(64) }), 'failed', 'hash')
    const seed = `${proof.serverSeed}x`
    assert.equal(await kind({ ...proof, serverSeed: seed }), 'failed', 'seed')
    // Another seed with its own true hash: some small games can land the same way, so try a few.
    const others = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((i) => kind({ ...proof, serverSeed: seed + i, serverSeedHash: sha(seed + i) })))
    assert.ok(others.includes('failed'), 'another seed')
    assert.equal(await kind({ ...proof, serverSeed: null }), 'locked')
    assert.equal(await kind({ ...proof, status: 'pending' }), 'failed')
  })
}

// Ten waves: seeds[0] is the first one played, and its hash is the fingerprint.
const seeds = [sha('test chain')]
while (seeds.length < 10) seeds.unshift(sha(seeds[0]))
const FINGERPRINT = sha(seeds[0])
const BLOCK = 'a'.padStart(64, '0')
function barrel(position, targetBps) {
  const crash = {
    chainSeed: seeds[position], position, priorLink: position === 0 ? FINGERPRINT : seeds[position - 1], priorLinkIsCommitment: position === 0,
    houseEdgeBps: 100, targetBps, stakeUsd: '1.00', bustBps: 10_000,
  }
  const ride = { fingerprint: FINGERPRINT, blockHeight: 900_000, capBps: 100_000_000, kickedOut: false, limitBps: null, interruptedAtBps: null, started: true, stakeReturned: false }
  const proof = { roundId: 'test-barrel', gameId: 'originals-barrel', status: 'settled', algorithm: 'hmac-sha256-stream-v1', serverSeedHash: FINGERPRINT, serverSeed: seeds[position], clientSeed: BLOCK, nonce: position }
  const { computed } = verifyBarrelRound({ ...crash, ...ride, algorithm: proof.algorithm, clientSeed: BLOCK, blockHash: BLOCK, payoutUsd: '0.00' })
  return { ...proof, payoutUsd: computed.payoutUsd, crash: { ...crash, bustBps: computed.bustBps }, barrel: ride }
}

test('barrel: a wave is followed back to the fingerprint', async () => {
  for (const n of [0, 1, 9]) assert.deepEqual(await checkRound(barrel(n, 10_100)), { kind: 'verified', reasons: [] })
  const wave = barrel(4, null)
  assert.match(describe(wave), /^The wave closed at \d+\.\d\d×$/)
  assert.equal(await kind({ ...wave, crash: { ...wave.crash, bustBps: 123_456 } }), 'failed')
  assert.equal(await kind({ ...wave, crash: { ...wave.crash, position: 1e9 } }), 'failed')
  assert.equal(await kind({ ...wave, barrel: null }), 'failed')
  assert.equal(await kind({ ...wave, serverSeedHash: sha('other'), barrel: { ...wave.barrel, fingerprint: sha('other') } }), 'failed')
})

test('a game this page does not know is unsupported, never a pass', async () => {
  for (const gameId of ['originals-hashfall', 'unboxing', '__proto__', 'constructor', 'toString']) assert.equal(await kind({ ...load('limbo'), gameId }), 'unsupported')
})

test('broken proofs fail and never throw', async () => {
  const limbo = load('limbo')
  for (const originals of [null, {}, { ...limbo.originals, params: null }]) assert.equal(await kind({ ...limbo, originals }), 'failed')
  for (const v of [null, 1, 'x', [], {}, { ...limbo, nonce: '1' }]) assert.equal(isProof(v), false)
  assert.equal(describe({ gameId: 'originals-dice' }), null)
})

test('the link carries a proof, and a broken or oversized one is refused', async () => {
  const pack = (v) => gzipSync(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
  assert.deepEqual(await readLink(pack(load('blackjack'))), load('blackjack'))
  assert.deepEqual(await readLink(pack({ t: '♠ é' })), { t: '♠ é' })
  await assert.rejects(readLink('not a link'))
  await assert.rejects(readLink(pack(load('dice')).slice(0, 60)))
  await assert.rejects(readLink(pack(`"${'0'.repeat(5_000_000)}"`)), /too long/)
  await assert.rejects(readLink('A'.repeat(500_000)), /too long/)
})

test('the amounts shown cover every bet of the round, and changing them fails the check', async () => {
  const poker = load('three-card-poker')
  const { legs } = poker.threeCardPoker.result
  assert.equal(amounts(poker).bet, ((legs.ante.stakeCents + legs.play.stakeCents + legs.pairPlus.stakeCents) / 100).toFixed(2))
  const change = (proof, edit) => { const p = structuredClone(proof); edit(p); return p }
  assert.equal(await kind(change(poker, (p) => { p.threeCardPoker.result.legs.play.stakeCents += 100 })), 'failed')
  assert.equal(await kind(change(poker, (p) => { p.threeCardPoker.totalPayoutUsd = '99.00' })), 'failed')
  const blackjack = load('blackjack')
  assert.equal(await kind(change(blackjack, (p) => { p.blackjack.totalStakeUsd = '99.00' })), 'failed')
  assert.equal(await kind(change(blackjack, (p) => { p.blackjack.totalPayoutUsd = '99.00' })), 'failed')
  assert.equal(await kind(change(load('limbo'), (p) => { p.originals.stakeUsd = '99.00' })), 'failed')
})
