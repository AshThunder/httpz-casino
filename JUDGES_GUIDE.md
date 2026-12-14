# Judges & Reviewers Quick Evaluation Guide

Welcome! This 3-minute guide lets you test **HTTPZ Casino** live on Ethereum Sepolia with **zero Sepolia ETH required**, inspect real FHEVM ciphertexts and KMS proofs, and run the complete local Hardhat FHEVM test suite.

- **Live App (Production on Vercel):** https://httpz-casino.vercel.app
- **Network:** Ethereum Sepolia (`chainId: 11155111`)
- **Confidential Currency:** Official Zama Sepolia ERC-7984 `cUSDT` (`0x4E7B06D78965594eB5EF5414c357ca21E1554491`)
- **House Bankroll:** `3,000,000 cUSDT` wrapped inside `CasinoVault` (`0x3C71f8C4149579D629819A393E1155d4505B53A0`)
- **Contract Verification:** **15 / 15** contracts verified on **Sepolia Etherscan & Sourcify** (visible in-app under **Resources → Fairness & Vault**)

---

## 1. Try It Live in 60 Seconds (No Sepolia ETH Needed)

1. Open **https://httpz-casino.vercel.app**.
2. Click **Connect Wallet** (top bar) → click **Create Gas-Free Wallet** *(or connect MetaMask / Rabby if you prefer your own wallet)*.
3. The app automatically runs the 4-step live Sepolia onboarding:
   - Generates a client-side `secp256k1` key strictly in your browser.
   - Sponsors **`0.015 Sepolia ETH`** gas directly to your EOA via `/api/sponsor-gas`.
   - Mints & shields **`1,000 official Zama cUSDT`** (`USDTMock.mint → approve → cUSDT.wrap`).
   - Approves `CasinoVault` as your single ERC-7984 operator across all 14 games.
4. Click **Start Playing Gas-Free**. Every subsequent wager signs locally with **zero wallet popups** while preserving full FHE ACL privacy (`msg.sender === your EOA`).

---

## 2. Three Flagship On-Chain Proofs to Inspect

### A. Confidential Blackjack + Fairness X-Ray (`#blackjack`)
- Click **Deal Hand** and watch the bottom-left **FHE Live Pipeline Card** & bottom console bar narrate all 4 live steps:
  1. `ZKPoK Encrypt` (`euint64` wager encrypted in-browser)
  2. `Sepolia FHEVM` (dealer hole card stays `FHE.allowThis`-sealed)
  3. `EIP-712 ACL` (only you decrypt your 2 cards)
  4. Hit **Stand** → `Zama KMS` decrypts the showdown & `FHE.checkSignatures` verifies on Sepolia
- Click **Fairness X-Ray** (`X-Ray` button in the header or console) to inspect the raw `0x...` ciphertext handle, per-step latencies, and clickable Sepolia Etherscan links.

### B. Three Card Poker — Zero-Reveal Fold (`#three-card-poker`)
- Click **Deal 3 Cards** → your 3 cards decrypt privately via EIP-712 while the dealer's 3 cards stay sealed (`DEALER SEALED · euint8`).
- Click **Fold (Cards Stay Encrypted)** → observe **`ZERO-REVEAL · 0 KMS · Sealed`**: zero public decryption ever runs, so neither the house nor validators can ever see what you folded.

### C. Encrypted Mines (`#mines`), Keno (`#keno`), or Liar's Dice (`#liars-dice`)
- **Mines:** All 25 tile states live in one `euint32` bitmask; each click decrypts only that single bit until cashout.
- **Keno:** Both your 1–5 chosen tiles (`euint32` bitmask) and the 5-ball draw compute homomorphically.
- **Liar's Dice:** Each 5-dice cup is ACL-scoped exclusively to its owner until someone calls **Liar**.

---

## 3. Run the Local FHEVM Contract Test Suite (`86 passing`)

No private keys or RPC URLs are needed to run the full Hardhat FHEVM test suite:

```bash
cd contracts
npm install
npm test
```

Expected result: **`86 passing`** (~35s) across all 9 test suites:
- `CoreVault.test.ts` — ERC-7984 operator approval, encrypted debits/credits/escrow, session keys, dual ACL
- `ConfidentialBlackjack.test.ts` — dealer hole-card ACL isolation, soft-Ace hit/bust, forged proof rejection
- `EncryptedMines.test.ts` — `mineMask` ACL isolation, exact `K` mine popcount, forged board reveal rejection
- `HouseFastGames.test.ts` — Crash, Dice, Roulette clamps & KMS reveal verification
- `NewCasinoGames.test.ts` — Coinflip, Baccarat, Slots, Three Card Poker (`fold()` zero-reveal privacy)
- `ExtraCasinoGames.test.ts` — Plinko, Hi-Lo, Keno EV proofs, bitmask forgery rejection, `MAX_BET` clamps
- `PvPGames.test.ts` — Liar's Dice & Heads-Up Hold'em PvP + Solo-Bot ACL isolation and fold privacy
- `PropertyAndRegression.test.ts` — randomized property tests across Mines, Blackjack, 250-hand Hold'em evaluator, session keys, and Roulette
- `SecurityFixes.test.ts` — EV ≤ 0.99 regressions, `euint64` overflow clamps, PvP free-roll & timeout recovery

---

## 4. Verify Frontend Typecheck & Production Build

```bash
cd frontend
npm install
npm run lint
npm run build
```

Both `tsc -b --noEmit` and `vite build` complete cleanly with exit code `0`.
