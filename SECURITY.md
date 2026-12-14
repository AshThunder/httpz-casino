# Security Policy & Cryptographic Threat Model

HTTPZ Casino is an end-to-end encrypted on-chain casino built on **Zama FHEVM** and **Ethereum Sepolia**. This document summarizes our threat model, verified security controls, and responsible disclosure guidelines.

---

## 1. Cryptographic & Protocol Threat Model

| Threat Vector | Mitigation in HTTPZ Casino | Verification |
|---|---|---|
| **Validators / MEV / Indexers peeking at cards, mines, or wagers** | All hidden state (`euint8`/`euint16`/`euint32`/`euint64`/`ebool`) is encrypted under Zama FHEVM and generated via on-chain `FHE.randEuint*()`. Balances use ERC-7984 `cUSDT`. | Static audit of all 15 contracts + `ConfidentialBlackjack.test.ts`, `EncryptedMines.test.ts`, `PvPGames.test.ts` |
| **House / Relayer peeking at player hands** | Direct ETH gas sponsorship (`POST /api/sponsor-gas`) funds the user's client-side EOA directly so `msg.sender === player`. No server ever holds user keys or receives FHE ACL grants. | `frontend/src/lib/fhe/localWallet.ts`, `frontend/api/sponsor-gas.ts` |
| **Forged KMS decryption / tampered reveal cleartexts** | Every reveal path calls `FHE.checkSignatures(handles, cleartexts, proof)` via `BaseCasinoGame.sol` before settling payouts. | `SecurityFixes.test.ts`, `ConfidentialBlackjack.test.ts`, `EncryptedMines.test.ts`, `ExtraCasinoGames.test.ts`, `HouseFastGames.test.ts` |
| **Folded hand leakage** | `ConfidentialThreeCardPoker.fold()` and `HeadsUpHoldem` fold paths settle without calling `FHE.makePubliclyDecryptable`, leaving folded cards encrypted permanently on-chain. | `NewCasinoGames.test.ts`, `PropertyAndRegression.test.ts`, `PvPGames.test.ts` |
| **`euint64` payout overflow / wraparound** | All games enforce homomorphic `MAX_BET` clamping on encrypted wagers inside `BaseCasinoGame` / game contracts prior to multiplier arithmetic. | `SecurityFixes.test.ts` (`INV-1.1`), `ExtraCasinoGames.test.ts` |
| **Positive-EV (+EV) edge exploits** | All multiplier tables and boundary inputs (Crash `[105, 2000]`, Dice `[5, 95]`, Plinko 3 risk tiers, Hi-Lo 8 streaks, Keno `1..5` picks) are proven `EV <= 0.99` and homomorphically clamped on-chain. | `SecurityFixes.test.ts` (`INV-4.5`, `INV-4.6`), `ExtraCasinoGames.test.ts` |
| **Underfunded PvP free-rolling & escrow lockup** | `LiarsDice` and `HeadsUpHoldem` guard against silent-zero ERC-7984 escrows (refunding P1 if P2 transfers 0) and include `ACTION_TIMEOUT` recovery (`claimTimeout`) so stalling opponents cannot lock funds. | `SecurityFixes.test.ts` (`INV-3.2`, `INV-3.3`) |
| **Unauthorized vault debits / session key hijacking** | `CasinoVault` restricts `debitPlayer`, `creditPlayer`, `escrowFromPlayer`, and `payoutFromEscrow` to authorized game contracts (`onlyAuthorizedGame`); expired/revoked session keys immediately stop resolving. | `CoreVault.test.ts`, `PropertyAndRegression.test.ts` |
| **Gas sponsor faucet draining** | `frontend/api/sponsor-gas.ts` requires an EIP-191 ownership signature with a 5-minute replay window, minimum balance check (`< 0.004 ETH`), per-address/IP cooldown (`6h`), and a hard daily ETH cap (`0.5 ETH/day`). | `frontend/api/sponsor-gas.ts` |
| **Client-side private key exposure** | Inbuilt wallet private keys are generated strictly in-browser (`generatePrivateKey()`), never transmitted over the network, and support optional WebCrypto **AES-256-GCM + PBKDF2-SHA256** (150k iterations) encryption plus 2-step local burn. | `frontend/src/lib/fhe/localWallet.ts` |

---

## 2. Verified Security Invariants & RNG Scope Note

- **Automated Invariant & Regression Verification:** Protocol invariants across arithmetic bounds, ACL non-interference, vault solvency, game EV calibration (`<= 0.99`), PvP escrow/timeout safety, and FHEVM state machines are continuously verified by **86 passing** Hardhat FHEVM tests across 9 suites, including [contracts/test/SecurityFixes.test.ts](contracts/test/SecurityFixes.test.ts) and [contracts/test/PropertyAndRegression.test.ts](contracts/test/PropertyAndRegression.test.ts):
  - **Overflow & Payout Bounds (`INV-1.1`):** Per-game homomorphic `FHE.min(rawBet, MAX_BET)` clamps prevent unchecked `euint64` wraparound across all 14 games (including high-multiplier Mines and Keno tiers).
  - **ACL Isolation & Zero-Reveal Privacy:** Dealer hole cards, 5×5 Mines bitmasks, opponent dice cups, and folded poker hands remain strictly `FHE.allowThis`-scoped; underfunded ERC-7984 bets silently transfer `0` and settle `0`.
  - **EV Calibration (`INV-4.5`, `INV-4.6`):** Every selectable Crash (`[105, 2000]`), Dice (`[5, 95]`), Plinko, Hi-Lo, and Keno tier is bounded to negative player EV (`<= 0.99`).
  - **PvP Anti-Free-Roll & Liveness (`INV-3.2`, `INV-3.3`, `INV-4.7`):** Underfunded PvP joins cannot free-roll escrowed pots, `claimTimeout` unlocks stalled matches after `ACTION_TIMEOUT`, and the `LiarsDice` solo bot resists blind-raise exploits.
- **`LiarsDice.sol` RNG Audit Note:** All 10 dice across both cups are generated strictly via encrypted `FHE.randEuint16()` (`_rollCup`, lines 363–370) with per-cup ACL isolation. `block.prevrandao` appears solely inside `_botRespond()` (line 378) to vary the solo practice bot's public bluff bid without ever accessing or revealing any encrypted dice.

---

## 3. Deployment Scope & Testnet Disclaimer

- HTTPZ Casino is currently deployed on **Ethereum Sepolia Testnet (`chainId: 11155111`)** using Zama's official testnet `cUSDTMock` ERC-7984 token (`0x4E7B06D78965594eB5EF5414c357ca21E1554491`).
- No real-money mainnet assets are accepted or custody-held. Do not reuse mainnet private keys when importing or testing testnet wallets.

---

## 4. Reporting a Vulnerability

If you discover a security vulnerability in the smart contracts, FHE ACL logic, or `/api/sponsor-gas` endpoint:
1. **Do not** open a public GitHub issue with exploit details.
2. Contact the maintainer via GitHub Security Advisories on `AshThunder/httpz-casino` with steps to reproduce, affected contract/file, and expected vs. actual behavior.
3. We aim to acknowledge reports within 48 hours and provide a fix + regression test promptly.
