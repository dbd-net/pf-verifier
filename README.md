# Provably fair verifier

An open-source page for checking happyending.com pack openings and Betcoin Originals rounds:
**https://dbd-net.github.io/pf-verifier/**

It runs entirely in your browser. It makes no network requests, loads no outside scripts, and
values passed in the link ride in the `#fragment`, which browsers never send to a server.
The code for packs is in [`verify.js`](verify.js). The code for Betcoin Originals is in
[`check.js`](check.js) and [`originals.js`](originals.js).

## Betcoin Originals

Open a finished round's proof page on the casino and choose the link to this page. The round travels
inside the link. You can also paste the round's raw proof (JSON) into the page.

Covered: Dice, Mines, Plinko, Limbo, Coin, Keno, Wheel, Diamonds, Hi-Lo, Video Poker, Chicken, Stairs,
Doors, Roulette, Blackjack, Baccarat, Sic Bo, Three Card Poker and Barrel. Slots are checked on the
casino's own proof page.

What it checks:

1. SHA-256 of the revealed server seed equals the server seed hash.
2. The round is played again from the server seed, your client seed and the nonce. The cards, dice,
   mines or multiplier must be the ones in the proof.
3. The payout must be the one the game's rules give for that result.

For Barrel, everyone rides the same wave. Its seed must lead back, hash by hash, to a fingerprint
published before the Bitcoin block that is mixed in was mined.

One thing only you can check: that the server seed hash is the one the game showed you **before** you
played. Note it down, or take a screenshot, before you bet.

`originals.js` is generated from the game engine's own round checks by `scripts/build-originals.mjs`.

## happyending.com packs

1. **The seed was fixed before you played.** SHA-256 of the revealed server seed (hashed as text)
   must equal the server seed hash you were shown before the spin.
2. **The ticket follows from the seeds.** With the server seed as the key, compute
   `HMAC-SHA256("clientSeed:nonce:0")`.
3. Read the output 4 bytes (8 hex characters) at a time as a whole number. Keep the first one
   below 4,294,000,000; your ticket is that number's remainder after dividing by 1,000,000, plus 1.
   (Skipping larger numbers keeps every ticket exactly equally likely. It happens about once in
   4,400 spins. If all 8 numbers in the output are skipped, compute the HMAC again with `:1` at
   the end instead of `:0`, and so on.)
4. Each item in the pack owns a range of tickets. The range your ticket falls in is your item;
   the round's proof page on happyending.com shows that range.

## Check it with any tool

You don't have to trust this page either. With any online SHA-256 and HMAC-SHA256 calculator:

1. SHA-256 the server seed. Compare with the server seed hash.
2. HMAC-SHA256 with the server seed as the key and `clientSeed:nonce:0` as the message.
3. Take the first 8 hex characters of the output and convert them to decimal.
4. If that number is below 4,294,000,000, your ticket is `(number mod 1,000,000) + 1`.
   Otherwise use the next 8 hex characters.

Example: server seed `abc`, client seed `x`, nonce `0` → HMAC output starts `7fbd9e51`
→ 2,143,133,265 → ticket **133,266**.

## Tests

```
node --test
```
