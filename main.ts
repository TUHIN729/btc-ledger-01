// BTC Ledger bot: patient breakout rider on ETH / SOL / RAY quoted in BTC.
//
// Idea: altcoins quoted in BTC spend most of a 3-day window chopping sideways
// inside a narrow band and then, when BTC moves hard, break out of it in a
// fast, multi-hour run. Chasing every 15-minute wiggle pays 0.3% per trade
// and bleeds the ledger dry (the naive per-candle momentum baseline scores
// ~0.62 on the practice window). So this bot does almost nothing for most of
// the window and strikes hard only when a real breakout prints:
//
//   - ENTRY: an asset's close breaks above its previous 24-candle high by
//     more than 1% (a 6-hour range breakout with a margin, not a tick over
//     the line). It buys 60% of total holdings. A second asset breaking out
//     in the same step takes the remaining free BTC (about 40%). No new
//     entries in the last 4 steps: a fill that late has no room to pay.
//   - EXIT: sell 100% when the close makes a new 24-candle low, when it
//     falls 5% under the highest close since entry (trailing stop), or when
//     the whole ledger's equity falls 5% under its peak (drawdown guard,
//     which also pauses new entries for 24 steps).
//   - PROBE: if no buy has ever been placed by step 252 (9 hours before the
//     end), buy 20% of the asset closest to its own 48-candle high. An entry
//     with no filled trade ranks below every entry that traded, so a small
//     late probe buys eligibility for about 0.2% of equity on a flat window.
//
// Everything is exact integer math (BigInt): no floats, no clock, no
// randomness, no network, no environment reads. The bot tracks its own
// ledger (BTC balance, positions, pending fills) so every decision it makes
// is one the replay can actually fill. It is fully deterministic: run it
// twice on the same candles and the action log is byte-identical.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line on stdin per
// asset per 15-minute step (order ETH, SOL, RAY), answered with exactly one
// JSON decision line before the next line is read. Prices are decimal
// integer strings in pBTC per whole unit. Trades fill at the asset's next
// candle open with a 0.3% fee. A decision on the last step never fills.
//
// Laid out like an entrant's repository: the grader runs `node /bot/main.ts`
// with this directory mounted at /bot. One file, no import, erasable
// TypeScript (node 22 runs it as it is). Lines are split on "\n" alone,
// never on a lone "\r"; every line read is answered, an empty one or one it
// cannot read with a hold.

const STEP_MS = 15 * 60_000;
const SCALE = 1_000_000_000_000n; // 1 BTC in pBTC
const FEE_NUM = 9_970n;
const FEE_DEN = 10_000n;

// Strategy constants (all in basis points where a percent is involved).
const ENTRY_N = 24; // breakout lookback: previous 24 closes (6 hours)
const ENTER_BPS = 100; // close must beat the 24-close high by > 1%
const BUY_PCT = 60n; // percent of total holdings per breakout buy
const STOP_BPS = 500; // trailing stop: 5% under the highest close since entry
const EXIT_N = 24; // exit when the close makes a new low of the last 24 closes
const GUARD_BPS = 500; // equity drawdown guard: 5% under the equity peak
const COOLDOWN_STEPS = 24; // no new entries for 24 steps after the guard trips
const PROBE_STEP = 252; // step from which the late eligibility probe may fire
const PROBE_N = 48; // probe picks the asset closest to its 48-close high
const PROBE_PCT = 20n; // probe size: 20% of total holdings
const MAX_POSITIONS = 3;
const ENTRY_CUTOFF_STEP = 283; // no new buys in the last 4 steps
const HOLD = { action: 'hold' } as const;

interface Pending {
  side: 'buy' | 'sell';
  amount: bigint; // buy: pBTC to spend; sell: quantity (1e-12 units) to sell
  t: number;
}

interface AssetView {
  closes: bigint[];
  latestClose: bigint;
  pos: bigint; // quantity held, in 1e-12 units
  pending: Pending | null;
  entryPeak: bigint; // highest close since the current position was filled
}

const ASSETS = ['ETH', 'SOL', 'RAY'] as const;

const views = new Map<string, AssetView>();
for (const a of ASSETS) {
  views.set(a, { closes: [], latestClose: 0n, pos: 0n, pending: null, entryPeak: 0n });
}

let balance = SCALE; // pBTC
let equityPeak = SCALE;
let cooldownUntil = -1;
let step = -1;
let lastT = 0;
let buysPlaced = 0;

/** Total holdings E: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = balance;
  for (const a of ASSETS) {
    const v = views.get(a)!;
    if (v.pos > 0n) e += (v.pos * v.latestClose) / SCALE;
  }
  return e;
}

/** pBTC still free to spend: balance less the spend of buys waiting to fill. */
function freeBalance(): bigint {
  let reserved = 0n;
  for (const a of ASSETS) {
    const p = views.get(a)!.pending;
    if (p !== null && p.side === 'buy') reserved += p.amount;
  }
  return balance - reserved;
}

/** Issue a buy of pct% of E for this asset, capped by the free BTC balance. */
function tryBuy(v: AssetView, e: bigint, pctWanted: bigint, t: number): object {
  let spend = (e * pctWanted) / 100n;
  const avail = freeBalance();
  if (spend > avail) spend = avail;
  if (spend <= 0n) return HOLD;
  let pct = (spend * 100n) / e;
  if (pct < 20n) return HOLD;
  if (pct > 100n) pct = 100n;
  v.pending = { side: 'buy', amount: (e * pct) / 100n, t };
  buysPlaced += 1;
  return { action: 'buy', pct: Number(pct) };
}

/** Sell the whole position of this asset. */
function sellAll(v: AssetView, t: number): object {
  if (v.pos <= 0n) return HOLD;
  v.pending = { side: 'sell', amount: v.pos, t };
  return { action: 'sell', pct: 100 };
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the
 * replay: not JSON, a price that is not a U64 decimal of at most 20 digits)
 * is answered hold, so it stays in lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !ASSETS.includes(asset as (typeof ASSETS)[number]) ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const v = views.get(asset)!;
  const tt = t as number;
  const op = BigInt(open);
  const cl = BigInt(close);
  if (tt !== lastT) {
    step += 1;
    lastT = tt;
  }

  // The order decided on this asset's previous line filled at this candle's
  // open only when this is the very next step. A later line means the asset
  // had no candle at the next step and the order was rejected: drop it.
  // (The fill price is this line's open, exactly as the replay fills it.)
  if (v.pending !== null) {
    const p = v.pending;
    v.pending = null;
    if (tt === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const q = (((p.amount * FEE_NUM) / FEE_DEN) * SCALE) / op;
        if (q > 0n) {
          balance -= p.amount;
          v.pos += q;
          v.entryPeak = 0n;
        }
      } else {
        const proceeds = ((p.amount * op) / SCALE) * FEE_NUM / FEE_DEN;
        balance += proceeds;
        v.pos -= p.amount;
        v.entryPeak = 0n;
      }
    }
  }

  v.latestClose = cl;
  v.closes.push(cl);
  if (v.pos > 0n && cl > v.entryPeak) v.entryPeak = cl;

  // Equity peak and the drawdown guard, judged on every line.
  const e = totalHoldings();
  if (e > equityPeak) equityPeak = e;
  const guardTripped = e * 10_000n < equityPeak * (10_000n - BigInt(GUARD_BPS));
  if (guardTripped && step > cooldownUntil) cooldownUntil = step + COOLDOWN_STEPS;
  const cooling = step <= cooldownUntil;

  const hist = v.closes;
  const n = hist.length;

  // --- Exits: a position is sold whole, never trimmed. ---
  if (v.pos > 0n) {
    let low = hist[hist.length - 1];
    const from = Math.max(0, hist.length - EXIT_N);
    for (let i = from; i < hist.length; i++) if (hist[i] < low) low = hist[i];
    const stopHit = cl * 10_000n < v.entryPeak * (10_000n - BigInt(STOP_BPS));
    if (stopHit || cl <= low || guardTripped) return sellAll(v, tt);
    return HOLD;
  }

  // --- Entries. ---
  if (cooling) return HOLD;
  if (v.pending !== null) return HOLD; // a buy is already waiting to fill
  let held = 0;
  for (const a of ASSETS) if (views.get(a)!.pos > 0n) held += 1;
  if (held >= MAX_POSITIONS) return HOLD;
  if (step > ENTRY_CUTOFF_STEP) return HOLD;

  let breakout = false;
  if (n > ENTRY_N) {
    let hi = hist[hist.length - ENTRY_N - 1];
    for (let i = hist.length - ENTRY_N - 1; i < hist.length - 1; i++) {
      if (hist[i] > hi) hi = hist[i];
    }
    breakout = cl * 10_000n > hi * (10_000n + BigInt(ENTER_BPS));
  }
  if (breakout) return tryBuy(v, e, BUY_PCT, tt);

  // --- Late probe: guarantee at least one filled trade. ---
  // Fires once, only when no buy was ever placed and the window is nearly
  // over (and early enough that the fill still has room to matter), for the
  // asset sitting closest to its own 48-candle high (ratios compared by
  // cross-multiplication, so no float ever touches a price).
  if (buysPlaced === 0 && step >= PROBE_STEP && step <= ENTRY_CUTOFF_STEP && n > PROBE_N) {
    // Each asset's 48-close high (the 48 closes before its latest one),
    // computed once here so the comparison below stays a plain loop.
    let bestAsset = '';
    let bestClose = 0n;
    let bestHi = 1n;
    for (const a of ASSETS) {
      const w = views.get(a)!;
      if (w.closes.length <= PROBE_N) continue;
      let hi48 = w.closes[w.closes.length - PROBE_N - 1];
      for (let i = w.closes.length - PROBE_N - 1; i < w.closes.length - 1; i++) {
        if (w.closes[i] > hi48) hi48 = w.closes[i];
      }
      if (bestAsset === '' || w.latestClose * bestHi > bestClose * hi48) {
        bestAsset = a;
        bestClose = w.latestClose;
        bestHi = hi48;
      }
    }
    if (bestAsset === asset) return tryBuy(v, e, PROBE_PCT, tt);
  }

  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
