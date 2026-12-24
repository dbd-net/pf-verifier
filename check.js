// Checks one finished Betcoin Originals round from its proof. Runs entirely in your browser (or Node 20+) and makes no
// network requests. The game rules live in originals.js; this file picks the check and judges the answer.
import * as games from './originals.js'
import { sha256Hex } from './verify.js'

const GAMES = {
  'originals-dice': ['Dice', games.verifyOriginalsDiceRound],
  'originals-mines': ['Mines', games.verifyOriginalsMinesRound],
  'originals-chicken': ['Chicken', games.verifyOriginalsHeldRound],
  'originals-stairs': ['Stairs', games.verifyOriginalsHeldRound],
  'originals-doors': ['Doors', games.verifyOriginalsHeldRound],
  'originals-hilo': ['Hi-Lo', games.verifyOriginalsHeldRound],
  'originals-video-poker': ['Video Poker', games.verifyOriginalsHeldRound],
  'originals-three-card-poker': ['Three Card Poker', games.verifyOriginalsThreeCardPokerRound],
  'originals-bj-vegas-strip': ['Blackjack', games.verifyOriginalsBlackjackHand],
  'originals-blackjack': ['Blackjack', games.verifyOriginalsBlackjackHand],
  'originals-roulette': ['Roulette', games.verifyOriginalsRouletteRound],
  'originals-baccarat': ['Baccarat', games.verifyOriginalsBaccaratRound],
  'originals-sic-bo': ['Sic Bo', games.verifyOriginalsSicBoRound],
}

// These games are settled by one draw: the check plays the round again and we compare the two.
const REPLAYED = {
  'originals-limbo': ['Limbo', games.verifyInstantLimboRound],
  'originals-coin': ['Coin', games.verifyInstantCoinRound],
  'originals-wheel': ['Wheel', games.verifyInstantWheelRound],
  'originals-diamonds': ['Diamonds', games.verifyInstantDiamondsRound],
  'originals-plinko': ['Plinko', games.verifyInstantPlinkoRound],
  'originals-keno': ['Keno', games.verifyInstantKenoRound],
}

const BARREL = 'originals-barrel'
const MAX_CHAIN_LENGTH = 100_000

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

export const gameName = (gameId) => gameId === BARREL ? 'Barrel' : (GAMES[gameId] ?? REPLAYED[gameId])?.[0] ?? null

/** Is this a round proof at all? Anything else is refused before a check runs. */
export function isProof(v) {
  return isObject(v) && [v.roundId, v.gameId, v.status, v.serverSeedHash, v.clientSeed].every((x) => typeof x === 'string')
    && (v.serverSeed === null || typeof v.serverSeed === 'string') && Number.isInteger(v.nonce)
}

/** Equal whatever order the keys are in. */
function same(a, b) {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
}

/** "12.34" -> 1234n */
function cents(usd) {
  if (typeof usd !== 'string' || !/^\d+\.\d{2}$/.test(usd)) throw new Error('not an amount')
  return BigInt(usd.replace('.', ''))
}

function replay(proof, check) {
  const { houseEdgeBps, params, stakeUsd } = proof.originals
  const played = check({ serverSeed: proof.serverSeed, clientSeed: proof.clientSeed, nonce: proof.nonce, bet: params.bet, houseEdgeBps })
  const reasons = []
  if (played.multiplierBps !== proof.multiplierBps) reasons.push('the multiplier is not the one these seeds give')
  if (!same(played.result, params.result)) reasons.push('the result is not the one these seeds give')
  const owed = (cents(stakeUsd) * BigInt(played.multiplierBps)) / 10_000n
  if (cents(proof.payoutUsd) !== owed) reasons.push('the payout is not the bet times the multiplier, rounded down to a cent')
  return reasons
}

// Barrel: everyone rides the same wave. Each wave's seed hashes to the seed of the wave before it, all the way back to
// a fingerprint published before the Bitcoin block that is mixed in was mined.
async function barrel(proof) {
  const { crash, barrel: ride } = proof
  if (!isObject(crash) || !isObject(ride)) return ['the proof is incomplete']
  const { position } = crash
  if (!Number.isInteger(position) || position < 0 || position >= MAX_CHAIN_LENGTH) return ['the proof is incomplete']
  const { reasons } = games.verifyBarrelRound({
    ...crash, ...ride, algorithm: proof.algorithm, clientSeed: proof.clientSeed, blockHash: proof.clientSeed, payoutUsd: proof.payoutUsd,
  })
  const all = [...reasons]
  if (crash.chainSeed !== proof.serverSeed) all.push('the seed shown is not the wave\'s seed')
  let link = proof.serverSeed
  for (let i = 0; i <= position; i++) link = await sha256Hex(link)
  if (link !== ride.fingerprint || link !== proof.serverSeedHash) all.push('the seed does not lead back to the published fingerprint')
  return all
}

/** `kind`: verified, failed (with reasons), locked (the seed is not revealed yet) or unsupported. Never throws. */
export async function checkRound(proof) {
  const { gameId, serverSeed } = proof
  if (gameName(gameId) === null || !Object.hasOwn({ ...GAMES, ...REPLAYED, [BARREL]: 1 }, gameId)) return { kind: 'unsupported', reasons: [] }
  if (serverSeed === null) return { kind: 'locked', reasons: [] }
  if (proof.status !== 'settled') return { kind: 'failed', reasons: ['the round is not finished'] }
  try {
    let reasons
    if (gameId === BARREL) reasons = await barrel(proof)
    else if (await sha256Hex(serverSeed) !== proof.serverSeedHash) reasons = ['the server seed does not match its hash']
    else if (Object.hasOwn(REPLAYED, gameId)) reasons = replay(proof, REPLAYED[gameId][1])
    else {
      const result = GAMES[gameId][1](proof)
      reasons = result.ok ? [] : result.reasons.length > 0 ? result.reasons : ['the check failed']
    }
    return reasons.length === 0 ? { kind: 'verified', reasons } : { kind: 'failed', reasons }
  } catch (error) {
    return { kind: 'failed', reasons: [`the proof could not be read (${error instanceof Error ? error.message : error})`] }
  }
}

// ---- what happened, in words ----

const times = (bps) => `${(Math.floor(bps / 100) / 100).toFixed(2)}×`
const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' }
const cards = (list) => list.map((c) => `${c.rank}${SUIT[c.suit]}`).join(' ')
const DIAMONDS = { none: 'No matching gems', pair: 'One pair', twoPair: 'Two pair', three: 'Three of a kind', fullHouse: 'Full house', four: 'Four of a kind', five: 'Five of a kind' }

const RESULT = {
  'originals-dice': (p) => `Rolled ${(Math.floor(p.ticket / 100) / 100).toFixed(2)}, bet on ${p.originals.params.direction} ${(p.originals.params.target / 10_000).toFixed(2)}`,
  'originals-limbo': (p) => `Reached ${(p.originals.params.result.resultHundredths / 100).toFixed(2)}×, target ${(p.originals.params.bet.targetHundredths / 100).toFixed(2)}×`,
  'originals-coin': (p) => `Flipped ${p.originals.params.result.flips.join(', ')}; bet on ${p.originals.params.bet.side}`,
  'originals-wheel': (p) => `Stopped on ${times(p.originals.params.result.multiplierBps)}`,
  'originals-diamonds': (p) => DIAMONDS[p.originals.params.result.class],
  'originals-plinko': (p) => `${p.originals.params.result.rows} rows, ${p.originals.params.result.risk} risk, landed on ${times(p.originals.params.result.multiplierBps)}`,
  'originals-keno': (p) => `Drew ${p.originals.params.result.drawn.join(', ')}; ${p.originals.params.result.hits.length} of ${p.originals.params.result.picks.length} picks hit`,
  'originals-mines': (p) => `${p.mines.mines} mines, ${p.mines.gems} gems found`,
  'originals-roulette': (p) => `${p.table.result.pocket} ${p.table.result.color}`,
  'originals-sic-bo': (p) => `Rolled ${p.table.result.dice.join(', ')}, total ${p.table.result.total}`,
  'originals-three-card-poker': (p) => `You: ${cards(p.threeCardPoker.result.player.cards)}. Dealer: ${cards(p.threeCardPoker.result.dealer.cards)}`,
  [BARREL]: (p) => `The wave closed at ${times(p.crash.bustBps)}`,
}

/** One line on what happened, or null when the game has none. Never throws. */
export function describe(proof) {
  try {
    const text = RESULT[proof.gameId]?.(proof)
    return typeof text === 'string' && !/undefined|NaN/.test(text) ? text : null
  } catch {
    return null
  }
}

/** What the whole round cost and paid, in dollars. Blackjack and Three Card Poker can take more than one bet. */
export function amounts(proof) {
  if (proof.blackjack) return { bet: proof.blackjack.totalStakeUsd, paid: proof.blackjack.totalPayoutUsd }
  if (proof.threeCardPoker) {
    const cents = Object.values(proof.threeCardPoker.result?.legs ?? {}).reduce((sum, leg) => sum + leg.stakeCents, 0)
    return { bet: (cents / 100).toFixed(2), paid: proof.threeCardPoker.totalPayoutUsd }
  }
  return { bet: proof.originals?.stakeUsd ?? proof.crash?.stakeUsd, paid: proof.payoutUsd }
}

// ---- the link: #round=<the proof as JSON, gzipped, base64url> ----

const MAX_LINK = 400_000
const MAX_PROOF = 4_000_000

export async function readLink(value) {
  if (value.length > MAX_LINK) throw new Error('too long')
  const bytes = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    text += decoder.decode(part.value, { stream: true })
    if (text.length > MAX_PROOF) { await reader.cancel(); throw new Error('too long') }
  }
  return JSON.parse(text + decoder.decode())
}
