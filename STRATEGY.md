# STRATEGY.md — how the bot decides

## The market it faces

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY
against BTC on 15-minute candles (288 steps, 3 days). Every trade fills at
the next candle's open and pays a 0.3% fee. The score is
final BTC x (1 - worst drawdown), so a gain bought with a deep drawdown is
worth less than a smaller gain kept shallow, and an entry with no filled
trade ranks below every entry that traded. The three assets are quoted in
BTC and move together (their USD prices correlate ~0.9 with BTC), so the
real question each step is not *which* alt but *how much* alt exposure to
carry versus holding BTC.

## What the practice window showed

On the practice window (1–4 Dec 2026) the alt/BTC ratios chopped almost
flat for about 2.5 days, then ripped ~7–10% higher in the last 12 hours
while BTC fell faster in USD than the alts did. Two facts follow:

1. A per-candle momentum bot trades ~440 times, pays ~0.3% a trade, and
   scores ~0.62. Fees, not direction, are the enemy in the chop.
2. Buy-and-hold of one alt from step 0 scores 1.03–1.07, but only because
   it happened to be invested before the one rally of the window. That is
   luck, not a rule: in a window where BTC rallies instead, the same
   buy-and-hold gives the whole move back.

So the bot is built to be flat through chop and fully invested through a
real breakout, with exits that cap what a false breakout can cost.

## Rules

All money math is exact integer arithmetic (BigInt, pBTC). The bot keeps
its own ledger — BTC balance, positions, pending fills — so every order it
issues is one the replay can fill, and it never spends BTC it does not
have. No clock, no randomness, no network, no environment reads: two runs
on the same candles give byte-identical action logs.

**Entry — 24-candle range breakout.** An asset's close above the highest
of its previous 24 closes (6 hours) by more than 1% buys 60% of total
holdings. A second asset breaking out on the same step takes the remaining
free BTC (about 40%); a third cannot be afforded, which is fine — the
assets are near-perfect substitutes. No new entries in the last 4 steps:
a fill that late has no room to pay for itself.

**Exit — sold whole, never trimmed.** A position is sold 100% when any of
these fires:
- the close makes a new low of the last 24 closes (the breakout failed);
- the close falls 5% under the highest close since entry (trailing stop);
- total ledger equity falls 5% under its peak (drawdown guard), which also
  pauses new entries for the next 24 steps.

**Late probe — eligibility insurance.** If no buy has ever been placed by
step 252 (9 hours before the end), the bot buys 20% of total holdings in
the asset sitting closest to its own 48-candle high. An entry with no
filled trade takes no prize however good its score, so the probe buys
eligibility for roughly 0.2% of equity on a flat window. It is capped to
step 283 so a fill still has room to matter.

**Fill tracking.** An order decided on a step fills at the asset's next
candle open. The bot applies the fill when that asset's next line arrives
(using that line's open, exactly as the replay does) and drops the order
if the next line is later than one step on — the asset had no candle and
the replay rejected it.

## Practice-window result (local replay, exact-rules engine)

| | |
|---|---|
| Final BTC | 1.0713 |
| Worst drawdown | 1.86% |
| **Score** | **1.0514** |
| Trades | 2 (ETH buy 60%, RAY buy 40%, both at step 230, held to the end) |
| Chop half (steps 0–143) | 0 trades, score 1.0000 — flat by design |
| Synthetic flat window (chop repeated) | probe fires once, score 0.9979 |

Reference points on the same window: naive per-candle momentum 0.62,
buy-and-hold split across the three assets 1.054, buy-and-hold ETH 1.069.

## Risks and limits

- **One rally, one window.** The practice score rests on a single breakout
  late in one 3-day window. If the final window trends steadily instead
  of breaking out, the bot enters later and earns less; if it never breaks
  out, the bot finishes near 1.0 with only the probe trade.
- **Breakout lag.** Entries fill at the next open, one candle after the
  signal, so a breakout that reverses in a single candle costs the fee
  plus the reversal. The 1% margin and the 24-candle lookback are the
  defence; they were chosen on a broad plateau (thresholds 0.9–1.2% and
  sizes 50–70% all score 1.050–1.051), not on a knife edge.
- **Correlated assets.** ETH, SOL and RAY move together, so holding two of
  them is barely more diversified than holding one. The sizing (60% +
  ~40%) is effectively a single alt bet sized at ~100% of the ledger.
- **No shorting.** The bot can only be long alts or flat in BTC. In a
  window where BTC rallies hard against the alts, the best it can do is
  stay flat near 1.0.
