// Builds fixtures/*.json, the proofs the tests check, from the engine's published test vectors: made-up seeds, no
// player's round.   VECTORS=<packages/verifier/vectors> SITE_FIXTURES=<golden proofs> node scripts/make-fixtures.mjs
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (dir, name) => JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'))
const sha = (s) => createHash('sha256').update(s).digest('hex')
const usd = (cents) => (Number(cents) / 100).toFixed(2)
const save = (name, proof) => writeFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), JSON.stringify({ ...proof, roundId: `test-${name}` }, null, 1) + '\n')

for (const name of ['dice', 'limbo', 'roulette', 'baccarat', 'sic-bo', 'three-card-poker', 'mines', 'chicken', 'hilo', 'blackjack']) {
  save(name, read(process.env.SITE_FIXTURES, `originals-${name}`))
}
const base = (gameId, v) => ({
  gameId, status: 'settled', algorithm: 'hmac-sha256-stream-v1', serverSeedHash: sha(v.serverSeed), serverSeed: v.serverSeed, clientSeed: v.clientSeed, nonce: v.nonce,
  multiplierBps: v.expected.multiplierBps, win: v.expected.multiplierBps > 0,
})
for (const name of ['coin', 'wheel', 'diamonds', 'plinko', 'keno']) {
  const list = read(process.env.VECTORS, `instant-${name}`)
  const v = list.find((x) => x.expected.multiplierBps > 10_000) ?? list[0]
  save(name, {
    ...base(`originals-${name}`, v), ticket: v.expected.ticket, payoutUsd: usd(Math.floor((1000 * v.expected.multiplierBps) / 10_000)),
    originals: { gameId: `originals-${name}`, houseEdgeBps: v.houseEdgeBps, stakeUsd: '10.00', configVersion: 1, params: { bet: v.bet, result: v.expected.result } },
  })
}
for (const name of ['stairs', 'doors', 'video-poker']) {
  const v = read(process.env.VECTORS, `held-${name}`).rounds.find((x) => x.expected.multiplierBps > 0)
  const { expected: e } = v
  const gameId = `originals-${name}`
  save(name, {
    ...base(gameId, v), win: Number(e.payoutCents) > Number(v.stakeCents), payoutUsd: usd(e.payoutCents), cursorEnd: e.cursorEnd,
    originals: { gameId, houseEdgeBps: v.houseEdgeBps, stakeUsd: usd(v.stakeCents), configVersion: 1, params: v.params },
    held: {
      gameId, roundId: `test-${name}`, status: 'settled', settleReason: e.settleReason, rules: v.params, setup: v.setup, houseEdgeBps: v.houseEdgeBps, maxPayoutUsd: usd(v.maxPayoutCents),
      actions: v.actions, view: e.closedView, result: e.result, multiplierBps: e.multiplierBps, capped: e.capped, paid: true, cursorEnd: e.cursorEnd, stakeUsd: usd(v.stakeCents), payoutUsd: usd(e.payoutCents), frames: null,
    },
  })
}
