import type { GameId } from '@/data/games';

export interface GamePayoutHighlight {
  label: string;
  payout: string;
  note?: string;
}

export interface GameRuleSpec {
  id: GameId;
  objective: string;
  howToPlay: readonly string[];
  controls: readonly string[];
  payouts: readonly GamePayoutHighlight[];
  tips: readonly string[];
  fheSecretTitle: string;
  fhePrivacyNote: string;
}

export interface FaqItem {
  id: string;
  category: 'Privacy' | 'Wallet' | 'Gameplay' | 'Security';
  question: string;
  answer: string;
}

export interface QuickstartStep {
  step: string;
  title: string;
  badge: string;
  description: string;
  actionLabel?: string;
  actionTab?: 'deposit' | 'unshield' | 'wallet';
}

export const QUICKSTART_STEPS: readonly QuickstartStep[] = [
  {
    step: '01',
    title: 'Get Sepolia ETH',
    badge: 'Network Gas',
    description:
      'Fund your wallet with a small amount of Ethereum Sepolia ETH to cover minting, wrapping, and optional session authorization gas.',
  },
  {
    step: '02',
    title: 'Mint USDTMock',
    badge: 'ERC-20 Faucet',
    description:
      'Open the Vault Drawer and mint free test USDTMock tokens directly on Sepolia, or test immediately in Practice mode with 1,000.00 cUSDT.',
    actionLabel: 'Open Faucet',
    actionTab: 'deposit',
  },
  {
    step: '03',
    title: 'Shield into cUSDT',
    badge: 'ERC-7984 Wrap',
    description:
      'Wrap public USDTMock 1:1 into confidential ERC-7984 cUSDT so your live balance and wager amounts remain encrypted handles on-chain.',
    actionLabel: 'Shield cUSDT',
    actionTab: 'deposit',
  },
  {
    step: '04',
    title: 'Activate 0-Popup Session & Play',
    badge: 'Scoped Signer',
    description:
      'Authorize a time-limited ephemeral session key on CasinoVault to wager across all 14 house tables without wallet popup friction.',
    actionLabel: 'Session Key',
    actionTab: 'wallet',
  },
] as const;

export const GAME_RULES: readonly GameRuleSpec[] = [
  // Originals (7)
  {
    id: 'mines',
    objective:
      'Uncover safe titanium tiles on a 5x5 grid while avoiding hidden encrypted mines, then cash out your compounded multiplier before detonating a mine.',
    howToPlay: [
      'Choose your wager (1 to 500 cUSDT) and select the number of hidden mines: 1, 3, or 5.',
      'Start the round to commit a 25-tile minefield bitmask sealed inside an on-chain euint32.',
      'Select any unopened tile to reveal it. Each safe tile multiplies your active payout.',
      'Cash out after any safe pick to lock in your winnings, or continue sweeping for higher multipliers.',
      'Revealing a hidden mine ends the round immediately and settles the remaining encrypted mine locations.',
    ],
    controls: ['Wager Input', 'Mine Count (1 / 3 / 5)', '5x5 Grid Tiles', 'Cash Out'],
    payouts: [
      { label: 'Formula', payout: '0.99 / P(clear)', note: '1.0% house edge' },
      { label: '1 Mine · 1st Safe Tile', payout: '1.03x', note: '24 of 25 safe' },
      { label: '3 Mines · 5 Safe Tiles', payout: '1.99x', note: 'Compounds per pick' },
      { label: '5 Mines · 5 Safe Tiles', payout: '3.39x', note: 'Higher volatility' },
      { label: '1 Mine · Full Clear (24/24)', payout: '24.75x', note: 'Published reference' },
    ],
    tips: [
      'One-mine runs produce steady low-variance multipliers; five-mine grids climb rapidly after three safe picks.',
      'Every unopened tile can be audited via Ciphertext X-Ray once the round settles.',
    ],
    fheSecretTitle: '25-Tile Minefield Bitmask',
    fhePrivacyNote:
      'All mine positions are packed into a single encrypted euint32 bitmask before your first click. Neither the house frontend nor mempool observers can alter or peek at unopened coordinates.',
  },
  {
    id: 'crash',
    objective:
      'Ride an accelerating multiplier curve and eject before it halts at a pre-committed encrypted crash point.',
    howToPlay: [
      'Set your stake (1 to 1,000 cUSDT) and choose a sealed auto-eject target multiplier.',
      'Lock the flight to commit the crash multiplier on-chain as encrypted euint16 basis points.',
      'Watch the telemetry curve climb from 1.00x upward in real time.',
      'Eject manually before the crash point, or let your pre-set auto-eject execute automatically.',
      'If the curve crashes before ejection, the wager is lost and the true encrypted crash limit is revealed.',
    ],
    controls: ['Wager Input', 'Auto-Eject Target', 'Launch Flight', 'Manual Eject'],
    payouts: [
      { label: 'Instant Crash (1.00x)', payout: '0.00x', note: '1.0% house edge' },
      { label: 'Auto-Eject Example (1.50x)', payout: '1.50x', note: 'Stake x exit point' },
      { label: 'Double Target (2.00x)', payout: '2.00x', note: 'Balanced risk' },
      { label: 'High Altitude (10.00x)', payout: '10.00x', note: 'High variance' },
      { label: 'Maximum Multiplier', payout: '1,000x', note: 'Hard table ceiling' },
    ],
    tips: [
      'Configure an auto-eject target before every flight to protect profits from latency or hesitation.',
      'Your sealed target is compared against the encrypted crash threshold under FHE before settlement.',
    ],
    fheSecretTitle: 'Sealed Auto-Eject & Crash Limit',
    fhePrivacyNote:
      'The round crash point is sampled and sealed inside an encrypted euint16 prior to launch. Because the limit is fixed inside ciphertext at wager commit, the curve cannot react to your manual exit timing.',
  },
  {
    id: 'plinko',
    objective:
      'Drop a cipher sphere through 8 rows of precision pins into one of 9 bottom multiplier buckets.',
    howToPlay: [
      'Select your wager (1 to 500 cUSDT) per dropped sphere.',
      'Pick a risk profile: Low, Medium, or High. Outer buckets pay more as risk increases.',
      'Press Drop to generate 8 encrypted left/right pin deflection bits inside an euint16.',
      'The sphere follows the verified binary path into buckets 0 through 8 and settles immediately.',
    ],
    controls: ['Wager Input', 'Risk Tier (Low / Med / High)', 'Drop Sphere'],
    payouts: [
      { label: 'Low Risk (8 Rows)', payout: '0.5x to 5.6x', note: '[5.6, 2.1, 1.1, 1.0, 0.5, ...]' },
      { label: 'Medium Risk (8 Rows)', payout: '0.4x to 13x', note: '[13, 3.0, 1.3, 0.7, 0.4, ...]' },
      { label: 'High Risk (8 Rows)', payout: '0.2x to 29x', note: '[29, 4.0, 1.5, 0.3, 0.2, ...]' },
      { label: 'Maximum Outer Bucket', payout: '29x', note: '1 in 256 edge landing' },
    ],
    tips: [
      'Binomial distribution concentrates drops near the center 3 buckets; High risk shifts payout weight to the far corners.',
      'Multiple spheres can animate concurrently while each maintains its own distinct ciphertext handle.',
    ],
    fheSecretTitle: '8-Row Pin Deflection Bits',
    fhePrivacyNote:
      'Each left or right bounce is determined by an encrypted bit inside an euint16. The sum of set bits deterministically maps to the exact landing bucket (0 to 8), verifiable inside Ciphertext X-Ray.',
  },
  {
    id: 'coinflip',
    objective:
      'Predict whether a fair, single-bit encrypted coin toss lands on Heads or Tails.',
    howToPlay: [
      'Choose your wager (1 to 1,000 cUSDT).',
      'Select Heads or Tails as your active call.',
      'Flip the coin to draw a single encrypted ebool from FHEVM randomness.',
      'Zama KMS verifies the result: a matching call returns 1.96x your stake.',
    ],
    controls: ['Wager Input', 'Heads / Tails Selector', 'Flip Coin'],
    payouts: [
      { label: 'Correct Call (Heads or Tails)', payout: '1.96x', note: '50.0% win probability' },
      { label: 'Incorrect Call', payout: '0.00x', note: '50.0% miss probability' },
      { label: 'House Edge', payout: '2.0%', note: 'Fixed flat payout' },
    ],
    tips: [
      'Coinflip is the simplest single-step encrypted table for verifying KMS round-trip latency on Sepolia.',
      'Each toss is statistically independent regardless of your displayed streak counter.',
    ],
    fheSecretTitle: 'Single-Bit Coin Outcome',
    fhePrivacyNote:
      'The flip outcome is generated natively as an on-chain ebool (true/false). No seed string is ever pre-shared with the browser before wager commitment.',
  },
  {
    id: 'dice',
    objective:
      'Dial a custom threshold on the 0.00 to 99.99 rail and predict whether the encrypted roll lands under or over your target.',
    howToPlay: [
      'Enter your wager (1 to 1,000 cUSDT).',
      'Choose Roll Under or Roll Over mode.',
      'Drag the target rail (or use preset bounds) to trade off win probability against multiplier.',
      'Press Roll to generate an encrypted 0 to 9999 value inside an euint16 and compare it homomorphically against your target.',
    ],
    controls: ['Wager Input', 'Roll Under / Over Toggle', 'Target Probability Rail', 'Roll Dice'],
    payouts: [
      { label: 'Formula', payout: '99 / Win Chance', note: '1.0% house edge' },
      { label: '75% Win Chance', payout: '1.32x', note: 'Low variance' },
      { label: '50% Win Chance', payout: '1.98x', note: 'Even split' },
      { label: '25% Win Chance', payout: '3.96x', note: 'Medium variance' },
      { label: '5% Win Chance (Rail Min)', payout: '19.80x', note: 'Contract supports up to 99x' },
    ],
    tips: [
      'Rolling under 50 and rolling over 50 share identical 50% odds and a 1.98x return.',
      'Lower win chances multiply variance sharply; consider setting a session loss limit in Preferences.',
    ],
    fheSecretTitle: 'Basis-Point Roll Value (0 to 9999)',
    fhePrivacyNote:
      'The contract draws an encrypted integer from 0 to 9999 in an euint16 (displayed as 0.00 to 99.99) and evaluates the inequality homomorphically on-chain before requesting threshold decryption.',
  },
  {
    id: 'hilo',
    objective:
      'Predict whether the next sealed card is higher or lower than the face-up card, chaining up to 8 calls or cashing out at any point.',
    howToPlay: [
      'Set your stake (1 to 500 cUSDT) and start a hand to reveal your opening card.',
      'Ranks run from Ace low (1) through King high (13).',
      'On cards 2 through Q, Higher wins on higher or equal rank, and Lower wins on lower or equal rank.',
      'On an Ace, Higher covers 2 through K while Lower predicts another Ace. On a King, Lower covers A through Q while Higher predicts another King.',
      'Cash out after any winning prediction to collect your cumulative multiplier, up to an 8-card streak.',
    ],
    controls: ['Wager Input', 'Deal Hand', 'Higher', 'Lower', 'Cash Out'],
    payouts: [
      { label: 'Step Formula', payout: '(0.99 x 13) / Out Count', note: '1.0% edge per step' },
      { label: '2 through Q (Equal Rank)', payout: 'Wins Both Calls', note: 'Higher/Lower or Same' },
      { label: 'Ace -> Same Ace / King -> King', payout: '12.87x Step', note: '1 of 13 single-rank hit' },
      { label: 'Streak Limit', payout: 'Up to 8 Cards', note: 'Auto-settles at 8 cleared' },
      { label: 'Published Max Payout', payout: 'Up to 120x', note: 'Cumulative chain cap' },
    ],
    tips: [
      'Middle cards (6, 7, 8) offer nearly symmetric odds around 1.60x to 1.83x per step.',
      'Banking profits after hitting one high-risk call protects your bankroll from a late streak bust.',
    ],
    fheSecretTitle: 'Next Sealed Deck Card',
    fhePrivacyNote:
      'Every upcoming card is drawn into an encrypted euint8 on-chain before you pick Higher or Lower, then revealed strictly after your directional decision is committed.',
  },
  {
    id: 'keno',
    objective:
      'Select 1 to 5 tiles on a 25-number titanium board and match as many of the 5 encrypted drawn spheres as possible.',
    howToPlay: [
      'Set your wager (1 to 500 cUSDT).',
      'Tap between 1 and 5 numbers on the 1 to 25 board, or use Auto Pick to randomize your set.',
      'Start the draw to sample 5 unique winning spheres under FHE.',
      'Your payout depends on both how many numbers you picked and how many matched the 5 drawn spheres.',
    ],
    controls: ['Wager Input', '25-Tile Number Grid', 'Auto Pick', 'Clear Board', 'Draw Spheres'],
    payouts: [
      { label: '1 Pick · 1 Hit', payout: '4.85x', note: 'Single target' },
      { label: '2 Picks · 1 / 2 Hits', payout: '1.75x / 12.0x', note: 'Balanced pair' },
      { label: '3 Picks · 1 / 2 / 3 Hits', payout: '1.10x / 4.50x / 26.0x', note: 'Mid spread' },
      { label: '4 Picks · 1 / 2 / 3 / 4 Hits', payout: '0.70x / 2.80x / 12.0x / 40.0x', note: 'High spread' },
      { label: '5 Picks · 1 / 2 / 3 / 4 / 5 Hits', payout: '0.50x / 2.15x / 7.0x / 25.0x / 50.0x', note: 'Top 50x hit' },
    ],
    tips: [
      'Fewer picks deliver higher single-hit multiples; picking 5 numbers unlocks the full 50x top payout tier.',
      'Your selected mask is stored cleanly alongside the 5 drawn spheres in the round receipt.',
    ],
    fheSecretTitle: 'Five Drawn Sphere Bitmask',
    fhePrivacyNote:
      'Five distinct numbers from 1 to 25 are sampled confidentially and encoded inside an encrypted euint32 bitmask, ensuring the draw is fixed before any sphere animation reveals it.',
  },

  // Classic Tables (7 · all pure vs. House)
  {
    id: 'blackjack',
    objective:
      'Beat the house dealer by finishing with a hand total closer to 21 without exceeding 21.',
    howToPlay: [
      'Place your stake (5 to 2,500 cUSDT) and press Deal.',
      'You receive two face-up cards; the dealer receives one face-up card and one cryptographically sealed hole card.',
      'Number cards count at face value, J/Q/K count as 10, and Aces count as 1 or 11.',
      'Choose Hit to draw another card, Stand to keep your total, or Double Down on your opening two cards to double your bet and take exactly one card.',
      'Once you stand, the dealer hole card decrypts via KMS. The dealer hits on 16 or less and stands on all 17s (both hard and soft).',
    ],
    controls: ['Wager Input', 'Deal', 'Hit', 'Stand', 'Double Down'],
    payouts: [
      { label: 'Natural Blackjack (2-Card 21)', payout: '2.50x (3:2)', note: '1.5x profit + stake' },
      { label: 'Standard Win / Dealer Bust', payout: '2.00x (1:1)', note: '1.0x profit + stake' },
      { label: 'Push (Equal Total)', payout: '1.00x', note: 'Full stake refunded' },
      { label: 'House Edge (Basic Strategy)', payout: '0.5%', note: 'Lowest table edge' },
    ],
    tips: [
      'Always verify whether the dealer upcard is weak (4, 5, or 6) before risking a bust on stiff totals (12 to 16).',
      'Dealer standing on all 17s makes Blackjack the lowest-edge classic table in the salon.',
    ],
    fheSecretTitle: 'Sealed Dealer Hole Card',
    fhePrivacyNote:
      'The dealer face-down card stays locked as an encrypted euint8 ciphertext throughout your Hit, Stand, and Double decisions. It is submitted for KMS threshold decryption only after your turn closes.',
  },
  {
    id: 'roulette',
    objective:
      'Predict which pocket (0 through 36) the ball lands in on a single-zero European wheel.',
    howToPlay: [
      'Select your chip denomination (1 to 2,000 cUSDT total exposure) and place chips on one or more felt spots.',
      'Combine inside Straight numbers (0 to 36) with Dozens (1st 12, 2nd 12, 3rd 12) or even-money Outside bets.',
      'Press Spin to draw the winning pocket (0 to 36) inside a sealed euint8.',
      'If the ball lands on green 0, only Straight bets on 0 win; all Dozen and Outside spots settle as losses.',
    ],
    controls: ['Chip Selector', 'European Felt Grid', 'Undo / Clear / Rebet', 'Spin Wheel'],
    payouts: [
      { label: 'Straight Up (Single 0 to 36)', payout: '36x (35:1)', note: '2.70% hit rate' },
      { label: 'Dozens (1st / 2nd / 3rd 12)', payout: '3x (2:1)', note: '32.43% hit rate' },
      { label: 'Red / Black', payout: '2x (1:1)', note: '48.65% hit rate' },
      { label: 'Even / Odd · 1-18 / 19-36', payout: '2x (1:1)', note: 'Zero loses outside' },
    ],
    tips: [
      'Single-zero European Roulette carries a 2.7% house edge, nearly half the edge of double-zero American wheels.',
      'Every bet type on the single-zero wheel shares the exact same 2.70% mathematical house edge.',
    ],
    fheSecretTitle: 'Encrypted Wheel Pocket (0 to 36)',
    fhePrivacyNote:
      'After all chips are placed and locked, the contract draws a single uniform euint8 modulo 37. The wheel animation smoothly decelerates into the KMS-verified pocket.',
  },
  {
    id: 'slots',
    objective:
      'Spin the 3-reel, 8-symbol mechanical Monaco drum to land matching triples or qualifying high-tier doubles across the payline.',
    howToPlay: [
      'Choose your spin wager (1 to 500 cUSDT).',
      'Press Spin to commit three weighted reel stops privately as euint8[3].',
      'The three drums lock left to right and settle automatically against the paytable.',
      'Match 3 identical symbols for top multipliers, or land 2 Cipher-7s, Diamonds, Crowns, or Cherries anywhere on the line.',
    ],
    controls: ['Wager Input', 'Spin Drum', 'Paytable Reference'],
    payouts: [
      { label: '3x Cipher-7', payout: '50x', note: 'Vault jackpot symbol' },
      { label: '3x Diamond / 3x Crown', payout: '25x / 15x', note: 'High-tier triples' },
      { label: '3x Gold Bar / 3x Bell', payout: '10x / 8x', note: 'Mid-tier triples' },
      { label: '3x Spade / Lemon / Cherry', payout: '5x / 4x / 3x', note: 'Classic triples' },
      { label: '2x Cipher-7 / Diamond / Crown', payout: '4x / 2x / 2x', note: 'Any two reels' },
      { label: '2x Cherry', payout: '1.5x', note: 'Any two reels' },
    ],
    tips: [
      'Because reel weights differ by symbol rarity, Cherries and Lemons hit most frequently while Cipher-7 holds the 50x crown.',
      'Inspect the three settled reel indices inside the Ciphertext X-Ray drawer after any spin.',
    ],
    fheSecretTitle: 'Three Weighted Reel Stops',
    fhePrivacyNote:
      'Each spin generates three encrypted euint8 reel positions (euint8[3]) using FHEVM weighted sampling before the drum begins its deceleration sequence.',
  },
  {
    id: 'baccarat',
    objective:
      'Wager on whether the Player hand, the Banker hand, or a Tie finishes closest to a total of 9 under classic Punto Banco rules.',
    howToPlay: [
      'Choose your stake (5 to 5,000 cUSDT) and pick Player, Banker, or Tie.',
      'Press Deal to draw initial two-card hands for both Player and Banker.',
      'Aces count as 1, cards 2 through 9 count at face value, and 10/J/Q/K count as 0. Only the rightmost digit counts (modulo 10).',
      'A two-card 8 or 9 is a Natural and ends the tableau immediately.',
      'Otherwise, automatic third-card drawing rules execute: Player draws on 0 to 5, and Banker follows the fixed Punto Banco chart.',
    ],
    controls: ['Wager Input', 'Player / Banker / Tie Spot', 'Deal Tableau'],
    payouts: [
      { label: 'Player Win', payout: '2.00x (1:1)', note: '1.24% edge' },
      { label: 'Banker Win', payout: '1.95x (0.95:1)', note: '5% commission · 1.06% edge' },
      { label: 'Tie Win', payout: '9.00x (8:1)', note: 'Player/Banker push on tie' },
    ],
    tips: [
      'Banker carries the lowest house edge (1.06%) even after the standard 5% commission.',
      'No manual Hit or Stand choices are required; the third-card tableau is 100% deterministic.',
    ],
    fheSecretTitle: 'Six-Card Shoe Tableau',
    fhePrivacyNote:
      'Up to six shoe cards are sealed inside an euint8[6] array and evaluated homomorphically against the full Punto Banco third-card rules before settlement decryption.',
  },
  {
    id: 'three-card-poker',
    objective:
      'Build a stronger 3-card poker hand than the house dealer (who needs Queen-high or better to qualify) with an optional Pair Plus bonus wager.',
    howToPlay: [
      'Set your Ante wager (5 to 2,000 cUSDT) and optionally add a Pair Plus side bet.',
      'Press Deal to view your 3 private cards while the dealer 3-card hand remains sealed.',
      'Choose Play (adds a matching 1x Play wager to go to showdown) or Fold (forfeits Ante, keeping your hand encrypted forever).',
      'At showdown, if the dealer does not qualify (Jack-high or lower), Ante pays 1:1 and Play pushes (returns 1x).',
      'If the dealer qualifies, the higher 3-card hand wins both Ante and Play. Straight or better also earns an automatic Ante Bonus.',
    ],
    controls: ['Ante Input', 'Pair Plus Side Bet', 'Deal', 'Play (1x)', 'Fold'],
    payouts: [
      { label: 'Pair Plus · Straight Flush', payout: '40:1 (41x)', note: 'Ante Bonus +5:1' },
      { label: 'Pair Plus · Three of a Kind', payout: '30:1 (31x)', note: 'Ante Bonus +4:1' },
      { label: 'Pair Plus · Straight', payout: '6:1 (7x)', note: 'Ante Bonus +1:1' },
      { label: 'Pair Plus · Flush / Pair', payout: '3:1 / 1:1', note: 'Independent of dealer' },
      { label: 'Dealer Q-High Qualifier', payout: 'Ante 1:1 · Play 1:1', note: 'Play pushes if no qualify' },
    ],
    tips: [
      'Classic optimal strategy against the house is to Play with Q-6-4 or stronger and Fold weaker hands.',
      'Remember that in 3-card poker, a Straight beats a Flush and Three of a Kind beats a Straight.',
    ],
    fheSecretTitle: 'Player Private Hand & Sealed Dealer Trio',
    fhePrivacyNote:
      'Both three-card hands are dealt into euint8[6]. Your cards are ACL-authorized strictly to your wallet so you can decrypt them locally. If you fold, neither your cards nor the dealer hand are ever publicly revealed.',
  },
  {
    id: 'liars-dice',
    objective:
      'Out-bluff the house dealer across 10 total dice (5 yours, 5 sealed house dice) by escalating exact face-count bids or calling LIAR on an overbid.',
    howToPlay: [
      'Lock your table stake (5 to 1,000 cUSDT) against the house.',
      'Both you and the house roll 5 six-sided dice under opaque cups. You can see only your own 5 dice.',
      'This table uses Exact Face Count (no wild ones). Bids claim at least N total dice of face F across all 10 dice.',
      'On your turn, either escalate the bid (higher quantity of any face, or same quantity of a higher face 1 to 6) or press Call LIAR.',
      'When either side calls LIAR, all 10 dice decrypt via Zama KMS. If the challenged bid count is met or exceeded, the bidder wins; otherwise the challenger wins.',
    ],
    controls: ['Table Stake', 'Quantity (+/-)', 'Face Selector (1 to 6)', 'Place Bid', 'Call LIAR!'],
    payouts: [
      { label: 'Win vs. House', payout: '2.00x', note: 'Full 1:1 double-up' },
      { label: 'Lose Challenge', payout: '0.00x', note: 'House retains stake' },
      { label: 'House Edge', payout: '0.0%', note: 'Pure vs. House skill table' },
    ],
    tips: [
      'With 5 unknown house dice and no wilds, expect on average 0.83 copies of any given face under the house cup.',
      'Bid aggressively on faces where you already hold 2 or 3 dice to force the house into risky calls.',
    ],
    fheSecretTitle: 'Five Sealed House Dice',
    fhePrivacyNote:
      'The house cup is stored on-chain in an encrypted euint8[5] vector and never transmitted in plaintext while bidding is active. KMS only decrypts the house dice after LIAR is called.',
  },
  {
    id: 'holdem',
    objective:
      'Win the table pot against the house dealer in Heads-Up Texas Hold\'em across Pre-Flop, Flop, Turn, and River streets.',
    howToPlay: [
      'Post your opening Ante (10 to 5,000 cUSDT) matched by the house to form the initial table pot.',
      'Receive 2 private hole cards while the house dealer receives 2 sealed hole cards.',
      'Act across four streets: Pre-Flop, Flop (3 community cards), Turn (4th card), and River (5th card).',
      'On each street, choose Check, Call, Raise (1x, 2x, or Pot presets), or Fold.',
      'At showdown, the strongest 5-card hand made from each player\'s 2 hole cards plus the 5 community cards takes the entire pot. Split pots return committed stakes.',
    ],
    controls: ['Ante Input', 'Check / Call', 'Raise (1x / 2x / Pot)', 'Fold'],
    payouts: [
      { label: 'Showdown Win / House Fold', payout: 'Full Table Pot', note: 'Your stake + house match' },
      { label: 'Split Pot (Tie)', payout: '1.00x Refund', note: 'Committed chips returned' },
      { label: 'Player Fold / Loss', payout: '0.00x', note: 'Folded cards stay sealed' },
      { label: 'Rake / House Edge', payout: '0.0%', note: 'Zero-rake vs. House' },
    ],
    tips: [
      'Heads-up hand values expand dramatically: top pair, pocket pairs, and Ace-high carry significant showdown equity.',
      'Folding early when missing the board preserves both your bankroll and your private hole-card information.',
    ],
    fheSecretTitle: 'Private Hole Cards (Never Leaked on Fold)',
    fhePrivacyNote:
      'Both two-card hands are encrypted inside euint8[2] handles. Your wallet receives sole ACL permission to read your hole cards. Whenever either side folds before showdown, the folded hole cards remain permanently encrypted on-chain.',
  },
] as const;

export const GAME_RULES_BY_ID: Record<GameId, GameRuleSpec> = GAME_RULES.reduce(
  (acc, rule) => {
    acc[rule.id] = rule;
    return acc;
  },
  {} as Record<GameId, GameRuleSpec>,
);

export function getGameRuleById(id: GameId): GameRuleSpec {
  return GAME_RULES_BY_ID[id];
}

export const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: 'hidden-erc7984-balance',
    category: 'Privacy',
    question: 'Why is my cUSDT balance hidden on Etherscan?',
    answer:
      'cUSDT implements the confidential ERC-7984 token standard powered by Zama FHEVM. Instead of storing plaintext uint256 integers in public storage slots, every balance and wager transfer is recorded as an encrypted euint64 ciphertext handle (a 32-byte 0x reference). Block explorers can verify that a valid state transition occurred, while only addresses granted explicit ACL permission can request decryption of their own balance.',
  },
  {
    id: 'practice-vs-sepolia',
    category: 'Gameplay',
    question: 'What is the difference between Practice mode and Sepolia mode?',
    answer:
      'Practice mode gives you an instant local 1,000.00 cUSDT bankroll with simulated ciphertext handles and zero gas fees so you can test every table rule, paytable, and UI control right away. Sepolia mode connects to the live deployed FHEVM v0.11 smart contracts on Ethereum Sepolia (Chain ID 11155111), where real USDTMock wrapping, cUSDT transfers, and Zama KMS threshold decryption proofs occur on-chain.',
  },
  {
    id: 'mint-and-shield',
    category: 'Wallet',
    question: 'How do I mint USDTMock and shield it into cUSDT?',
    answer:
      'Open the Wallet & Vault Drawer from the top utility bar (Deposit / Faucet tab). Mint free test USDTMock (ERC-20) to your address, then run the 1:1 Shield (wrap) action to convert public USDTMock into confidential ERC-7984 cUSDT inside the CasinoVault ecosystem. Both tokens are testnet-only assets with no real monetary value.',
  },
  {
    id: 'unshield-usdt',
    category: 'Wallet',
    question: 'How do I unshield cUSDT back into public USDT?',
    answer:
      'Switch to the Unshield tab inside the Vault Drawer, enter the cUSDT amount you want to release, and confirm the unwrap request. On Sepolia, the confidential token contract verifies your encrypted balance homomorphically, requests a KMS decryption proof for the exact withdrawal amount, and releases matching public ERC-20 USDTMock back to your wallet.',
  },
  {
    id: 'kms-decryption-latency',
    category: 'Privacy',
    question: 'Why is there brief latency during Zama KMS decryption?',
    answer:
      'When a round finishes (such as revealing a Blackjack dealer hole card or verifying a Liar\'s Dice challenge), no single server holds the decryption key. Instead, a decentralized threshold network of Zama KMS nodes computes partial decryptions and returns an attested cryptographic proof back to the smart contract. On Sepolia testnet this round-trip typically completes in a few seconds.',
  },
  {
    id: 'session-key-security',
    category: 'Security',
    question: 'How secure is the Zero-Popup Session Key?',
    answer:
      'The Zero-Popup Session Key is an ephemeral, browser-held key authorized solely for bounded gameplay transactions against CasinoVault with a finite expiration window (6 hours by default). It cannot extract your master wallet private key, and you can switch back to Direct wallet signing or revoke the active session key immediately inside the Vault Drawer.',
  },
  {
    id: 'all-games-vs-house',
    category: 'Gameplay',
    question: 'Why are all 14 tables played strictly against the House?',
    answer:
      'Every game in HTTPZ Casino, including Liar\'s Dice and Heads-Up Texas Hold\'em, settles strictly against the automated on-chain CasinoVault (backed by 3,000,000 cUSDT testnet liquidity). Pure vs. House architecture guarantees instant seating at any hour with zero lobby waiting, zero opponent stalling or collusion, and deterministic cryptographic settlement.',
  },
  {
    id: 'audio-and-mobile',
    category: 'Gameplay',
    question: 'Does HTTPZ Casino support audio controls and mobile devices?',
    answer:
      'Yes. Every screen, drawer, and 3D table stage is built responsively from 360px phones up to widescreen desktop monitors, with touch-friendly controls and a dedicated mobile navigation bar. Open Preferences anytime to toggle Master SFX, fine-tune the 0% to 100% volume slider, enable ambient lounge audio, turn on Reduced Motion, or set a session loss limit.',
  },
] as const;
