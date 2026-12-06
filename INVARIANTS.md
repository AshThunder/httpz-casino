# HTTPZ Casino — Formal Invariant Verification & Counterexample Audit

> **Scope:** All 10 Solidity smart contracts in `contracts/contracts/` (`ConfidentialChip.sol`, `CasinoVault.sol`, `ConfidentialBlackjack.sol`, `EncryptedMines.sol`, `SealedCrash.sol`, `ConfidentialDice.sol`, `ConfidentialRoulette.sol`, `CarrotInABox.sol`, `LiarsDice.sol`, `HeadsUpHoldem.sol`, plus `interfaces/ICasinoVault.sol`) and the frontend wallet / FHEVM state machine (`SalonWalletProvider.tsx`, `useFhevm.ts`, and `frontend/src/games/*.tsx`).
>
> **Methodology:** Every implicit security, arithmetic, confidentiality (ACL), solvency, game-rule, and state-machine invariant is either **formally proven** (by induction, algebraic bound, or exhaustive branch analysis citing exact line numbers) or **refuted with a concrete counterexample** (exact inputs, state trace, quantitative impact, and mitigation).

---

## Executive Summary & Master Invariant Table

Out of **25 formal invariants** extracted across the protocol and frontend:
- **10 Proven** (hold unconditionally under the FHEVM & ERC-7984 execution model)
- **15 Counterexamples Found** (**4 Critical**, **6 High**, **4 Medium**, **1 Low**)

| ID | Invariant Class | Target | Status | Severity | Summary |
|---|---|---|---|---|---|
| **INV-1.1** | Arithmetic (`euint64`) | `EncryptedMines.sol:217` | **Counterexample Found** | **High** | `K=5, safeClicks=20` (`multBps = 525,987,000`) wraps `euint64` for any bet `>= 35,070.722421 cCHIP` (36 faucet claims!), collapsing a `1.84B cCHIP` win to `0.034497 cCHIP`. |
| **INV-1.2** | Arithmetic (`euint64`) | All 7 other games | **Counterexample Found** | **Medium** | No on-chain max-bet cap; unchecked `FHE.mul`/`FHE.add` wraps `mod 2^64` above exact per-game thresholds (table in §1.2). |
| **INV-2.1** | ACL Isolation | `ConfidentialBlackjack.sol:171-173` | **Proven** | — | Dealer hole card, initial total, and soft-Ace count are strictly `FHE.allowThis`-only until `stand()`. |
| **INV-2.2** | ACL Isolation | `EncryptedMines.sol:160,196` | **Proven** | — | Full 25-bit `mineMask` is `FHE.allowThis`-only until `cashout()`; `revealTile()` leaks only 1 bit (`hitMine`). |
| **INV-2.3** | ACL Isolation | `CarrotInABox.sol:122,134,184` | **Proven** | — | `carrotInBoxA` is strictly isolated from Player 2 (PvP) and Player 1 (Solo) until `decideSwap()`. |
| **INV-2.4** | ACL Isolation | `LiarsDice.sol:428-432` | **Proven** | — | P1 and P2 dice cups are mutually isolated; Bot cup is `FHE.allowThis`-only until `callLiar()`. |
| **INV-2.5** | ACL Isolation | `HeadsUpHoldem.sol:314-336,631-697` | **Proven** | — | Progressive street reveal and **unconditional Fold Privacy**: folded hole cards can never be decrypted. |
| **INV-2.6** | ACL Isolation | `CasinoVault.sol:144-177` & `CasinoACL` | **Counterexample Found** | **Medium** | `allowTransient` does not leak, **but** permanent `FHE.allow(h, actor)` persists after `revokeSessionKey()`; also PvP `join*/raise/call` omit opponent's active session key on updated `pot`. |
| **INV-3.1** | Solvency (House) | All 8 games (Solo/House) | **Proven** | — | Insufficient balance yields `actualBet = 0` via ERC-7984, and every house payout is linear in `actualBet`, guaranteeing `payout == 0`. |
| **INV-3.2** | Solvency (PvP) | `CarrotInABox:177`, `LiarsDice:186`, `HeadsUpHoldem:185,221,291` | **Counterexample Found** | **Critical** | **Silent-Zero PvP Free-Roll:** Underfunded Player 2 joins/calls with `0 cCHIP`, `escrowFromPlayer` silently transfers `0`, and P2 plays risk-free for P1's entire escrowed stake/pot. |
| **INV-3.3** | Escrow Liveness | `CarrotInABox`, `LiarsDice`, `HeadsUpHoldem` | **Counterexample Found** | **High** | **Permanent Escrow Lockup:** Zero timeouts or forfeit hatches exist once Player 2 joins; either player ghosting on their turn locks both stakes forever. |
| **INV-3.4** | Vault Solvency | `CasinoVault.sol:153-196` | **Counterexample Found** | **High** | **Commingled Bankroll & Silent-Zero Payout:** `creditPlayer`/`payoutFromEscrow` silently pay `0` if `balanceOf(vault) < payout`; house losses or `withdrawHouseLiquidity` can drain PvP escrows. |
| **INV-4.1** | Game Rules (BJ) | `ConfidentialBlackjack.sol:398-418` | **Proven** | — | Inductive proof that `softAces ∈ {0, 1}` always holds and a single `-10` downgrade suffices; busted hands freeze on subsequent `hit()`. |
| **INV-4.2** | Game Rules (BJ) | `ConfidentialBlackjack.sol:254-266` | **Counterexample Found** | **Medium** | 3-draw unrolled dealer loop fails `dealerTotal >= 17` on `[2,2,2,2,2] = 10` (`P = 0.4452%` of all hands). |
| **INV-4.3** | Game Rules (Mines) | `EncryptedMines.sol:127-146` | **Proven** | — | Inductive proof that cyclic linear probing sets exact `popcount(mineMask) == K` within bits `0..24` for `K ∈ {1, 3, 5}`. |
| **INV-4.4** | Fairness (Mines) | `EncryptedMines.sol:131-143` | **Counterexample Found** | **Medium** | Two biases: (a) `+41.44%` adjacent-tile clustering for `K=3` from linear probing, and (b) `+10.0%` modulo bias on tiles `0..5` from `randEuint8() % 25` (`256 = 10×25 + 6`). |
| **INV-4.5** | Fairness (Crash) | `SealedCrash.sol:199-213` | **Counterexample Found** | **Critical** | **+16.04% Player Edge:** Docstring claims `~3% house edge`, but 7 of 8 tiers are `+EV` for the player (`targetBps = 600` yields `EV = 1.16043` exact / `1.17000` ideal). |
| **INV-4.6** | Fairness (Dice) | `ConfidentialDice.sol:212-221` | **Counterexample Found** | **High** | **+2.60% Player Edge:** `target = 95, rollOver = false` (`winChance = 95`) maps to `mult = 1.08x`, yielding `EV = 1.0260` (positive EV for `winChance ∈ {93, 94, 95}`). |
| **INV-4.7** | Fairness (LiarsDice) | `LiarsDice.sol:441-466` | **Counterexample Found** | **Critical** | **99.76% Solo Win Exploit:** Opening with `placeBid(matchId, 5, 6)` forces Bot to counter-bid `6x` blindly; calling `callLiar` next turn wins `99.7562%` of games (`EV = 1.9951x`). |
| **INV-4.8** | Game Rules (Hold'em) | `HeadsUpHoldem.sol:440-542,724-737` | **Proven** (with caveat) | **Low** (caveat) | `evaluate7Cards` is exact on all distinct 7-card hands (incl. wheel straight `A-2-3-4-5`, 3-pair, quad+trip, two-trip full house); standalone public call lacks `cnt <= 4` duplicate guard. |
| **INV-4.9** | Fairness (Hold'em) | `HeadsUpHoldem.sol:631-654,710-722` | **Counterexample Found** | **High** | **51.97% Collision Mutation:** 9 cards are drawn with replacement and deduplicated only at `settleShowdown()`, silently mutating players' hole cards *after* betting ends. |
| **INV-5.1** | State Machine | All 8 game contracts | **Proven** | — | Every `reveal*`, `settle*`, `stand`, `cashout`, `fold`, and `cancel*` enforces strict single-use state transitions; KMS proofs bind to immutable handle lists. |
| **INV-5.2** | Access Control | `CasinoVault.sol:57-98` | **Proven** | — | Session keys cannot call `revokeSessionKey()` (checks `msg.sender` directly) and cannot escalate via transitive sub-sessions (single-hop `resolveActor`). |
| **INV-5.3** | Session Lifecycle | `CasinoVault.sol:70-71` | **Counterexample Found** | **Medium** | Re-registering a new session key `S2` overwrites `_activeSessionKey[owner]` without deleting `_sessions[S1]`, leaving `S1` silently active until expiry. |
| **INV-5.4** | Frontend FHEVM | `useFhevm.ts`, `SalonWalletProvider.tsx`, `games/*.tsx` | **Counterexample Found** | **Critical** | 4 live-chain breakages: (a) session-key ZKPoK `userAddress` mismatch, (b) unbatched multi-input `inputProof` in Crash/Dice/Roulette, (c) unscaled `BigInt(bet)` (`10^6`x) in Blackjack/Mines, (d) funded-guest SDK simulation deadlock. |

---

## 1. Arithmetic & Modular Wraparound Invariants (`euint64` / `euint32` / `euint16` / `euint8`)

In Zama FHEVM, all homomorphic arithmetic (`FHE.add`, `FHE.sub`, `FHE.mul`) executes **unchecked modulo $2^N$** (`euint64` wraps modulo $2^{64} = 18{,}446{,}744{,}073{,}709{,}551{,}616$). Because `ConfidentialChip` uses 6 decimals ($1\text{ cCHIP} = 10^6\text{ base units}$) and `claimFaucet()` mints $1{,}000\text{ cCHIP} = 10^9\text{ base units}$ with **no rate limit or supply cap** (`ConfidentialChip.sol:34-38`), any intermediate multiplication `FHE.mul(actualBet, mult)` before `FHE.div(..., DENOM)` must satisfy:
$$\text{actualBet} \cdot M_{\max} \le 2^{64} - 1 \iff \text{actualBet} \le \left\lfloor \frac{2^{64} - 1}{M_{\max}} \right\rfloor.$$

### INV-1.1 — `EncryptedMines` `euint64` Payout Wraparound (**Counterexample Found — High**)

- **Location:** `EncryptedMines.sol:216-217`, `getMultiplierBps()` at `L260-278`.
- **Formula:**
  ```solidity
  uint64 multiplierBps = getMultiplierBps(g.mineCount, g.safeClicks);
  euint64 winPayout = FHE.div(FHE.mul(g.bet, multiplierBps), BPS_DENOMINATOR);
  ```
- **Exact Maximum Multiplier:** For `mineCount = 5` and `safeClicks = 20` (clearing all 20 safe tiles):
  $$\text{multiplierBps}(5, 20) = \left\lfloor 9{,}900 \cdot \binom{25}{5} \right\rfloor = 9{,}900 \times 53{,}130 = 525{,}987{,}000 \quad (52{,}598.70\times).$$
- **Exact Safe Max-Bet Bound:**
  $$\text{maxSafeBet}_{\text{Mines}(5,20)} = \left\lfloor \frac{2^{64} - 1}{525{,}987{,}000} \right\rfloor = 35{,}070{,}722{,}420\text{ base units} = \mathbf{35{,}070.722420\text{ cCHIP}}.$$
- **Concrete Counterexample:**
  1. Player calls `ConfidentialChip.claimFaucet()` 36 times $\implies$ balance $= 36{,}000\text{ cCHIP}$.
  2. Player calls `EncryptedMines.startGame(5, enc(35_070_722_421), proof)` (wagering `35,070.722421 cCHIP`).
  3. Player reveals all 20 safe tiles (`safeClicks = 20`, `isAlive = true`) and calls `cashout(gameId)`.
  4. On-chain:
     - True product: $35{,}070{,}722{,}421 \times 525{,}987{,}000 = 18{,}446{,}744{,}074{,}054{,}521{,}620$.
     - Wrapped `euint64`: $18{,}446{,}744{,}074{,}054{,}521{,}620 \bmod 2^{64} = 344{,}970{,}004$.
     - Divided by `BPS_DENOMINATOR = 10_000`: $\lfloor 344{,}970{,}004 / 10{,}000 \rfloor = \mathbf{34{,}497\text{ base units}} = \mathbf{0.034497\text{ cCHIP}}$.
  5. **Impact:** Instead of winning `1,844,674,407.405452 cCHIP`, the player receives **`0.034497 cCHIP`** (a 99.999999998% loss of winnings). Similarly, for `K=3, s=22` (`multiplierBps = 22,770,000`), wraparound triggers at `810,133.687910 cCHIP`.

### INV-1.2 — Exact `euint64` Safe Max-Bet Bounds Across All 8 Games (**Counterexample Found — Medium**)

None of the 8 game contracts clamp `actualBet` to a safe maximum before `FHE.mul` or `FHE.add`. Exact safe bounds (where `actualBet > maxSafeBet` triggers modular wraparound `mod 2^64`):

| Contract | Line(s) | Unchecked Operation | Max Factor $M_{\max}$ | Exact `maxSafeBet` (base units) | `maxSafeBet` (cCHIP) |
|---|---|---|---|---|---|
| `EncryptedMines` (`K=5, s=20`) | `L217` | `FHE.mul(g.bet, 525_987_000)` | `525,987,000` | `35,070,722,420` | `35,070.722420` |
| `EncryptedMines` (`K=3, s=22`) | `L217` | `FHE.mul(g.bet, 22_770_000)` | `22,770,000` | `810,133,687,909` | `810,133.687909` |
| `EncryptedMines` (`K=1, s=24`) | `L217` | `FHE.mul(g.bet, 247_500)` | `247,500` | `74,532,299,287,715` | `74,532,299.287715` |
| `SealedCrash` (`20.00x`) | `L92` | `FHE.mul(actualBet, 2000)` | `2,000` | `9,223,372,036,854,775` | `9,223,372,036.854775` |
| `ConfidentialDice` (`9.80x`) | `L104` | `FHE.mul(actualBet, 980)` | `980` | `18,823,208,238,479,134` | `18,823,208,238.479134` |
| `ConfidentialRoulette` (`36x`) | `L120` | `FHE.mul(actualBet, 36)` | `36` | `512,409,557,603,043,100` | `512,409,557,603.043100` |
| `ConfidentialBlackjack` (`3:2`) | `L304` | `FHE.mul(bet, 5)` | `5` | `3,689,348,814,741,910,323` | `3,689,348,814,741.910323` |
| `CarrotInABox` / `LiarsDice` | `L114,179` / `L125,188` | `FHE.add(stake, matched)` | `2` | `9,223,372,036,854,775,807` | `9,223,372,036,854.775807` |
| `HeadsUpHoldem` (4 streets) | `L127,187,223,281,292` | `FHE.add(t.pot, paid)` | Cumulative sum | $\sum \text{antes} + \sum \text{raises} \le 2^{64}-1$ | Cumulative pot `< 1.844e13` |

- **Sub-64-bit Arithmetic Audit (Proven Safe):**
  - `ConfidentialBlackjack._addCard` (`L398-418`): `total <= 30`, `cardVal <= 11`, so `sum <= 41 < 255` (`euint8` never wraps).
  - `LiarsDice._executeLiarCheck` (`L470-478`): `count <= 10 < 255` (`euint8` never wraps).
  - `EncryptedMines` (`L132-145`): `bit = 1 << idx` with `idx ∈ [0, 24]`, wrapped at `TOP_TILE_BIT = 1 << 24` (`euint32` never shifts past bit 24).
  - `ConfidentialRoulette._evaluateMultiplier` (`L227`): `pocket ∈ [0, 36]`, `FHE.shl(1, pocket)` fits in `euint64` (`36 < 64`, never wraps).
- **Mitigation:** Enforce an explicit homomorphic bet cap `MAX_BET` in each game before debiting: `euint64 cappedBet = FHE.min(rawBet, FHE.asEuint64(MAX_BET))`, where `MAX_BET <= type(uint64).max / M_max` (e.g., `MAX_BET = 10_000 * 1e6` for `EncryptedMines`).

---

## 2. Confidentiality / Non-Interference (ACL Isolation) Invariants

### INV-2.1 — `ConfidentialBlackjack` Dealer Hole Card Isolation (**Proven**)

- **Claim:** Prior to `stand(gameId)`, no address other than `address(this)` holds ACL permission on `dealerCards[1]`, `dealerInitialTotal`, `dealerTotal`, or `dealerSoftAces`.
- **Proof:**
  1. In `deal()` (`ConfidentialBlackjack.sol:140,155-159`), `dHoleCard`, `dTotal`, and `dSoft` are created fresh from `FHE.randEuint16()`.
  2. At `L171-173`, ONLY `FHE.allowThis(dHoleCard)`, `FHE.allowThis(dTotal)`, and `FHE.allowThis(dSoft)` are invoked. Neither `FHE.allow(..., owner)`, `FHE.allow(..., actor)`, nor `FHE.makePubliclyDecryptable(...)` is called.
  3. Although `GameDealt` (`L175`) emits `dHoleCard`, an emitted `euint8` is merely its opaque `bytes32` handle; Zama KMS enforces on-chain ACL verification before returning any decryption share.
  4. `hit()` (`L183-211`) never reads or grants ACL on any dealer handle.
  5. Only `stand()` (`L240-243,265`) calls `FHE.makePubliclyDecryptable` on `dealerCards[1..4]`, `dTotal`, `playerTotal`, and `outcome`, and only after transitioning `g.state = GameState.Settled` (`L225`). $\square$

### INV-2.2 — `EncryptedMines` Minefield Bitmask Isolation (**Proven**)

- **Claim:** Prior to `cashout(gameId)`, no address other than `address(this)` can decrypt `mineMask`; each `revealTile(gameId, tileIdx)` reveals strictly the single bit `(mineMask >> tileIdx) & 1`.
- **Proof:**
  1. `startGame()` (`EncryptedMines.sol:160`) calls ONLY `FHE.allowThis(mineMask)`.
  2. `revealTile()` (`L190-197`) computes `hitMine = FHE.ne(FHE.and(g.mineMask, tileBit), 0)` and grants `CasinoACL.allowThisAndActors` strictly on `hitMine` and `updatedAlive` (which is a deterministic function of previously revealed bits `hitMine_1, ..., hitMine_k`). `g.mineMask` is never granted external ACL.
  3. Only `cashout()` (`L225-226`) marks `g.mineMask` and `g.isAlive` publicly decryptable after setting `g.state = GameState.Settled` (`L214`). $\square$

### INV-2.3 — `CarrotInABox` Asymmetric Peeker Isolation (**Proven**)

- **Claim:** Before `decideSwap()`, Player 2 (PvP) and Player 1 (Solo) cannot decrypt `carrotInBoxA`.
- **Proof:**
  1. Solo mode (`CarrotInABox.sol:122`): `FHE.allowThis(carrot)` only.
  2. PvP mode (`L134`): `CasinoACL.allowThisAndActors(carrot, owner, actor)` grants ACL strictly to Player 1 (`owner`, `actor`) and `address(this)`.
  3. `joinRoom()` (`L167-190`) enforces `owner != room.player1` (`L174`) and never calls `FHE.allow` on `room.carrotInBoxA`.
  4. Only `decideSwap()` (`L209`) calls `FHE.makePubliclyDecryptable(room.carrotInBoxA)` after locking `room.swapped` and `room.state = RoomState.ReadyToSettle`. $\square$

### INV-2.4 — `LiarsDice` Cup Isolation (**Proven**)

- **Claim:** Before `callLiar()`, Player 1 cannot decrypt `p2Dice`, Player 2 cannot decrypt `p1Dice`, and in Solo mode Player 1 cannot decrypt Bot's `p2Dice`.
- **Proof:**
  1. `_rollCup` (`LiarsDice.sol:419-434`) calls `CasinoACL.allowThisAndActors(die, owner, actor)` when `allowPlayer == true` and `FHE.allowThis(die)` only when `allowPlayer == false`.
  2. `createMatch()` calls `_rollCup(m.p1Dice, owner, actor, true)` (`L120`), and in Solo mode `_rollCup(m.p2Dice, address(0), address(0), false)` (`L133`).
  3. `joinMatch()` enforces `owner != m.player1` (`L183`) and calls `_rollCup(m.p2Dice, owner, actor, true)` (`L194`).
  4. Only `_executeLiarCheck()` (`L491-496`) calls `FHE.makePubliclyDecryptable` on all 10 dice, after transitioning `m.state = MatchState.ReadyToSettle` (`L488`). $\square$

### INV-2.5 — `HeadsUpHoldem` Progressive Street Reveal & Unconditional Fold Privacy (**Proven**)

- **Claim:** (a) Hole cards are isolated to their owners; (b) community board cards remain hidden until their respective street; (c) if any player calls `fold()`, neither player's hole cards can *ever* be publicly decrypted.
- **Proof:**
  1. `_dealCards` (`HeadsUpHoldem.sol:631-646`) isolates `p1Hole` to P1 (`L122`) and `p2Hole` to P2 (`L193`, or contract-only in Solo `L135`). `_dealBoard` (`L648-654`) grants `FHE.allowThis` only.
  2. `_advanceStreet()` (`L656-697`) reveals `board[0..2]` on `PreFlop -> Flop`, `board[3]` on `Flop -> Turn`, `board[4]` on `Turn -> River`, and `p1Hole[0..1], p2Hole[0..1]` **only** on `River -> Showdown` (`L678-681`).
  3. `fold()` (`L314-336`) immediately sets `t.street = Street.Settled` (`L321`) without calling `FHE.makePubliclyDecryptable` on any handle.
  4. From `Street.Settled`, `_requireActiveBettingStreet` (`L806-815`) reverts all calls to `checkOrCall`, `raise`, and `fold`, and `settleShowdown` (`L351`) requires `t.street == Street.Showdown`. Hence no reachable state transition from a folded table ever invokes `FHE.makePubliclyDecryptable` on hole cards. **Fold privacy holds unconditionally.** $\square$

### INV-2.6 — `CasinoVault` `allowTransient` & Post-Revocation Session ACL (**Counterexample Found — Medium**)

- **`allowTransient` Non-Leakage (Proven):** In `CasinoVault.sol:144-177`, every `debitPlayer`, `creditPlayer`, `escrowFromPlayer`, and `payoutFromEscrow` uses strictly `FHE.allowTransient(amount, address(cChip))` and `FHE.allowTransient(transferred, msg.sender)`. Transient ACLs expire at the end of the EVM transaction and are never granted to arbitrary external callers.
- **Counterexample A (Permanent Historical ACL After Session Revocation):**
  - `CasinoACL.allowActorAndOwner` (`ICasinoVault.sol:23-56`) calls **persistent** `FHE.allow(handle, actor)` on every bet, card, die, and payout.
  - Because Zama FHEVM's on-chain ACL has no `FHE.revoke()`, calling `CasinoVault.revokeSessionKey(sessionKey)` (`L77-89`) blocks *future* transactions from `sessionKey` but **cannot revoke** `sessionKey`'s ability to `userDecrypt` all historical handles (wagers, hands, payouts) it was ever allowed on.
- **Counterexample B (PvP Opponent Session-Key ACL Omission):**
  - In `CarrotInABox.joinRoom` (`L181`), `LiarsDice.joinMatch` (`L190`), `HeadsUpHoldem.joinTable` (`L189`), `checkOrCall` (`L225,228`), and `raise` (`L296-297`), the newly computed `totalPot` / `newPot` handle is granted `FHE.allow(totalPot, player1)` (primary EOA only), **omitting** `vault.activeSessionKey(player1)`. If Player 1 is playing via a session key, their browser cannot `userDecrypt` the updated pot without a MetaMask popup.

---

## 3. Solvency, Conservation & Escrow Liveness Invariants

### INV-3.1 — House-Game Zero-Bet Safety (`actualBet == 0 => payout == 0`) (**Proven**)

- **Claim:** In all 8 games (house/solo modes), if a player submits `rawBet > balanceOf(owner)`, `ERC7984.confidentialTransferFrom` silently transfers `actualBet = 0`, and the resulting `payout` is strictly `0`.
- **Proof:** Every house/solo game uses the returned `actualBet` / `transferred` handle from `vault.debitPlayer(owner, rawBet)` (never `rawBet`) and computes `payout` via strictly homogeneous linear operations with zero additive constant:
  - `ConfidentialBlackjack.sol:301-304`: `0`, `bet`, `bet * 2`, `(bet * 5) / 2` $\implies 0$ when `bet == 0`.
  - `EncryptedMines.sol:217-218`: `(g.bet * multiplierBps) / 10000` $\implies 0$ when `g.bet == 0`.
  - `SealedCrash.sol:91-95`: `(actualBet * targetBps) / 100` $\implies 0$ when `actualBet == 0`.
  - `ConfidentialDice.sol:103-107`: `(actualBet * multBps) / 100` $\implies 0$ when `actualBet == 0`.
  - `ConfidentialRoulette.sol:120`: `actualBet * mult` $\implies 0$ when `actualBet == 0`.
  - `CarrotInABox.sol:114`, `LiarsDice.sol:125`, `HeadsUpHoldem.sol:127,281`: `transferred + transferred` $\implies 0$ when `transferred == 0`. $\square$

### INV-3.2 — PvP Silent-Zero Free-Roll Exploit (**Counterexample Found — Critical**)

- **Invariant Violated:** *"In a 2-player PvP match, both players must stake equal `cCHIP` before contesting the pot; an underfunded player cannot win Player 1's escrowed funds."*
- **Affected Contracts:**
  - `CarrotInABox.sol:176-179` (`joinRoom`)
  - `LiarsDice.sol:185-188` (`joinMatch`)
  - `HeadsUpHoldem.sol:184-187` (`joinTable`), `L218-223` (`checkOrCall`), `L291-302` (`raise`)
- **Concrete Counterexample (`CarrotInABox` — identical in `LiarsDice` & `HeadsUpHoldem`):**
  1. Alice (`player1`) holds `1,000 cCHIP` and calls `createRoom(enc(1000e6), proof, false)`. `vault.escrowFromPlayer` transfers `1,000 cCHIP` from Alice to `CasinoVault`. `room.stake = Enc(1000e6)`.
  2. Mallory (`player2`) holds **`0 cCHIP`** (has approved `CasinoVault` as ERC-7984 operator) and calls `joinRoom(roomId)`.
  3. `vault.escrowFromPlayer(Mallory, room.stake)` calls `cChip.confidentialTransferFrom(Mallory, vault, Enc(1000e6))`. Per ERC-7984 semantics, insufficient balance **does not revert** — it silently transfers **`matched = Enc(0)`**.
  4. `totalPot = FHE.add(room.stake, matched) = Enc(1000e6) + Enc(0) = Enc(1000e6)`.
  5. Mallory calls `decideSwap(roomId, true)` and settles.
     - With 50% probability Mallory wins and receives **`1,000 cCHIP`** (Alice's entire stake) having risked **`0 cCHIP`**.
     - With 50% probability Alice wins and receives only her own `1,000 cCHIP` back (`+0` profit).
  6. In `HeadsUpHoldem.checkOrCall` (`L218-223`), Mallory can also call an arbitrarily large raise from Alice with `0 cCHIP` (`paid = 0`) and reach Showdown for free!
- **Impact:** Unlimited risk-free extraction of honest players' PvP stakes across all three PvP games.
- **Mitigation:** Do not blindly add `matched` to `pot`. Either:
  1. Use **plaintext stakes** for PvP escrow matching (or a two-phase encrypted balance check via KMS proof of `FHE.eq(matched, stake)` before transitioning to `Active`), OR
  2. Track `p1Escrowed` and `p2Escrowed` separately and pay out `FHE.select(FHE.eq(p2Escrowed, p1Escrowed), winnerPot, refundEach)` homomorphically so an underfunded joiner can never win `p1Escrowed`!

### INV-3.3 — PvP Permanent Escrow Lockup / Ghosting Griefing (**Counterexample Found — High**)

- **Invariant Violated:** *"Escrowed player funds in PvP games must always be recoverable within a bounded time even if the counterparty stops responding."*
- **Affected Contracts:** `CarrotInABox.sol`, `LiarsDice.sol`, `HeadsUpHoldem.sol`.
- **Concrete Counterexample:**
  1. **CarrotInABox:** Alice creates room (`1,000 cCHIP`), Bob calls `joinRoom(1)`. State transitions to `RoomState.WaitingForDecision` (`L187`). `cancelRoom` (`L149`) now reverts with `InvalidRoomState`. Only `player2` (Bob) can call `decideSwap` (`L203-204`). `Room` stores **no timestamp** (`L35-46`) and has **no timeout/forfeit function**. If Bob never calls `decideSwap`, Alice's `1,000 cCHIP` is **permanently locked in `CasinoVault`**.
  2. **LiarsDice:** Alice creates match, Bob joins (`MatchState.Active`, `L199`). Alice places bid `(1, 1)`; `currentTurn` becomes Bob (`L239`). `Match` stores **no timestamp** (`L36-58`) and has **no timeout/forfeit function**. If Bob never calls `placeBid` or `callLiar`, both stakes are **permanently locked**.
  3. **HeadsUpHoldem:** Alice creates table, Bob joins (`Street.PreFlop`, `L199`). On any street where `currentTurn == Bob` (including after Alice raises), if Bob ghosts forever, `Table` has **no timestamp** (`L41-63`) and **no timeout/forfeit function** — the entire escrowed pot is **permanently locked**.
- **Mitigation:** Record `uint64 lastActionAt = uint64(block.timestamp)` on every state transition and add `claimTimeoutWin(id)` callable by the non-stalling player after `block.timestamp > lastActionAt + TURN_TIMEOUT` (e.g., 15 minutes).

### INV-3.4 — `CasinoVault` Commingled Bankroll & Silent-Zero Insolvency (**Counterexample Found — High**)

- **Location:** `CasinoVault.sol:144-196`.
- **Counterexample:**
  1. `CasinoVault` holds both the **house bankroll** and all **PvP escrowed stakes** in a single ERC-7984 balance (`cChip.confidentialBalanceOf(address(vault))`).
  2. Suppose `vault` holds `10,000 cCHIP` (e.g., `8,000` house liquidity + `2,000` PvP escrow from Alice & Bob).
  3. Case A (Whale Win): Charlie wins `15,000 cCHIP` in `EncryptedMines`. `vault.creditPlayer(Charlie, Enc(15000e6))` (`L156`) calls `cChip.confidentialTransfer(Charlie, Enc(15000e6))`. Because `10,000 < 15,000`, ERC-7984 **does not revert** — it silently transfers **`0 cCHIP`** to Charlie! `EncryptedMines` sets `g.state = GameState.Settled` (`L214`) and `g.payout = Enc(0)`. Charlie's `15,000 cCHIP` win is permanently lost.
  4. Case B (Escrow Raiding): Charlie wins `9,000 cCHIP` in `SealedCrash` (or owner calls `withdrawHouseLiquidity(treasury, 9000e6)` at `L188`), leaving `1,000 cCHIP` in `vault`. When Alice wins her `2,000 cCHIP` PvP pot, `vault.payoutFromEscrow(Alice, Enc(2000e6))` (`L174`) silently transfers **`0 cCHIP`**!
- **Mitigation:** Separate PvP escrow into a dedicated `PvPEscrowVault` contract (cannot be touched by house payouts or `withdrawHouseLiquidity`), and cap house max-payout per round via `MAX_BET` so a single win cannot exceed a safe fraction of house liquidity.

---

## 4. Game-Rule & Statistical Fairness Invariants

### INV-4.1 — `ConfidentialBlackjack` Branchless Soft-Ace & Bust-Freeze Invariants (**Proven**)

- **Claim:** In `ConfidentialBlackjack._addCard` (`L398-418`), `softAces ∈ {0, 1}` is an inductive invariant, and whenever `total <= 21` before a draw, a single `-10` downgrade suffices to keep a non-busting hand `<= 21`. Furthermore, once `playerBust == true`, subsequent `hit()` calls cannot alter `playerTotal` or un-bust the hand.
- **Proof:**
  - *Base case:* `total = 0, softAces = 0 ∈ {0, 1}`.
  - *Inductive step:* Assume `softAces_k ∈ {0, 1}` and `total_k <= 21` (if `total_k > 21`, `hit()` freezes state at `L194-195`).
    - If `card` is an Ace (`rank == 0`): `addAsEleven = (total_k <= 10)`.
      - If `total_k <= 10`, then `softAces_k` MUST be `0` (a soft Ace alone contributes `11 > 10`). Thus `nextSoft = 0 + 1 = 1`, `sum = total_k + 11 <= 21`, `downgrade = false`, `newSoftAces = 1 ∈ {0, 1}`.
      - If `total_k > 10`, `addAsEleven = false`, `cardVal = 1`, `nextSoft = softAces_k ∈ {0, 1}`. If `sum = total_k + 1 > 21` (i.e., `total_k == 21`) and `nextSoft == 1`, `downgrade = true` gives `newTotal = 12 <= 21`, `newSoftAces = 0 ∈ {0, 1}`.
    - If `card` is non-Ace (`cardVal ∈ [2, 10]`): `nextSoft = softAces_k ∈ {0, 1}`. If `sum = total_k + cardVal > 21` and `nextSoft == 1`, then `sum <= 21 + 10 = 31`, so `newTotal = sum - 10 <= 21` and `newSoftAces = 0 ∈ {0, 1}`.
  - *Bust-Freeze:* At `L194-196`, `updatedTotal = FHE.select(g.playerBust, g.playerTotal, candidateTotal)`. Once `g.playerBust == true` (`g.playerTotal > 21`), `updatedTotal == g.playerTotal > 21`, so `updatedBust` remains `true` for all future hits. $\square$

### INV-4.2 — `ConfidentialBlackjack` Dealer Stands on `< 17` (**Counterexample Found — Medium**)

- **Invariant Violated:** *"Standard Blackjack dealer rule: dealer hits until `dealerTotal >= 17`."*
- **Location:** `ConfidentialBlackjack.sol:253-266` (`_playDealerHand`).
- **Counterexample:** `_playDealerHand` unrolls exactly **3** conditional draws (`for (uint8 i = 0; i < 3; i++)`), capping the dealer at 5 cards total.
  - Because `_drawCard()` (`L391`) draws with replacement (`randEuint16() % 52`), suppose the dealer draws `[2♣, 2♦, 2♥, 2♠, 2♣]` (indices `[1, 14, 27, 40, 1]`).
  - Trace: `dTotal` progresses `2 -> 4 -> 6 -> 8 -> 10`. After `i = 2`, the loop exits with **`dealerTotal = 10 < 17`**!
  - If the player stood on `12`, the player wins against a dealer who illegally stood on `10`.
- **Exact Frequency:** Over all i.i.d. 5-card dealer sequences, the exact probability that the dealer finishes with `dealerTotal < 17` is **`0.4452%`** (~1 in 225 hands).
- **Mitigation:** Increase unrolled draws from 3 to 5 (7 cards total, reducing `P(dealer < 17)` to `< 0.004%`) or document the 5-card Charlie / 5-card dealer cap explicitly in the rules.

### INV-4.3 — `EncryptedMines` Exact Mine Count (`popcount(mineMask) == K`) (**Proven**)

- **Claim:** For every `mineCount ∈ {1, 3, 5}`, `startGame()` produces `mineMask < 2^25` with exact Hamming weight `popcount(mineMask) == mineCount`.
- **Proof by Induction on `i ∈ {0, ..., mineCount}`:**
  - *Base case (`i = 0`):* `mineMask_0 = 0`, `popcount(mineMask_0) = 0`, `mineMask_0 < 2^25`.
  - *Inductive step:* Assume `popcount(mineMask_i) = i < 25` and `mineMask_i < 2^25`.
    1. `idx = FHE.rem(FHE.randEuint8(), 25) ∈ [0, 24]`, so `bit_0 = 1 << idx` is a single-bit mask in `[0, 24]`.
    2. In the inner loop (`p = 0 .. i - 1`, `L135-143`), `nextBit` cyclically rotates `bit` left by 1 modulo 25 (`TOP_TILE_BIT = 1 << 24` wraps to `one = 1`).
    3. Because `popcount(mineMask_i) = i`, any contiguous cyclic run of set bits starting at `idx` has length $L \le i$.
    4. For `p = 0 .. L - 1`, `collides` is `true` and `bit` advances by 1; at `p = L` (if `L < i`), `bit` lands on an empty bit where `collides == false`, and `FHE.select(collides, nextBit, bit)` keeps `bit` fixed for all remaining iterations `p = L .. i - 1`. (If `L == i`, the `i`-th step places `bit` on the empty bit immediately after the run.)
    5. Hence after `i` probes, `bit` is a single bit in `[0, 24]` disjoint from `mineMask_i`, so `mineMask_{i+1} = mineMask_i | bit` has `popcount(mineMask_{i+1}) = i + 1` and `mineMask_{i+1} < 2^25`.
  - By induction, `popcount(mineMask_K) == K`. $\square$

### INV-4.4 — `EncryptedMines` Uniformity Violation (Clustering & Modulo Bias) (**Counterexample Found — Medium**)

- **Invariant Violated:** *"All $\binom{25}{K}$ mine placements are equally likely."*
- **Location:** `EncryptedMines.sol:131-145`.
- **Counterexample 1 (Linear-Probing Primary Clustering):**
  - Even with a perfectly uniform `idx ∈ [0, 24]`, when Mine 2 collides with Mine 1 at `idx`, linear probing places Mine 2 at `(idx + 1) % 25`.
  - Exact computation for `K = 3`:
    - Uniform $\binom{25}{3}$ pair probability: $P_{\text{ideal}}(\text{tile } 0 \land \text{tile } 1) = \frac{3 \times 2}{25 \times 24} = 0.010000$.
    - Actual linear-probing pair probability: $P_{\text{actual}}(\text{tile } 0 \land \text{tile } 1) = \mathbf{0.014144}$ (**+41.44% clustering bias**), while distant pair `(0, 12)` drops to `0.009600` (`-4.0%`).
- **Counterexample 2 (8-bit Modulo Bias on `randEuint8() % 25`):**
  - At `L131`, `FHE.rem(FHE.randEuint8(), 25)` reduces a uniform `uint8` (`0..255`) modulo `25`. Since $256 = 10 \times 25 + 6$:
    - Tiles `0..5` (A1–A5, B1) are selected with probability $\frac{11}{256} = 4.2969\%$.
    - Tiles `6..24` are selected with probability $\frac{10}{256} = 3.9063\%$ (**+10.0% relative bias** against tiles `0..5`!).
  - For `K = 1`, clicking any tile in `6..24` gives survival probability $\frac{246}{256} = 96.09375\%$ instead of $\frac{24}{25} = 96.0\%$, raising 1-click EV to $0.9609375 \times 1.0312 = \mathbf{0.9909}$ (above the intended 99.00% RTP).
- **Mitigation:** Use `FHE.randEuint16() % 25` (reduces modulo bias from 10% to 0.038%), and use Fisher-Yates index mapping (sampling `r_i ∈ [0, 25 - i - 1]` and counting the `r_i`-th empty bit) to eliminate linear-probing clustering.

### INV-4.5 — `SealedCrash` Positive-EV Player Edge (+16.04%!) (**Counterexample Found — Critical**)

- **Invariant Violated:** *"The house maintains ~3% edge across all selectable target multipliers `[105, 2000]`"* (`SealedCrash.sol:21`).
- **Location:** `SealedCrash.sol:199-213` (`_sampleCrashBps`).
- **Proof of Refutation (Exact Cumulative Tail EV Table):**
  A player wins iff `crashBps >= targetBps`. Because `_sampleCrashBps()` defines piecewise thresholds on `r = FHE.rem(FHE.randEuint16(), 1000)` (where `r ∈ [0, 535]` occurs `66/65536` times and `r ∈ [536, 999]` occurs `65/65536` times):

| `targetBps` | Multiplier | Winning `r` Range | Ideal $P(\text{win})$ | Ideal EV | Exact $P(\text{win})$ (mod bias) | **Exact EV** | Player Edge |
|---|---|---|---|---|---|---|---|
| `115` | `1.15x` | `[30, 999]` | `0.970` | `1.11550` | `0.969788` | **`1.11526`** | **+11.53%** |
| `135` | `1.35x` | `[190, 999]` | `0.810` | `1.09350` | `0.808655` | **`1.09168`** | **+9.17%** |
| `170` | `1.70x` | `[350, 999]` | `0.650` | `1.10500` | `0.647522` | **`1.10079`** | **+10.08%** |
| `225` | `2.25x` | `[515, 999]` | `0.485` | `1.09125` | `0.481354` | **`1.08305`** | **+8.31%** |
| `350` | `3.50x` | `[675, 999]` | `0.325` | `1.13750` | `0.322342` | **`1.12820`** | **+12.82%** |
| **`600`** | **`6.00x`** | **`[805, 999]`** | **`0.195`** | **`1.17000`** | **`0.193405`** | **`1.16043`** | **+16.04%** |
| `1200` | `12.00x` | `[903, 999]` | `0.097` | `1.16400` | `0.096207` | **`1.15448`** | **+15.45%** |
| `2000` | `20.00x` | `[952, 999]` | `0.048` | `0.96000` | `0.047607` | `0.95215` | `-4.79%` |

- **Concrete Counterexample:** Player repeatedly calls `SealedCrash.launch(enc(bet), enc(600), proof)`. With `EV = 1.16043`, the player earns **+16.04% expected profit per spin**, draining the entire `CasinoVault` bankroll.
- **Mitigation:** Set each tier's cumulative tail probability to $P(\text{crash} \ge M_k) = \lfloor 970 / (M_k / 100) \rfloor / 1000$: e.g., `r < 157 -> 100`, `r < 282 -> 115`, `r < 430 -> 135`, `r < 569 -> 170`, `r < 723 -> 225`, `r < 839 -> 350`, `r < 920 -> 600`, `r < 952 -> 1200`, `else -> 2000`, ensuring $P(\text{crash} \ge M_k) \cdot M_k / 100 \le 0.97$ for all $k$.

### INV-4.6 — `ConfidentialDice` Positive-EV Player Edge (+2.60%) (**Counterexample Found — High**)

- **Location:** `ConfidentialDice.sol:212-221` (`_multiplierForChance`).
- **Concrete Counterexample:**
  - Player submits `target = 95`, `rollOver = false` (Roll Under 95).
  - `winChance = 95` (`result ∈ [0, 94]`, 95 of 100 outcomes).
  - `_multiplierForChance(95)` falls into the `winChance > 80` tier (`L213`), returning `mult = 108` (`1.08x`).
  - Expected Value: $\text{EV} = 0.95 \times 1.08 = \mathbf{1.0260}$ (**+2.60% player edge!**). Similarly, `winChance = 94` (`target=94, under` or `target=5, over`) gives `EV = 1.0152`, and `winChance = 93` gives `EV = 1.0044`.
- **Mitigation:** Lower the `winChance > 80` tier multiplier from `108` to `103` (so max EV at `winChance = 95` is $0.95 \times 1.03 = 0.9785$, preserving a `>= 2.15%` house edge), or add a `winChance <= 90 -> 108` / `winChance > 90 -> 103` tier.

### INV-4.7 — `LiarsDice` Solo-Mode Bot 99.76% Guaranteed-Win Exploit (**Counterexample Found — Critical**)

- **Location:** `LiarsDice.sol:441-466` (`_botRespond`).
- **Root Cause:** In Solo mode, `_botRespond` never inspects its own encrypted dice (`m.p2Dice`), only calls Liar when `m.lastBidQty >= 6` (`L442`), and when `m.lastBidFace == 6` (`L451` is `false`), it **deterministically raises `botQty = m.lastBidQty + 1`** (`L455`) on a random face!
- **Concrete Counterexample:**
  1. Player calls `createMatch(enc(bet), proof, true)` (Solo mode, `pot = 2 * bet`).
  2. **Without even decrypting their own dice**, Player calls `placeBid(matchId, 5, 6)`.
  3. `_botRespond` checks `5 >= 6` (false) and `6 < 6` (false), so it enters `L454-456` and bids `botQty = 6`, `botFace = (rng % 6) + 1`.
  4. Next transaction, Player immediately calls `callLiar(matchId)`.
  5. Across 10 i.i.d. dice, $X \sim \text{Binomial}(10, 1/6)$ matches `botFace`:
     $$P(\text{Bot wins}) = P(X \ge 6) = \sum_{k=6}^{10} \binom{10}{k} \left(\frac{1}{6}\right)^k \left(\frac{5}{6}\right)^{10-k} = 0.002438 \quad (0.2438\%).$$
     $$P(\text{Player wins}) = \mathbf{99.7562\%} \implies \text{EV} = 2 \times 0.997562 = \mathbf{1.995124\times} \text{ (+99.51\% player edge!)}.$$
- **Impact:** Any player can drain the entire `CasinoVault` in Solo `LiarsDice` with a 99.76% win rate per match.
- **Mitigation:** Lower the bot's Liar-call threshold to `m.lastBidQty >= 4` (or `>= 3` on high faces) or evaluate the bot's decision homomorphically against its own encrypted cup `m.p2Dice` before deciding whether to call Liar or raise.

### INV-4.8 — `HeadsUpHoldem` `evaluate7Cards` Correctness (**Proven** on Distinct Hands, Public Precondition Caveat)

- **Location:** `HeadsUpHoldem.sol:440-542,724-737,789-804`.
- **Proof (under `settleShowdown`, where `_resolveDistinctCards` guarantees 9 distinct cards in `0..51`):**
  1. Because all 7 cards are distinct, `suitCount[s] <= 7` and `rankCount[r] <= 4` for all $r \in [0, 12]$.
  2. **Straight & Wheel Straight (`_highestStraight`, `L724-737`):** Scans 5-bit windows from `top = 12` (A-K-Q-J-10) down to `top = 4` (6-5-4-3-2). If none match, checks `wheel = (1 << 12) | 0x0F` (A-2-3-4-5) and returns `3`. No straight returns `0`. Since $3 > 0$ and $3 < 4$, wheel straights are strictly ordered below 6-high straights and above non-straights.
  3. **Category Precedence:** Straight Flush (`8`) $\to$ Four of a Kind (`7`, with `_topKickerExcluding` correctly handling Quad + Trips) $\to$ Full House (`6`, with `trip2 > pair1` check at `L501` correctly handling Two Trips) $\to$ Flush (`5`, top 5 bits of `suitMask[flushSuit]`) $\to$ Straight (`4`) $\to$ Trips (`3`) $\to$ Two Pair (`2`, with `_topKickerExcluding(rankCount, pair1, pair2)` correctly picking the 3rd pair's rank as kicker in a 3-pair 7-card hand) $\to$ One Pair (`1`) $\to$ High Card (`0`).
  4. **Collision-Free Score Packing (`_packScore`, `L789-804`):** Each rank $r \in [0, 12] < 2^4$ fits in 4 bits; category $\in [0, 8] < 2^4$ occupies bits `20..23`. Hence `uint32` comparison is strictly isomorphic to lexicographical Texas Hold'em hand ordering. $\square$
- **Standalone Public Call Caveat (Low):** Because `evaluate7Cards` is `public pure`, calling it externally with 5+ identical cards (e.g., `[0,0,0,0,0,1,2]`) produces `rankCount[0] = 5`, which misses `cnt == 4 / 3 / 2` (`L481-489`) and misclassifies as High Card. This is **unreachable** from `settleShowdown()`, which runs `_resolveDistinctCards` first.

### INV-4.9 — `HeadsUpHoldem` 51.97% Raw-Draw Collision & Silent Hole-Card Mutation (**Counterexample Found — High**)

- **Location:** `HeadsUpHoldem.sol:631-654` (`_dealCards`, `_dealBoard`) and `L710-722` (`_resolveDistinctCards`).
- **Counterexample:**
  1. All 9 cards (`board[0..4], p1Hole[0..1], p2Hole[0..1]`) are drawn independently with replacement via `FHE.rem(FHE.randEuint16(), 52)`.
  2. By the birthday problem, the probability of at least one collision among 9 cards is:
     $$P(\text{collision}) = 1 - \prod_{i=0}^{8} \frac{52 - i}{52} = \mathbf{51.9745\%}.$$
  3. Suppose `board[0] = 12` (A♣) and `p1Hole[0] = 12` (A♣). PreFlop, Player 1 decrypts `p1Hole[0]` and sees **A♣**. On Flop, `board[0]` decrypts as **A♣** (impossible duplicate!).
  4. At `settleShowdown()`, `_resolveDistinctCards([b0..b4, p1c0, p1c1, p2c0, p2c1])` (`L368`) deduplicates **board first, then P1 hole, then P2 hole**: `p1Hole[0]` silently mutates from `12` (A♣) to `(12 + 1) % 52 = 13` (**2♦**)!
  5. **Impact:** In over half of all hands, at least one card silently changes identity *after* all betting is finalized, breaking poker strategy and fairness.
- **Mitigation:** Perform encrypted collision-free deck sampling (using a 52-bit `euint64 usedMask` with linear/cyclic probing at deal time, mirroring `EncryptedMines`), so players decrypt their *actual* distinct hole and board cards during betting.

---

## 5. State Machine, Replay, Front-Running & Frontend FHEVM Invariants

### INV-5.1 — Single-Use `reveal*` / `settle*` / `cancel*` State Transitions (**Proven**)

- **Claim:** No `reveal*`, `settle*`, `stand`, `cashout`, `fold`, or `cancel*` function can be replayed, executed twice, or called out of order to double-pay a player or overwrite verified state.
- **Proof (Exhaustive State Transition Check):**
  - `ConfidentialDice.revealRoll` (`L152,160`), `ConfidentialRoulette.revealSpin` (`L166,174`), `SealedCrash.revealCrash` (`L139,147`): require `!round.revealed`, verify `FHE.checkSignatures` on stored handle, set `round.revealed = true`.
  - `ConfidentialBlackjack`: `Active -> Settled` (`stand`, `L223,225`) $\to$ `Revealed` (`revealShowdown`, `L320,335`). No backward edge.
  - `EncryptedMines`: `Active -> Settled` (`cashout`, `L212,214`) $\to$ `Revealed` (`revealBoard`, `L242,249`). No backward edge.
  - `CarrotInABox`: `WaitingForPlayer2 -> Cancelled` (`L149,156`) or `WaitingForPlayer2 -> WaitingForDecision -> ReadyToSettle -> Settled` (`L169,187,198,207,226,239`). Strictly acyclic DAG.
  - `LiarsDice`: `WaitingForPlayer2 -> Cancelled` (`L158,165`) or `WaitingForPlayer2 -> Active -> ReadyToSettle -> Settled` (`L178,199,249,488,272,301`). Strictly acyclic DAG.
  - `HeadsUpHoldem`: `WaitingForPlayer2 -> Cancelled` (`L161,166`) or `PreFlop -> Flop -> Turn -> River -> Showdown -> Settled` (with `fold` jumping directly to `Settled`, `L321`). Strictly acyclic DAG.
  - Front-running `reveal*`/`settle*` is harmless: KMS `FHE.checkSignatures` cryptographically binds the cleartext to the stored ciphertext handles, and payouts always credit the immutable stored `player` / `winner`. $\square$

### INV-5.2 — `CasinoVault` Session Key Non-Escalation (**Proven**)

- **Claim:** A registered session key `S` for `owner` cannot (a) call `revokeSessionKey` on `owner`'s keys, nor (b) register a sub-session key `S2` that resolves to `owner`.
- **Proof:**
  1. `revokeSessionKey(sessionKey)` (`CasinoVault.sol:77-81`) checks `if (existing.owner != msg.sender) revert UnauthorizedSessionRevoke(...)` using raw `msg.sender` (NOT `resolveActor`). Because `registerSessionKey` (`L58`) enforces `sessionKey != msg.sender`, `S != owner`, so `S` always reverts.
  2. If `S` calls `registerSessionKey(S2, expiry)` (`L70`), `_sessions[S2].owner` is set to `S` (not `owner`). `resolveActor(S2)` (`L92-98`) performs a single-hop lookup and returns `(S, S2)`, never `(owner, S2)`. $\square$

### INV-5.3 — `CasinoVault` Shadow Session Persistence on Re-Registration (**Counterexample Found — Medium**)

- **Location:** `CasinoVault.sol:70-71`.
- **Counterexample:**
  1. Alice calls `registerSessionKey(S1, t + 6h)`. `_sessions[S1] = {Alice, t+6h}`, `_activeSessionKey[Alice] = S1`.
  2. Alice rotates to a new key by calling `registerSessionKey(S2, t + 6h)` without calling `revokeSessionKey(S1)`.
  3. `_activeSessionKey[Alice]` is overwritten to `S2`, **but `_sessions[S1]` is never deleted**.
  4. `resolveActor(S1)` (`L92-96`) still returns `(Alice, S1)` for the next 6 hours, even though `activeSessionKey(Alice)` reports only `S2`!
- **Mitigation:** In `registerSessionKey()`, if `address prev = _activeSessionKey[msg.sender]` is non-zero and `prev != sessionKey`, delete `_sessions[prev]` and emit `SessionKeyRevoked(msg.sender, prev)`.

### INV-5.4 — Frontend Wallet & FHEVM State-Machine Invariants (**Counterexamples Found — Critical**)

Auditing `SalonWalletProvider.tsx`, `useFhevm.ts`, and `frontend/src/games/*.tsx` reveals **4 concrete live-chain failures**:

1. **Session Key ZKPoK `userAddress` Mismatch (`useFhevm.ts:137` vs `SalonWalletProvider.tsx:202-211,580-595`):**
   - In `session` mode, `wallet.address` is `injectedAddress` (`owner`), whereas `writeGameTx` signs and broadcasts from `sessionAccount` (`actor != owner`).
   - `useFhevm.encryptScalar` (`L137`) passes `userAddress: wallet.address` (`owner`) to `sdk.encrypt()`.
   - On live FHEVM, `FHE.fromExternal(encInput, inputProof)` verifies that the ZKPoK was bound to `(contractAddress, msg.sender)`. Because `msg.sender == sessionAccount.address != wallet.address`, **every encrypted transaction in Session Key mode reverts on-chain**!
   - *Fix:* Expose `signingAddress` from `SalonWalletProvider` and pass `userAddress: wallet.signingAddress` to `sdk.encrypt()`.

2. **Unbatched Multi-Input `inputProof` Mismatch (`CrashTable.tsx:171-184`, `DiceTable.tsx:154-174`, `RouletteTable.tsx:243-267`):**
   - All three multi-input house games encrypt 2–3 scalars via **separate** `fhevm.encrypt64` / `encrypt16` / `encrypt8` / `encryptBool` calls in `Promise.all(...)`, and then pass **only the last scalar's `inputProof`** (e.g., `encTarget.inputProof`, `encRollOver.inputProof`, `encPick.inputProof`) to the contract.
   - In FHEVM, a single `inputProof` only attests to handles created in the **same** `sdk.encrypt({ values: [...] })` batch. On live Sepolia/Hardhat, `FHE.fromExternal(encBet, inputProof)` **always reverts** for Crash, Dice, and Roulette!
   - *Fix:* Add an `encryptBatch(values, contractAddress)` helper to `useFhevm.ts` that calls `sdk.encrypt({ values })` once and returns all handles alongside the single shared `inputProof`.

3. **6-Decimal Bet Scaling Mismatch (`BlackjackTable.tsx:585`, `MinesTable.tsx:510`):**
   - `ConfidentialChip` uses 6 decimals (`1 cCHIP = 1_000_000`). `DiceTable.tsx:153`, `CrashTable.tsx:169`, and `RouletteTable.tsx:241` correctly encrypt `BigInt(Math.round(bet * 1_000_000))`.
   - However, `BlackjackTable.tsx:585` and `MinesTable.tsx:510` encrypt raw `BigInt(bet)` — wagering `25` in the UI only debits **`0.000025 cCHIP`** on-chain (`10^6`x under-scaled)!
   - *Fix:* Scale `bet` by `1_000_000n` consistently across all 8 game tables.

4. **Funded Guest Mode SDK Simulation Deadlock (`useFhevm.ts:60` vs `SalonWalletProvider.tsx:217-222`):**
   - When a Guest burner wallet is funded with Sepolia ETH (`ethBalanceWei > 0n`), `SalonWalletProvider` sets `isSimulationMode = false` (`L219`) and submits real transactions on-chain via `guestAccount` (`L598-613`).
   - However, `useFhevm.ts:60` checks `if (wallet.isSimulationMode || !wagmiWalletClient)` and forces `sdkRef.current = null` (`status = 'simulation'`) whenever no MetaMask wallet is connected! Consequently, `encryptScalar` returns **fake `simHandle` + `simProof`** (`L161-162`) which `writeGameTx` sends to live Sepolia contracts, causing immediate on-chain reverts.
   - *Fix:* Instantiate `ZamaSDK` using a viem `walletClient` backed by `guestAccount` (or `sessionAccount` in session mode) rather than requiring `wagmiWalletClient`.

---

## 6. Prioritized Remediation Roadmap

| Priority | Finding(s) | Concrete Fix |
|---|---|---|
| **P0 (Critical)** | **INV-3.2** (PvP Free-Roll), **INV-4.5** (Crash +16% EV), **INV-4.7** (LiarsDice 99.8% Solo Win), **INV-5.4** (Frontend FHEVM proofs & scaling) | (1) Track `p1Escrowed`/`p2Escrowed` separately or verify `matched == stake` in PvP games; (2) Re-calibrate `SealedCrash._sampleCrashBps` thresholds to `<= 0.97` EV; (3) Fix `LiarsDice._botRespond` threshold/logic; (4) Add `encryptBatch`, bind `userAddress` to `signingAddress`, scale Blackjack/Mines by `1e6`, and wire burner `walletClient` into `ZamaSDK`. |
| **P1 (High)** | **INV-1.1** (Mines `euint64` wrap), **INV-3.3** (PvP lockup), **INV-3.4** (Vault commingling), **INV-4.6** (Dice +2.6% EV), **INV-4.9** (Hold'em 52% collision) | (1) Add homomorphic `MAX_BET` cap in every game; (2) Add `lastActionAt` + `claimTimeoutWin` in all 3 PvP games; (3) Split house bankroll and PvP escrow vaults; (4) Fix `ConfidentialDice` `> 80` tier to `103`; (5) Deduplicate Hold'em deck at deal time via encrypted 52-bit mask. |
| **P2 (Medium)** | **INV-1.2**, **INV-2.6**, **INV-4.2**, **INV-4.4**, **INV-5.3** | (1) Auto-revoke previous `_activeSessionKey[msg.sender]` on re-registration; (2) Allow opponent's `activeSessionKey` on PvP `totalPot`; (3) Use `randEuint16() % 25` + Fisher-Yates in `EncryptedMines`; (4) Unroll 5 dealer draws in `ConfidentialBlackjack`. |
