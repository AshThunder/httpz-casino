# HTTPZ Casino — Technical Architecture

This document details how **HTTPZ Casino** executes **14 hidden-information casino games** end-to-end on Ethereum Sepolia using **Zama FHEVM (`@fhevm/solidity 0.11.1`)**, **Official Zama ERC-7984 `cUSDT`**, and a **gas-sponsored self-custodial browser client** (`viem` + `@zama-fhe/sdk@3.9.2`).

---

## 1. End-to-End Encrypted Wager Lifecycle

Every live Sepolia round follows a 4-stage cryptographic pipeline — surfaced live in the UI via `FheLivePipelineCard` and inspectable post-round inside **Fairness X-Ray**:

```text
Browser (TFHE WASM)               Ethereum Sepolia (FHEVM)               Zama KMS Network
───────────────────               ────────────────────────               ────────────────
1. Encrypt wager & inputs
   + generate ZKPoK proof
   (externalEuint64 / euint32) ──► 2. FHE.fromExternal(enc, proof)
                                      CasinoVault.debitPlayer() [ERC-7984]
                                      FHE.randEuint*() generates cards /
                                      mines / dice / pockets on-chain
                                      FHE.allowThis(hiddenState)
                                      FHE.allow(playerCards, playerEOA)
                                              │
                                              ├── (Multi-step private read) ──► 3a. EIP-712 userDecrypt()
                                              │                                     Player decrypts ONLY
                                              │                                     their own cards/cup
                                              │
                                              └── (Showdown / Cashout / Spin) ─► 3b. FHE.makePubliclyDecryptable()
                                                                                     KMS threshold decryption
                                                                                     returns (cleartexts, proof)
                                                                                            │
4. Submit reveal tx ◄───────────────────────────────────────────────────────────────────────┘
   FHE.checkSignatures(handles, cleartexts, proof)
   CasinoVault.creditPlayer() [ERC-7984 encrypted payout]
```

### Key Cryptographic Guarantees
- **Zero Off-Chain RNG:** All 14 games generate outcomes via on-chain `FHE.randEuint8()`, `FHE.randEuint16()`, `FHE.randEuint32()`, or `FHE.randEbool()`.
- **Strict ACL Separation:** Hidden state (dealer Blackjack hole card, 25-bit Mines bitmask, dealer Three Card Poker hand, opponent Liar's Dice cup, opponent Hold'em hole cards) is granted **only** `FHE.allowThis(...)` until the rules permit reveal.
- **Zero-Reveal Fold:** In `ConfidentialThreeCardPoker` and `HeadsUpHoldem`, folding settles the pot **without** calling `FHE.makePubliclyDecryptable`, leaving folded cards permanently encrypted on-chain (`0` KMS decrypts).
- **On-Chain Proof Verification:** Every reveal/settlement function verifies Zama KMS threshold signatures via `FHE.checkSignatures(handles, cleartexts, proof)` inside `BaseCasinoGame.sol`.

---

## 2. Smart Contract Architecture

### Core Shared Infrastructure (`contracts/contracts/`)
- **`cUSDTMock` (Official Zama Sepolia ERC-7984 Wrapper):** `0x4E7B06D78965594eB5EF5414c357ca21E1554491` (`6` decimals, wraps `USDTMock` `0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0` 1:1). Stores all player and house balances as `euint64` ciphertexts.
- **`CasinoVault.sol`:**
  - Holds the **`3,000,000 cUSDT`** house bankroll.
  - Acts as the **single ERC-7984 operator** for all 14 games (one `setOperator` approval per player covers the entire casino).
  - Maintains the authorized game registry (`isAuthorizedGame`) and optional **Session Key Registry** (`registerSessionKey`, `revokeSessionKey`, `resolveActor`) for external browser wallets.
  - Exposes `debitPlayer` / `creditPlayer` for the 12 house-banked games and `escrowFromPlayer` / `payoutFromEscrow` for the 2 PvP / Solo-Bot games (`LiarsDice`, `HeadsUpHoldem`).
- **`BaseCasinoGame.sol` & `CasinoACL` (`interfaces/ICasinoVault.sol`):**
  - Shared `FHE.fromExternal` wager debit/escrow helpers, homomorphic `MAX_BET` clamping (preventing `euint64` overflow), `FHE.checkSignatures` proof verification wrappers, and dual-actor ACL helpers (`allowThisAndActors`).

### Contract Categories
| Category | Contracts | State Model |
|---|---|---|
| **Single-Turn House Games (8)** | `SealedCrash`, `ConfidentialDice`, `ConfidentialRoulette`, `ConfidentialCoinflip`, `ConfidentialBaccarat`, `ConfidentialSlots`, `ConfidentialPlinko`, `ConfidentialKeno` | Submit ZKPoK bet → encrypted RNG + homomorphic payout math → `makePubliclyDecryptable` → KMS `checkSignatures` reveal |
| **Multi-Step House Games (4)** | `ConfidentialBlackjack`, `EncryptedMines`, `ConfidentialThreeCardPoker`, `ConfidentialHiLo` | Private intermediate state (`FHE.allowThis` / player `userDecrypt`) across Hit/Stand, Tile Click/Cashout, Play/Fold, Higher/Lower streaks |
| **PvP & Solo-Bot Games (2)** | `LiarsDice`, `HeadsUpHoldem` | Per-seat ACL isolation, escrowed pots, `ACTION_TIMEOUT` anti-stall recovery, and unconditional fold privacy |

---

## 3. Why Direct ETH Sponsorship (Not a Meta-Tx Relayer)

In Zama FHEVM, `FHE.fromExternal(input, proof)` and `FHE.allow(handle, account)` bind cryptographic access control to **`msg.sender`**. If a centralized relayer submitted transactions on a player's behalf as an authorized actor, that relayer would gain ACL permission to decrypt the player's private cards and balances.

HTTPZ Casino solves gasless onboarding **without breaking Zero House Sight**:
1. The browser generates a fresh `secp256k1` private key strictly client-side (`frontend/src/lib/fhe/localWallet.ts`) and optionally encrypts it at rest with **WebCrypto AES-256-GCM + PBKDF2-SHA256 (150,000 iterations)**.
2. The client proves EOA ownership via an EIP-191 timestamped signature to `POST /api/sponsor-gas` (`frontend/api/sponsor-gas.ts`).
3. The serverless sponsor drips **`0.015 Sepolia ETH`** directly to the user's EOA (auto-refilling below `0.004 ETH`, enforcing per-address/IP cooldowns and a daily ETH cap).
4. Every casino transaction is signed locally by the player's own EOA (`msg.sender === player`), so **no server ever touches the player's private key or FHE ACL permissions**.

---

## 4. Frontend & Real-Time FHE Telemetry

- **Pure `viem` + `@zama-fhe/sdk@3.9.2`** (`frontend/src/lib/fhe/fheClient.ts`, `liveAdapters.ts`):
  - Enforces a `0.05 gwei` minimum Sepolia priority fee floor (`resolveFastSepoliaFees`) to prevent PublicNode `2 wei` mempool stalls.
  - Automatically retries transient Zama testnet relayer `503` blips with exponential backoff.
  - Requires `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (`frontend/vercel.json` & `frontend/vite.config.ts`) for multi-threaded TFHE WASM workers.
- **Real-Time Telemetry & Persistence** (`frontend/src/lib/fhe/fheTelemetry.ts`, `frontend/src/store/casinoStore.tsx`):
  - Tracks live per-step durations (ZKPoK encrypt, Sepolia confirmation, EIP-712 ACL decrypt, KMS `checkSignatures`) across desktop (`FheLivePipelineCard`), mobile (`FheMobileTelemetryStrip`), and the **Fairness X-Ray** drawer.
  - Persists user bet history (`httpz_casino_v2_my_bets`), X-Ray proof records (`httpz_casino_v2_xray_feed`), preferences, and unencrypted inbuilt wallet sessions across page reloads.
- **3D WebGL Tables (`frontend/src/components/three/`):**
  - Custom Three.js PBR stages across all 14 games with responsive mobile touch raycasting, matte anti-glare card materials, and graceful 2D fallbacks when WebGL is unavailable.
