#!/usr/bin/env node
/**
 * HTTPZ Casino — Frontend Property-Based & Regression Test Suite
 *
 * Zero-dependency Node.js test suite (uses Node 24 native TS stripping).
 * Uses a seeded Mulberry32 PRNG so every property run is 100% deterministic in CI.
 *
 * Run: node /home/michael/zama/frontend/scripts/property-tests.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CCHIP_DECIMALS, CCHIP_SCALE, DENOMS, EXTRA_DENOMS, denomFor, toChipUnits } from '../src/lib/chips.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND_ROOT = path.resolve(__dirname, '..')

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32)
// ---------------------------------------------------------------------------
function createPrng(seed) {
  let a = seed >>> 0
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randInt(rng, min, maxInclusive) {
  return min + Math.floor(rng() * (maxInclusive - min + 1))
}

// ---------------------------------------------------------------------------
// Minimal Test Harness
// ---------------------------------------------------------------------------
let passedTests = 0
let failedTests = 0
let totalAssertions = 0

function test(name, fn) {
  try {
    const count = fn()
    passedTests++
    if (typeof count === 'number') totalAssertions += count
    console.log(`  PASS  ${name}${typeof count === 'number' ? ` (${count} checks)` : ''}`)
  } catch (err) {
    failedTests++
    console.error(`  FAIL  ${name}`)
    console.error(`        ${err instanceof Error ? err.stack || err.message : String(err)}`)
  }
}

console.log('HTTPZ Casino — Frontend Property & Regression Suite\n')

// ===========================================================================
// 1. StrictMode Duplicate Ledger Key Regression & Property Tests (BJ-001, MN-001)
// ===========================================================================

// Exact reducer semantics used in BlackjackTable.tsx & MinesTable.tsx:
// setHistory((h) => (h.some((r) => r.id === entry.id) ? h : [entry, ...h.slice(0, 9)]))
function appendLedgerEntry(history, entry) {
  return history.some((r) => r.id === entry.id) ? history : [entry, ...history.slice(0, 9)]
}

test('Regression: useVerifiedLedger + BlackjackTable.tsx & MinesTable.tsx guard against StrictMode duplicate ledger keys', () => {
  const ledgerSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/games/useVerifiedLedger.ts'), 'utf8')
  const bjSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/games/BlackjackTable.tsx'), 'utf8')
  const mnSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/games/MinesTable.tsx'), 'utf8')

  const dedupePattern = /prev\.some\(\(r\)\s*=>\s*r\.id\s*===\s*entry\.id\)\s*\?\s*prev\s*:\s*\[entry,\s*\.\.\.prev\]\.slice\(0,\s*maxItems\)/
  assert.match(ledgerSrc, dedupePattern, 'useVerifiedLedger.ts must deduplicate by entry.id and cap at maxItems')
  assert.match(bjSrc, /useVerifiedLedger<SettledHandRecord>\(10\)/, 'BlackjackTable.tsx must use useVerifiedLedger(10)')
  assert.match(mnSrc, /useVerifiedLedger<SettledMinesRecord>\(10\)/, 'MinesTable.tsx must use useVerifiedLedger(10)')
  assert.match(bjSrc, /addHistory\(entry\)/, 'BlackjackTable.tsx must append via addHistory(entry)')
  assert.match(mnSrc, /addHistory\(entry\)/, 'MinesTable.tsx must append via addHistory(entry)')

  // Ensure counter increment happens outside the state updater (not inside setEntries callback)
  assert.match(bjSrc, /const nextNum = \+\+roundCounterRef\.current/, 'BlackjackTable must increment roundCounterRef outside updater')
  assert.match(mnSrc, /const nextNum = \+\+roundCounterRef\.current/, 'MinesTable must increment roundCounterRef outside updater')

  // Verify explicit BJ-001 / MN-001 StrictMode double-invocation behavior
  let bjHist = []
  const bj001 = { id: 'BJ-001', roundNum: 1 }
  bjHist = appendLedgerEntry(bjHist, bj001)
  bjHist = appendLedgerEntry(bjHist, bj001) // StrictMode double-invoke
  assert.equal(bjHist.length, 1)
  assert.equal(bjHist[0].id, 'BJ-001')

  let mnHist = []
  const mn001 = { id: 'MN-001', roundNum: 1 }
  mnHist = appendLedgerEntry(mnHist, mn001)
  mnHist = appendLedgerEntry(mnHist, mn001) // StrictMode double-invoke
  assert.equal(mnHist.length, 1)
  assert.equal(mnHist[0].id, 'MN-001')

  return 11
})

test('Property: 500 random round-ID sequences with StrictMode double-invocations have 0 duplicates & len <= 10', () => {
  const rng = createPrng(0x5eed_b1ac)
  const prefixes = ['BJ', 'MN']
  let checks = 0

  for (let trial = 0; trial < 500; trial++) {
    const prefix = prefixes[trial % prefixes.length]
    let history = []
    const seqLen = randInt(rng, 1, 35)
    let counter = 0

    for (let step = 0; step < seqLen; step++) {
      // Mix sequential new IDs, replayed existing IDs, and random colliding IDs
      const mode = rng()
      let roundNum
      if (mode < 0.6) {
        roundNum = ++counter
      } else if (mode < 0.85 && history.length > 0) {
        roundNum = history[randInt(rng, 0, history.length - 1)].roundNum
      } else {
        roundNum = randInt(rng, 1, Math.max(3, counter + 2))
      }

      const entry = {
        id: `${prefix}-${String(roundNum).padStart(3, '0')}`,
        roundNum,
        step,
      }

      const alreadyPresent = history.some((r) => r.id === entry.id)

      // Simulate React 18/19 StrictMode double-invocation of updater
      const afterFirst = appendLedgerEntry(history, entry)
      const afterSecond = appendLedgerEntry(afterFirst, entry)

      // Idempotence: second invocation with same entry MUST be a no-op
      assert.deepEqual(afterSecond, afterFirst, `Trial ${trial} step ${step}: StrictMode double-invoke mutated state`)

      // Strict length cap <= 10
      assert.ok(afterSecond.length <= 10, `Trial ${trial} step ${step}: length ${afterSecond.length} > 10`)

      // Zero duplicate IDs
      const ids = afterSecond.map((r) => r.id)
      const uniqueIds = new Set(ids)
      assert.equal(uniqueIds.size, ids.length, `Trial ${trial} step ${step}: duplicate IDs in [${ids.join(', ')}]`)

      // Ordering: if entry was new, it must be at index 0
      if (!alreadyPresent) {
        assert.equal(afterSecond[0].id, entry.id, `Trial ${trial} step ${step}: new entry not prepended`)
      }

      history = afterSecond
      checks++
    }
  }

  return checks
})

// ===========================================================================
// 2. StakePicker denomFor Regression & Property Tests (50, 250, arbitrary)
// ===========================================================================
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/

test('Regression: denomFor(50) & denomFor(250) return dedicated denominations (not "1" fallback)', () => {
  const oneDenom = DENOMS.find((d) => d.value === 1)
  assert.ok(oneDenom, 'DENOMS must include denomination 1')

  const d50 = denomFor(50)
  assert.equal(d50.value, 50)
  assert.equal(d50.label, '50')
  assert.notEqual(d50.base, oneDenom.base, 'denomFor(50) must not fall back to 1-chip base color')
  assert.match(d50.base, HEX_COLOR_RE)
  assert.match(d50.edge, HEX_COLOR_RE)
  assert.match(d50.ink, HEX_COLOR_RE)

  const d250 = denomFor(250)
  assert.equal(d250.value, 250)
  assert.equal(d250.label, '250')
  assert.notEqual(d250.base, oneDenom.base, 'denomFor(250) must not fall back to 1-chip base color')
  assert.notEqual(d250.base, d50.base, 'denomFor(250) must have distinct base color from denomFor(50)')
  assert.match(d250.base, HEX_COLOR_RE)
  assert.match(d250.edge, HEX_COLOR_RE)
  assert.match(d250.ink, HEX_COLOR_RE)

  // Verify every standard & extra denomination resolves cleanly
  for (const d of [...DENOMS, ...EXTRA_DENOMS]) {
    const resolved = denomFor(d.value)
    assert.deepEqual(resolved, d, `denomFor(${d.value}) should return exact entry`)
  }

  return 13 + DENOMS.length + EXTRA_DENOMS.length
})

test('Property: 500 random positive stakes always return valid color, label, and non-"1" fallback', () => {
  const rng = createPrng(0x57a4_ec01)
  let checks = 0

  for (let i = 0; i < 500; i++) {
    let stake
    const bucket = i % 5
    if (bucket === 0) {
      // Dedicated & standard stakes including 50 and 250
      const known = [1, 5, 10, 25, 50, 100, 250, 500]
      stake = known[randInt(rng, 0, known.length - 1)]
    } else if (bucket === 1) {
      // Random positive integers in [2, 10000]
      stake = randInt(rng, 2, 10000)
    } else if (bucket === 2) {
      // Small fractional stakes < 0.1
      stake = Number((0.001 + rng() * 0.098).toFixed(3))
    } else if (bucket === 3) {
      // Medium fractional stakes in [0.1, 100)
      stake = Number((0.1 + rng() * 99.9).toFixed(2))
    } else {
      // Large arbitrary stakes
      stake = randInt(rng, 501, 1_000_000)
    }

    const d = denomFor(stake)
    assert.equal(d.value, stake, `stake=${stake}: returned value mismatch`)
    assert.ok(typeof d.label === 'string' && d.label.length > 0, `stake=${stake}: empty label`)
    assert.match(d.base, HEX_COLOR_RE, `stake=${stake}: invalid base color ${d.base}`)
    assert.match(d.edge, HEX_COLOR_RE, `stake=${stake}: invalid edge color ${d.edge}`)
    assert.match(d.ink, HEX_COLOR_RE, `stake=${stake}: invalid ink color ${d.ink}`)

    if (stake !== 1) {
      assert.notEqual(d.label, '1', `stake=${stake}: label unexpectedly fell back to "1"`)
    }
    if (stake === 50 || stake === 250) {
      assert.equal(d.label, String(stake))
      assert.notEqual(d.base, DENOMS[0].base, `stake=${stake} must use dedicated color`)
    }

    // Also verify empty custom list fallback never throws
    const emptyListRes = denomFor(stake, [])
    assert.equal(emptyListRes.value, stake)
    assert.match(emptyListRes.base, HEX_COLOR_RE)
    checks++
  }

  return checks
})

// ===========================================================================
// 3. Favicon & COOP/COEP Headers Regression
// ===========================================================================

test('Regression: public/favicon.svg exists and index.html links it', () => {
  const faviconPath = path.join(FRONTEND_ROOT, 'public/favicon.svg')
  assert.ok(fs.existsSync(faviconPath), 'public/favicon.svg must exist')

  const svg = fs.readFileSync(faviconPath, 'utf8')
  assert.ok(svg.includes('<svg') && svg.includes('</svg>'), 'public/favicon.svg must be valid SVG markup')
  assert.ok(svg.length > 50, 'public/favicon.svg must be non-trivial')

  const indexHtml = fs.readFileSync(path.join(FRONTEND_ROOT, 'index.html'), 'utf8')
  assert.match(
    indexHtml,
    /<link[^>]*rel=["']icon["'][^>]*href=["']\/favicon\.svg["'][^>]*>/i,
    'index.html must link /favicon.svg as icon',
  )

  return 4
})

test('Regression: vercel.json & vite.config.ts declare COOP=same-origin and COEP=require-corp', () => {
  // 1. vercel.json
  const vercelRaw = fs.readFileSync(path.join(FRONTEND_ROOT, 'vercel.json'), 'utf8')
  const vercelCfg = JSON.parse(vercelRaw)
  assert.ok(Array.isArray(vercelCfg.headers) && vercelCfg.headers.length > 0, 'vercel.json must define headers')

  const allHeaders = vercelCfg.headers.flatMap((rule) => rule.headers || [])
  const coop = allHeaders.find((h) => h.key === 'Cross-Origin-Opener-Policy')
  const coep = allHeaders.find((h) => h.key === 'Cross-Origin-Embedder-Policy')
  assert.ok(coop && coop.value === 'same-origin', 'vercel.json must set Cross-Origin-Opener-Policy: same-origin')
  assert.ok(coep && coep.value === 'require-corp', 'vercel.json must set Cross-Origin-Embedder-Policy: require-corp')

  // 2. vite.config.ts
  const viteCfg = fs.readFileSync(path.join(FRONTEND_ROOT, 'vite.config.ts'), 'utf8')
  assert.match(
    viteCfg,
    /['"]Cross-Origin-Opener-Policy['"]\s*:\s*['"]same-origin['"]/,
    'vite.config.ts must declare Cross-Origin-Opener-Policy: same-origin',
  )
  assert.match(
    viteCfg,
    /['"]Cross-Origin-Embedder-Policy['"]\s*:\s*['"]require-corp['"]/,
    'vite.config.ts must declare Cross-Origin-Embedder-Policy: require-corp',
  )
  assert.match(viteCfg, /server\s*:\s*\{[\s\S]*headers/, 'vite.config.ts must attach headers to server')
  assert.match(viteCfg, /preview\s*:\s*\{[\s\S]*headers/, 'vite.config.ts must attach headers to preview')

  return 7
})

// ===========================================================================
// 4. Live-Chain FHEVM Invariants (INV-5.4: actorAddress, encryptBatch, 10^6 scaling, funded guest)
// ===========================================================================

test('Regression (INV-5.4): toChipUnits scales cUSDT by 10^6 and all 14 game tables use it', () => {
  assert.equal(CCHIP_DECIMALS, 6)
  assert.equal(CCHIP_SCALE, 1_000_000)
  assert.equal(toChipUnits(0), 0n)
  assert.equal(toChipUnits(-5), 0n)
  assert.equal(toChipUnits(NaN), 0n)
  assert.equal(toChipUnits(1), 1_000_000n)
  assert.equal(toChipUnits(25), 25_000_000n)
  assert.equal(toChipUnits(12.5), 12_500_000n)
  assert.equal(toChipUnits(1000), 1_000_000_000n)

  const tables = [
    'BlackjackTable.tsx',
    'MinesTable.tsx',
    'CrashTable.tsx',
    'DiceTable.tsx',
    'RouletteTable.tsx',
    'CoinflipTable.tsx',
    'BaccaratTable.tsx',
    'SlotsTable.tsx',
    'ThreeCardPokerTable.tsx',
    'PlinkoTable.tsx',
    'HiLoTable.tsx',
    'KenoTable.tsx',
    'LiarsDiceTable.tsx',
    'HoldemTable.tsx',
  ]

  let checks = 9
  for (const file of tables) {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/games', file), 'utf8')
    assert.match(src, /import\s*\{[^}]*toChipUnits[^}]*\}\s*from\s*['"]@\/lib\/chips['"]/, `${file} must import toChipUnits`)
    assert.match(src, /toChipUnits\(/, `${file} must scale bets via toChipUnits(...)`)
    assert.doesNotMatch(
      src,
      /fhevm\.encrypt64\(\s*BigInt\(/,
      `${file} must not pass raw unscaled BigInt(...) to fhevm.encrypt64`,
    )
    checks += 3
  }
  return checks
})

test('Regression (INV-5.4): Multi-input tables (Crash, Dice, Roulette, Coinflip, Baccarat, Plinko, Keno) use fhevm.encryptBatch', () => {
  const multiInputTables = [
    { file: 'CrashTable.tsx', fn: 'launch' },
    { file: 'DiceTable.tsx', fn: 'roll' },
    { file: 'RouletteTable.tsx', fn: 'spin' },
    { file: 'CoinflipTable.tsx', fn: 'flip' },
    { file: 'BaccaratTable.tsx', fn: 'playHand' },
    { file: 'PlinkoTable.tsx', fn: 'drop' },
    { file: 'KenoTable.tsx', fn: 'play' },
  ]
  let checks = 0
  for (const { file, fn } of multiInputTables) {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/games', file), 'utf8')
    assert.match(src, /fhevm\.encryptBatch\(/, `${file} must use fhevm.encryptBatch for ${fn}()`)
    assert.doesNotMatch(
      src,
      /Promise\.all\(\[\s*fhevm\.encrypt64\(/,
      `${file} must not split multi-input encryption across Promise.all`,
    )
    checks += 2
  }
  return checks
})

test('Regression (INV-5.4): useFhevm binds userAddress to actorAddress and uses activeWalletClient', () => {
  const fhevmSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/hooks/useFhevm.ts'), 'utf8')
  const walletSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/providers/SalonWalletProvider.tsx'), 'utf8')

  assert.match(fhevmSrc, /const activeWalletClient = wallet\.activeWalletClient/, 'useFhevm must read wallet.activeWalletClient')
  assert.doesNotMatch(fhevmSrc, /useWalletClient/, 'useFhevm must not gate SDK init on wagmi useWalletClient')
  assert.match(fhevmSrc, /walletClient:\s*activeWalletClient/, 'useFhevm must pass activeWalletClient to createZamaViemConfig')
  assert.match(fhevmSrc, /const signerAddress = wallet\.actorAddress/, 'useFhevm must bind encryption to wallet.actorAddress')
  assert.match(fhevmSrc, /userAddress:\s*signerAddress/, 'useFhevm must pass signerAddress as userAddress')
  assert.match(fhevmSrc, /encryptBatch/, 'useFhevm must expose encryptBatch')
  assert.match(walletSrc, /actorAddress:\s*signingAddress/, 'SalonWalletProvider must expose actorAddress')
  assert.match(walletSrc, /activeWalletClient/, 'SalonWalletProvider must expose activeWalletClient')
  return 8
})

// ===========================================================================
// Summary
// ===========================================================================
console.log(`\nSummary: ${passedTests} passed, ${failedTests} failed (${totalAssertions} property/regression checks)`)
if (failedTests > 0) {
  process.exit(1)
}
