# Contributing to HTTPZ Casino

Thank you for your interest in contributing to **HTTPZ Casino**!

---

## Development Setup

### Prerequisites
- **Node.js** `>= 20` and **npm** `>= 10`
- Git

### 1. Smart Contracts (`contracts/`)
```bash
cd contracts
npm install
npm run compile
npm test
```
All **86** Hardhat FHEVM tests must pass before opening a pull request.

If you modify any Solidity ABI or add a contract, re-export the generated ABIs for the frontend via:
```bash
npm run deploy:local
```

### 2. Frontend (`frontend/`)
```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```
The app runs at `http://localhost:5175` with automatic `COOP`/`COEP` headers required by `@zama-fhe/sdk` TFHE WASM workers.

---

## Quality Gates Before Submitting a PR

1. **Contracts:** `cd contracts && npm run compile && npm test` (all 86+ tests passing; add regression tests in `contracts/test/` for any contract logic or invariant change).
2. **Frontend Typecheck & Build:** `cd frontend && npm run lint && npm run build` (must exit `0` with zero TypeScript errors).
3. **FHE Privacy Rules:**
   - Never use plaintext `block.timestamp` / `block.prevrandao` for hidden game outcomes — always use `FHE.randEuint*()`.
   - Always verify KMS decryption outputs with `FHE.checkSignatures(...)`.
   - Never grant `FHE.allow` to unauthorized actors or leak hidden state in events.
4. **Repository Hygiene:**
   - Never commit `.env`, `.env.local`, private keys, or large local media folders (`demo-video/` is gitignored).
   - Keep `VITE_*` variables strictly public; server secrets (`SPONSOR_PRIVATE_KEY`) belong only in server environment settings.
