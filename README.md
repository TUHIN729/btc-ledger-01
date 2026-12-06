# btc-ledger-01

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/TUHIN729/btc-ledger-01/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/TUHIN729/btc-ledger-01/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A patient breakout bot for make.fun's BTC Ledger: it trades ETH, SOL and RAY against BTC on 15-minute candles, striking only on confirmed 24-candle range breakouts with 60% of holdings, exiting on trailing stops and a 5% equity drawdown guard. Practice score 1.0514 BTC.

Altcoins quoted in BTC spend most of a 3-day window chopping sideways inside a narrow band, then break out of it in a fast, multi-hour run when BTC moves hard. Chasing every 15-minute wiggle pays a 0.3% fee per trade and bleeds the ledger dry — the naive per-candle momentum baseline scores about 0.62 on the practice window. This bot does almost nothing for most of the window and strikes hard only when a real breakout prints: a close above the previous 24-candle high by more than 1% buys 60% of total holdings (a second asset breaking out in the same step takes the remaining free BTC), and positions are sold whole on a new 24-candle low, a 5% trailing stop, or a 5% ledger drawdown. If no buy has ever fired by step 252, it takes a small 20% probe in the asset closest to its own 48-candle high, so the entry always clears the one-filled-trade bar. Everything is exact integer math (BigInt) — no floats, no clock, no randomness, no network — so two runs on the same candles produce byte-identical action logs. See STRATEGY.md for the full decision rules.

## Run it

```sh
node main.ts
```

`main.ts` reads one JSON candle line per asset per 15-minute step on stdin (`{"asset":"ETH","t":...,"open":"...","high":"...","low":"...","close":"...","volume":"0"}`, prices as decimal integer strings in pBTC) and writes exactly one JSON decision line per input line before reading the next: `{"action":"hold"}` or `{"action":"buy","pct":N}` / `{"action":"sell","pct":N}`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=ecdsgx0z&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
