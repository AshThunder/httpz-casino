# HTTPZ Casino — The End-to-End Encrypted On-Chain Casino

> **Play On-Chain. Keep Every Hand Private.**
> A private on-chain casino where player balances are encrypted using **Zama's official Sepolia ERC-7984 Confidential USDT (`cUSDT`)**, and the **house's hidden state itself** — dealer hole cards, 5×5 minefields, crash curves, baccarat shoes, slot reels, 3-card poker hands, dice cups, and Texas Hold'em hole cards — lives and computes encrypted directly on Ethereum via **Zama FHEVM**.

- **Live App (Sepolia + Gas-Free Inbuilt Wallet):** https://httpz-casino.vercel.app
- **Vault Reserve:** **`3,000,000 official Zama cUSDT`** locked in `CasinoVault`
- **Verified Contracts:** **15 / 15** contracts verified on **Sepolia Etherscan & Sourcify** (`chainId: 11155111`)
- **Automated FHEVM Tests:** **`86 / 86` passing** across 9 Hardhat suites

### Documentation
- **[Judges & Reviewers Guide](JUDGES_GUIDE.md)** — 3-minute live Sepolia walkthrough (no Sepolia ETH needed) & local test instructions
- **[Technical Architecture](ARCHITECTURE.md)** — FHEVM wager lifecycle, ACL isolation, Zero-Reveal fold, and direct gas sponsorship design
- **[Security & Threat Model](SECURITY.md)** — cryptographic threat matrix, verified security invariants, RNG audit, client-side key custody, and disclosure policy
- **[Contributing Guide](CONTRIBUTING.md)** — local dev setup, ABI export workflow, and PR quality gates

---

## The Thesis: Zero Off-Chain Servers → Shielded House

Traditional crypto casinos hit a fundamental wall:

- **Custodial Web2 Casinos:** Hide dealer cards and user activity only by running balances and RNG inside a private centralized server — forcing players to trust a black-box house.
- **Public Smart-Contract Casinos:** Putting games on-chain eliminates custodial risk, but public EVM storage leaks every secret immediately — you cannot deal a face-down Blackjack hole card, hide a 5×5 Mines grid, seal a Crash target, keep folded 3-Card Poker hands private, or deal private Hold'em hole cards on a transparent ledger.
- **HTTPZ Casino on Zama FHEVM (The Shielded House):** By combining **Zama's official ERC-7984 Confidential USDT (`cUSDT` / `cUSDTMock`)** with **Zama FHEVM homomorphic state (`ebool`, `euint8`, `euint16`, `euint32`, `euint64`)** and **ACL-gated decryption**, HTTPZ Casino brings **14 true hidden-information casino games** fully on-chain. Neither validators, indexers, opponents, nor the house can peek at encrypted cards, tiles, reels, Plinko paths, Keno draws, or wagers until the protocol's cryptographic reveal step.

---

## Currency: Official Zama Sepolia `cUSDT` (ERC-7984)

On **Ethereum Sepolia (`11155111`)**, HTTPZ Casino operates natively on **Zama's official Sepolia `cUSDTMock` ERC-7984 wrapper** (registered in `@zama-fhe/sdk`'s Sepolia Wrappers Registry `0x2f0750Bbb0A246059d80e94c454586a7F27a128e`):

- **Confidential Token (`cUSDTMock`):** [`0x4E7B06D78965594eB5EF5414c357ca21E1554491`](https://sepolia.etherscan.io/address/0x4E7B06D78965594eB5EF5414c357ca21E1554491) (`6` decimals, `1:1` wrapper rate)
- **Underlying ERC-20 (`USDTMock`):** [`0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0`](https://sepolia.etherscan.io/address/0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0) (permissionless testnet `mint(address,uint256)` faucet)
- **Player Onboarding:** Mint free testnet `USDTMock`, approve `cUSDTMock`, and `wrap(player, amount)` in-app (or shield/unshield the exact same token at `https://app.zama.org`).
- **Local Hardhat (`31337`):** `deploy:local` deploys the self-contained local `ConfidentialChip` (`cCHIP`) ERC-7984 mock and seeds `10,000,000 cCHIP` into `CasinoVault` for zero-dependency local testing.

---

## Architecture Overview

HTTPZ Casino consists of **15 live Sepolia contracts** (`CasinoVault` + **14 confidential games**, plus Zama's official Sepolia `cUSDT` wrapper) built with `@fhevm/solidity 0.11.1` (Solidity `0.8.27`), a **React 19 + Vite + Three.js PBR 3D + pure `viem` + `@zama-fhe/sdk@3.9.2`** frontend in `frontend/`, and a **serverless gas-sponsorship endpoint** (`frontend/api/sponsor-gas.ts`):

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                          HTTPZ Casino Architecture                         │
├────────────────────────────────────────────────────────────────────────────┤
│  Official Zama Sepolia cUSDT (ERC-7984 Wrapper, 6 decimals)                │
│    • Encrypted euint64 balances & confidential transfers                   │
│    • Permissionless USDTMock.mint() -> approve() -> cUSDT.wrap() faucet    │
│    • House bankroll seeded via cUSDT.wrap(vault, 3,000,000 cUSDT)          │
├────────────────────────────────────────────────────────────────────────────┤
│  CasinoVault (Shared Bankroll + Single Operator + Session Key Registry)    │
│    • Single ERC-7984 operator approval covers all 14 games                 │
│    • registerSessionKey / revokeSessionKey / resolveActor                  │
│    • debitPlayer / creditPlayer (House) & escrowFromPlayer / payout (PvP)  │
├───────────────────────────────────┬────────────────────────────────────────┤
│  12 House-Banked Games            │  2 PvP / Solo-Bot Hidden-Info Games    │
│  • ConfidentialBlackjack          │  • LiarsDice                           │
│  • EncryptedMines                 │  • HeadsUpHoldem                       │
│  • SealedCrash                    │    (Full PvP rooms + instant Solo Bot) │
│  • ConfidentialDice               │                                        │
│  • ConfidentialRoulette           │                                        │
│  • ConfidentialCoinflip           │                                        │
│  • ConfidentialBaccarat           │                                        │
│  • ConfidentialSlots              │                                        │
│  • ConfidentialThreeCardPoker     │                                        │
│  • ConfidentialPlinko             │                                        │
│  • ConfidentialHiLo               │                                        │
│  • ConfidentialKeno               │                                        │
└───────────────────────────────────┴────────────────────────────────────────┘
```

### All 14 Confidential Games — FHEVM Privacy & HCU Profile

| # | Game Contract | Mode | Encrypted On-Chain State | FHE Privacy Guarantee | Reveal & Settlement Path | Est. HCU Profile |
|---|---|---|---|---|---|---|
| 1 | `ConfidentialBlackjack` | House | Dealer hole card (`euint8`), player & dealer hands | Dealer hole card stays encrypted under FHE throughout Hit / Stand / Double; bust & 21 checks stay private until stand/bust | `FHE.makePubliclyDecryptable` + `FHE.checkSignatures` KMS proof settles 3:2 natural / 1:1 win / push | Medium (~250k–450k HCU / hand) |
| 2 | `EncryptedMines` | House | 5×5 mine bitmask (`euint32`), revealed state | All 25 tile states are sealed in a single encrypted bitmask; each click evaluates `(mask >> tile) & 1` homomorphically | Per-tile `makePubliclyDecryptable` + `checkSignatures`; cash out anytime for progressive multiplier up to 24× | Low–Med (~120k–220k HCU / pick) |
| 3 | `SealedCrash` | House | Sealed crash point & player target (`euint16`) | Player submits encrypted auto-eject target before the curve resolves; homomorphic comparison prevents front-running | Single-round encrypted compare (`target <= crashPoint`) + KMS verified settlement up to 100× | Low (~140k HCU / round) |
| 4 | `ConfidentialDice` | House | Encrypted roll (`euint8`), target & direction | Roll-under / roll-over target and `FHE.randEuint8()` outcome are evaluated homomorphically in one transaction | Homomorphic win check + `FHE.select` payout via `CasinoVault` up to 49× | Very Low (~100k HCU / roll) |
| 5 | `ConfidentialRoulette` | House | Encrypted winning pocket `0–36` (`euint8`) & bet | European single-zero spin and bet type (Straight 35:1, Red/Black, Even/Odd, Dozens) resolved privately | Homomorphic pocket match + `CasinoVault` confidential payout | Low (~130k HCU / spin) |
| 6 | `ConfidentialCoinflip` | House | Encrypted pick (`ebool`) & coin flip (`ebool`) | Player's Heads/Tails side and `FHE.randEbool()` outcome stay encrypted; homomorphic equality settles `1.96×` (2% edge) | `makePubliclyDecryptable` + `checkSignatures` reveals coin side | Very Low (~60k HCU / flip) |
| 7 | `ConfidentialBaccarat` | House | Encrypted side (`euint8`) & 6-card Punto Banco shoe | Player/Banker/Tie wager and full third-card tableau compute homomorphically with shallow `_addMod10` trees | `makePubliclyDecryptable` + `checkSignatures` verifies 9 `uint8` handles (`Player 2.00×`, `Banker 1.95×`, `Tie 9.00×`) | Med (~300k–450k HCU / hand) |
| 8 | `ConfidentialSlots` | House | 3 encrypted reels (`euint8[3]`) & multiplier (`euint16`) | 3-reel spin evaluates exact 8-symbol paytable homomorphically (`2.15×` pair up to `50×` Triple Cipher-7, 96.33% RTP) | `makePubliclyDecryptable` + `checkSignatures` reveals `(r0, r1, r2, multiplier)` | Low (~140k HCU / spin) |
| 9 | `ConfidentialThreeCardPoker` | House | 3 player cards (`userDecrypt`) + 3 dealer cards (`allowThis`) | Player privately decrypts their 3 cards while dealer cards remain sealed; **folding keeps all 6 cards encrypted forever** | `play()` matches Ante and opens all 6 cards via KMS proof + on-chain 3-Card Poker & Q-high qualifier evaluator | Low–Med (~180k HCU / hand) |
| 10 | `ConfidentialPlinko` | House | Encrypted risk tier (`euint8`) & 8-bit peg path (`euint8`) | Low / Medium / High risk selection and 8-row binomial path resolve homomorphically up to `29×` | `makePubliclyDecryptable` + `checkSignatures` reveals `(pathBits, bucket, multBps)` | Low (~150k HCU / drop) |
| 11 | `ConfidentialHiLo` | House | Encrypted next card (`euint8`) & survival flag (`ebool`) | Strict higher/lower card streak up to 8 steps (`15.08×`) with sealed card draws and Ace-fishing prevention | Cash out anytime (`streak >= 1`) + KMS `checkSignatures` verifies `(survived, finalCard)` | Low (~130k HCU / guess) |
| 12 | `ConfidentialKeno` | House | Encrypted 25-bit `pickMask` (`euint32`) & 5-tile draw | Player's 1–5 chosen tiles stay hidden; homomorphic SWAR popcount validates `pickCount` and scores hits up to `50×` | `makePubliclyDecryptable` + `checkSignatures` reveals `(drawMask, hits)` | Med (~280k HCU / draw) |
| 13 | `LiarsDice` | PvP / Bot | 5 private dice per seat (`euint8[5]`) | Each player's 5-dice cup is ACL-scoped exclusively to its owner; players bid upward on total matching faces | Calling **Liar** opens both cups via KMS `checkSignatures` and awards the escrowed pot | Medium (~260k HCU / round) |
| 14 | `HeadsUpHoldem` | PvP / Bot | 2 private hole cards per seat (`euint8[2]`) + deck | Hole cards are `FHE.allow`-restricted to each seat across Pre-Flop, Flop, Turn, and River; supports Check, Bet, Call, Raise, Fold | Fold settles immediately; Showdown reveals both hole pairs via KMS proof + on-chain 7-card hand evaluator | Med–High (~350k–600k HCU / hand) |

---

## Gas-Free Self-Custodial Wallet & Zero-Popup UX

Casino games break down when every Hit, Tile Pick, or Raise triggers a MetaMask popup or forces new players to hunt for Sepolia ETH faucets. HTTPZ Casino delivers **100% gas-free, zero-popup confidential play** while keeping `msg.sender === player EOA` (preserving full Zama FHEVM ACL privacy / *Zero House Sight*):

1. **Inbuilt Self-Custodial Gas-Free Wallet (Recommended)**
   - Generates a fresh `secp256k1` private key strictly client-side (`generatePrivateKey()` — never sent to any server).
   - Automatic 4-step live Sepolia onboarding:
     1. Generate local key (exportable, copyable, downloadable `.json` backup, optional WebCrypto **AES-256-GCM + PBKDF2-SHA256** 150k-iteration passphrase lock, import private key, and 2-step local burn).
     2. Request free **Sepolia ETH gas drip** (`POST /api/sponsor-gas`, EIP-191 ownership signature, 5-min replay window, rate limits & daily ETH cap; auto-refills silently below `0.004 ETH`).
     3. Mint & wrap **1,000 official Zama Sepolia `cUSDT`** (`USDTMock.mint` → `approve` → `cUSDT.wrap`).
     4. One-time **`cUSDT.setOperator(CasinoVault)`** authorization covering all 14 games.
   - Why **direct ETH sponsorship** instead of a meta-tx relayer: in Zama FHEVM, `FHE.fromExternal` and `FHE.allow` bind to `msg.sender`. A relayer acting as `sessionKey` would gain ACL permission to decrypt player hole cards. Sponsoring ETH directly to the user's local EOA keeps every private card, tile, and die strictly unreadable by the house.
2. **External Browser Wallets (EIP-6963: MetaMask, Rabby, Phantom, Coinbase, etc.)**
   - Connect directly with `Direct Wallet` signing or activate a **gas-sponsored Salon Session Key** (`vault.registerSessionKey(burner, expiry)`) for zero-popup play while keeping your `cUSDT` in your primary wallet, revocable & ETH-sweepable in one click.
3. **Live FHE Telemetry, Fairness X-Ray & Persistent History**
   - Every Sepolia transaction streams real-time cryptographic telemetry (`ZKPoK Encrypt` → `Sepolia FHEVM` → `EIP-712 ACL` / `Zama KMS` → `FHE.checkSignatures`) with live step timings, `0x...` ciphertext handles, and Etherscan links inside **Fairness X-Ray**.
   - Personal bet history (**My Bets**), **X-Ray proofs**, preferences, and unencrypted inbuilt wallet sessions persist cleanly across page reloads via `localStorage`.
   - Built-in Sepolia reliability: `0.05 gwei` minimum priority fee floor (`resolveFastSepoliaFees`) prevents PublicNode `2 wei` stalls, plus automatic retry on transient Zama testnet relayer `503` blips.
4. **Instant Practice Mode & Mobile-Ready 3D UX**
   - Immediate local 3D play across all 14 tables with a simulated `1,000 cUSDT` bankroll, mobile-calibrated touch controls (responsive Keno vault grid & anti-glare matte 3D cards), and full **Fairness X-Ray** inspection before switching to Sepolia.

---

## Quickstart

### Prerequisites

- **Node.js** `>= 20` and **npm** `>= 10`
- For Sepolia deployment: a funded Sepolia deployer key and RPC URL (Alchemy / Infura / PublicNode)

### 1. Install Dependencies & Run Contract Tests (`86 passing`)

```bash
cd contracts
npm install
npm run compile
npm test
```

The Hardhat FHEVM test suite covers all contracts across 9 test files (`CoreVault.test.ts`, `ConfidentialBlackjack.test.ts`, `EncryptedMines.test.ts`, `HouseFastGames.test.ts`, `NewCasinoGames.test.ts`, `ExtraCasinoGames.test.ts`, `PvPGames.test.ts`, `SecurityFixes.test.ts`, and `PropertyAndRegression.test.ts`) with **86 passing tests**.

### 2. Deploy All Contracts

**Local Hardhat FHEVM (deploys local `ConfidentialChip` + `CasinoVault` + 14 games, registers all games, mints `10,000,000 cCHIP`, and exports ABIs):**

```bash
cd contracts
npm run deploy:local
```

**Ethereum Sepolia Testnet (uses official Zama Sepolia `cUSDT`, deploys `CasinoVault` + 14 games, registers all 14 games, wraps an initial `1,000,000 cUSDT` bankroll into `CasinoVault` — live vault topped up to `3,000,000 cUSDT` — and exports ABIs):**

```bash
cd contracts
cp .env.example .env
# Fill in SEPOLIA_RPC_URL and DEPLOYER_PRIVATE_KEY in contracts/.env
npm run deploy:sepolia
```

### 3. Run & Deploy the Frontend

```bash
cd frontend
npm install
cp .env.example .env.local
# Optional for local /api/sponsor-gas testing: set server-only SPONSOR_PRIVATE_KEY & SEPOLIA_RPC_URL
npm run dev
```

Open `http://localhost:5175` in your browser. Vite dev middleware serves `/api/sponsor-gas` locally (server-side only; private keys are never bundled into client JS) and applies the required `COOP`/`COEP` headers automatically.

**Production Build / Vercel Deployment:**

Set the Vercel **Root Directory** to `frontend`, configure **server-only** environment variables (never prefix secrets with `VITE_`):
- `SPONSOR_PRIVATE_KEY` — dedicated Sepolia EOA funded with `1–5 Sepolia ETH` for gas-free player drips
- `SEPOLIA_RPC_URL` — Sepolia JSON-RPC endpoint
- Optional caps: `SPONSOR_DRIP_ETH=0.015`, `SPONSOR_MIN_BALANCE_ETH=0.004`, `SPONSOR_COOLDOWN_HOURS=6`, `SPONSOR_MAX_DAILY_ETH=0.5`

```bash
cd frontend
npm run build
```

`frontend/vercel.json` is pre-configured with the required **COOP/COEP headers** (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`) needed by Zama FHEVM's multi-threaded TFHE WASM workers, plus SPA route rewrites excluding `/api/*`.

### Verified Live Sepolia E2E Proof Trail (Zero-Popup Inbuilt Wallet)

- **Gas Sponsor Drip (`+0.015 ETH`):** [`0xe18574...440dc3`](https://sepolia.etherscan.io/tx/0xe18574599061838fcb6be852afcf4073b27d35db3e57db54e41276ba2d440dc3)
- **Vault Shield (`cUSDT.wrap` 1,000 USDT):** [`0xef150b...7f42fa`](https://sepolia.etherscan.io/tx/0xef150b43ae56d0e4019ea4d383b302774bbf6c19cdf60172faa8f5302a7f42fa)
- **Operator Approval (`cUSDT.setOperator`):** [`0x9464f6...a1bad`](https://sepolia.etherscan.io/tx/0x9464f6495578e9aba73a6632b899095369c535101bc489641af321aea9ba1bad)
- **Coinflip Round #3 Submit (`flip` ZKPoK):** [`0x82ef93...620cbd`](https://sepolia.etherscan.io/tx/0x82ef93bbf214e6d94e4eba0daf6d9675a8fab82d8bd9375ec20212003d620cbd)
- **Coinflip Round #3 Reveal (`revealFlip` KMS Proof):** [`0xda3ffa...99e419`](https://sepolia.etherscan.io/tx/0xda3ffab9563cee19e5e959147807fb20059f326054d838af4a49e89e6d99e419)

---

## Sepolia Deployment Addresses

All contracts are deployed and verified live on **Ethereum Sepolia (`chainId: 11155111`)**, wired to **Zama's official Sepolia `cUSDT`**, with all **14 games** authorized on `CasinoVault` (`isAuthorizedGame == true`) and **`3,000,000 cUSDT`** house liquidity wrapped directly into `CasinoVault` ([manifest](contracts/deployments/sepolia.json), initial 1M wrap tx [`0x1057b8...5a8ac4`](https://sepolia.etherscan.io/tx/0x1057b89aea7e1c1ca5a7d4a9722a82feb5e29a37c0c0408d1d6bb75adb5a8ac4) + 2M top-up tx [`0xe6e582...f8272c`](https://sepolia.etherscan.io/tx/0xe6e582ee0c4aa1342b319bc9ebcb046746f36ad85ab76b68cff0c6b420f8272c)):

| Contract | Role | Sepolia Address |
|---|---|---|
| `cUSDTMock` (`cUSDT`) | Official Zama ERC-7984 Confidential USDT | [`0x4E7B06D78965594eB5EF5414c357ca21E1554491`](https://sepolia.etherscan.io/address/0x4E7B06D78965594eB5EF5414c357ca21E1554491) |
| `USDTMock` (`USDT`) | Underlying Sepolia ERC-20 (Public Faucet) | [`0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0`](https://sepolia.etherscan.io/address/0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0) |
| `CasinoVault` | Shared `cUSDT` Bankroll & Session Keys | [`0x3C71f8C4149579D629819A393E1155d4505B53A0`](https://sepolia.etherscan.io/address/0x3C71f8C4149579D629819A393E1155d4505B53A0) |
| `ConfidentialBlackjack` | House Table · Encrypted Hole Card | [`0x8dE92a8Df4492B8e71171B97181F14b632645129`](https://sepolia.etherscan.io/address/0x8dE92a8Df4492B8e71171B97181F14b632645129) |
| `EncryptedMines` | House Table · 5×5 `euint32` Bitmask | [`0x1A5D4B01e48aEa692a35882D1F02F29bccE9aA7B`](https://sepolia.etherscan.io/address/0x1A5D4B01e48aEa692a35882D1F02F29bccE9aA7B) |
| `SealedCrash` | House Table · Sealed Auto-Eject | [`0xCAF8B6cf11be145A8bcA7f977dcfC7589dD1ac5b`](https://sepolia.etherscan.io/address/0xCAF8B6cf11be145A8bcA7f977dcfC7589dD1ac5b) |
| `ConfidentialDice` | House Table · Homomorphic Roll | [`0xB6D73445E40C15D530C60907c05A1554A88d16A3`](https://sepolia.etherscan.io/address/0xB6D73445E40C15D530C60907c05A1554A88d16A3) |
| `ConfidentialRoulette` | House Table · Single-Zero Spin | [`0x1f6DDB3e4fE5D80B6797282E88dDDE7B1731D934`](https://sepolia.etherscan.io/address/0x1f6DDB3e4fE5D80B6797282E88dDDE7B1731D934) |
| `ConfidentialCoinflip` | House Table · Encrypted 50/50 Flip (`1.96×`) | [`0xd6fc601EeD5b323D422871B919fEFC4a442B7057`](https://sepolia.etherscan.io/address/0xd6fc601EeD5b323D422871B919fEFC4a442B7057) |
| `ConfidentialBaccarat` | House Table · Homomorphic Punto Banco | [`0x9cADBdF1bf7c2b1e239E75aD2068C4044E0a3AD9`](https://sepolia.etherscan.io/address/0x9cADBdF1bf7c2b1e239E75aD2068C4044E0a3AD9) |
| `ConfidentialSlots` | House Table · 3-Reel Cipher-7 Slots (`50×`) | [`0x1B545e3504231F11e51373De7Ae38E2B2f61b021`](https://sepolia.etherscan.io/address/0x1B545e3504231F11e51373De7Ae38E2B2f61b021) |
| `ConfidentialThreeCardPoker` | House Table · Private 3-Card Poker | [`0xC87a51214b1509A2e68D861c5fE8Ae6AC60801E9`](https://sepolia.etherscan.io/address/0xC87a51214b1509A2e68D861c5fE8Ae6AC60801E9) |
| `ConfidentialPlinko` | House Table · 8-Row Art Deco Plinko (`29×`) | [`0xAd1dcEd6C1e95A93daD285227a6Fd7Eb5D7C9A98`](https://sepolia.etherscan.io/address/0xAd1dcEd6C1e95A93daD285227a6Fd7Eb5D7C9A98) |
| `ConfidentialHiLo` | House Table · Progressive Hi-Lo (`15.08×`) | [`0x53773C6E277198F500B9A2ECFA28F0D272243350`](https://sepolia.etherscan.io/address/0x53773C6E277198F500B9A2ECFA28F0D272243350) |
| `ConfidentialKeno` | House Table · 5×5 Vault Keno (`50×`) | [`0x52fAF031465c20EeD4B5800A88CF72Ab915b0790`](https://sepolia.etherscan.io/address/0x52fAF031465c20EeD4B5800A88CF72Ab915b0790) |
| `LiarsDice` | PvP / Bot · Private 5-Dice Cup | [`0x861B3884A2DD10B61dB02993AC1D1fe0Eff77ceA`](https://sepolia.etherscan.io/address/0x861B3884A2DD10B61dB02993AC1D1fe0Eff77ceA) |
| `HeadsUpHoldem` | PvP / Bot · No-Limit Hold'em | [`0x37ACc81E6868F2d443C6431ec9D9a392170c0301`](https://sepolia.etherscan.io/address/0x37ACc81E6868F2d443C6431ec9D9a392170c0301) |

---

## Project Structure

```text
.
├── contracts/
│   ├── contracts/
│   │   ├── ConfidentialChip.sol           # Local Hardhat ERC-7984 cCHIP mock
│   │   ├── CasinoVault.sol                # Shared cUSDT bankroll, operator, session keys
│   │   ├── BaseCasinoGame.sol             # Shared actor resolution, ACL & bet clamping
│   │   ├── ConfidentialBlackjack.sol      # Encrypted dealer hole card Blackjack
│   │   ├── EncryptedMines.sol             # 5x5 encrypted bitmask Mines
│   │   ├── SealedCrash.sol                # Sealed auto-eject Crash
│   │   ├── ConfidentialDice.sol           # Homomorphic Roll-Under/Over Dice
│   │   ├── ConfidentialRoulette.sol       # Single-zero Confidential Roulette
│   │   ├── ConfidentialCoinflip.sol       # Homomorphic 50/50 Coinflip
│   │   ├── ConfidentialBaccarat.sol       # Homomorphic Punto Banco Baccarat
│   │   ├── ConfidentialSlots.sol          # 3-Reel Encrypted Slots (up to 50x)
│   │   ├── ConfidentialThreeCardPoker.sol # Private 3-Card Poker (Q-high qualifier)
│   │   ├── ConfidentialPlinko.sol         # 8-row Art Deco Plinko (Low/Med/High risk)
│   │   ├── ConfidentialHiLo.sol           # Progressive Hi-Lo card streak (up to 15.08x)
│   │   ├── ConfidentialKeno.sol           # 5x5 Vault Keno (1-5 picks, up to 50x)
│   │   ├── LiarsDice.sol                  # Private 5-dice cup PvP/Bot
│   │   └── HeadsUpHoldem.sol              # No-Limit Heads-Up Hold'em PvP/Bot
│   ├── deploy/deploy.ts                   # Sepolia (official cUSDT) & local deploy + ABI export
│   ├── deployments/                       # Generated <network>.json manifests
│   └── test/                              # 86 FHEVM mock-coprocessor tests
├── ARCHITECTURE.md                        # FHEVM lifecycle, ACL & gas-sponsorship architecture
├── CONTRIBUTING.md                        # Local setup, testing & PR guidelines
├── JUDGES_GUIDE.md                        # 3-minute live & local evaluation guide for judges
├── SECURITY.md                            # Threat model, RNG audit & vulnerability disclosure
└── frontend/
    ├── api/
    │   └── sponsor-gas.ts                 # Serverless EIP-191 Sepolia ETH gas sponsor
    ├── public/art/                        # Luxury salon hero & lobby poster art
    ├── src/
    │   ├── lib/fhe/
    │   │   ├── contracts.ts               # Sepolia addresses, ERC-7984/Vault ABIs & RPCs
    │   │   ├── generatedAbis.ts           # Exact Hardhat-generated ABIs (16 contracts)
    │   │   ├── localWallet.ts             # Client-side keygen + AES-256-GCM passphrase lock
    │   │   ├── fheClient.ts               # @zama-fhe/sdk + viem ZKPoK, KMS & userDecrypt
    │   │   └── liveAdapters.ts            # Live Sepolia FHE adapters for all 14 games
    │   ├── store/casinoStore.tsx          # Wallet, gas sponsor, X-Ray & live ledger state
    │   ├── components/shell/              # Sidebar, header, Vault drawer, X-Ray inspector
    │   ├── components/three/              # Real-time Three.js PBR 3D game stages
    │   ├── views/                         # Lobby, About, Fairness, Help, My Bets, Terms
    │   └── games/                         # All 14 wired FHEVM + Practice game tables
    ├── .env.example                       # Public VITE_* overrides & server sponsor env docs
    ├── vercel.json                        # COOP/COEP headers + SPA rewrites excluding /api/*
    └── vite.config.ts                     # COOP/COEP headers + local /api/sponsor-gas plugin
```

---

## License

MIT
