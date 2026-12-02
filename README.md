[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/nuannan13579/makefun-btc-race-4h-20261201/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/nuannan13579/makefun-btc-race-4h-20261201/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

# btc-race-4h — Donchian pullback swing trader (CBBTC)

Entry for the make.fun bounty
[btc-race-4h-20261201-1000](https://make.fun/bounty/btc-race-4h-20261201-1000):
a 4-hour scalp race on cbBTC/USDC, 1-minute bars, $1000 paper USDC, long only.

## Strategy

BTC 1-minute returns on the dev window are close to a random walk with a slight
upward drift, and a $100 round trip costs ~15 bps in fees + slippage + impact, so
fast small scalps lose money. This bot trades slower swings instead:

- **Buy** $100 slices on a 9 bps pullback below the 30-bar Donchian high, only
  within 150 bps of the 120-bar high (no buying into a hard grind down), only
  outside a dead zone around the last buy: at least 8 bps above it or 15 bps below
  it, so the bot never stacks slices at the same flat level — and never while the
  last 5 bars fell more than 30 bps (falling-knife filter).
- **Take profit** slice by slice at +17 bps above each slice's entry, oldest first.
- **Caps**: $1000 max position, one order per bar at most, $100 minimum slice.

v3 retunes v2 for this round's dev window (tighter TP 17 bps / buy 9 bps, dead-zone
down-step 15 bps, plus the falling-knife filter) and rejects a -70 bps stop-loss
and a volatility-adaptive TP on backtest evidence — see the header of `main.ts`.
v2 (previous round, placed) is the baseline commit in git history; v1 also had a
120 bps trailing stop, a sell-skip in strong uptrends, a 120-bar return gate and
an $800 cap, all removed after backtesting showed they cost money.

## Files

- `main.ts` — the bot (Node 22 erasable TypeScript, stdlib only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's bars-replay shim.
- `.makefun/owner.json` — claim file naming the payout wallet.

## Local grade (dev window)

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/this/repo --driver process --json
```

v2 baseline on this round's dev window: net PnL **+$16.94**, 76 trades, max
drawdown 2.86% (exact-fill backtest).
v3: net PnL **+$23.29**, 138 trades, max drawdown 2.67%, win rate 90.9% (after the v3.1 high-gate widening; v3.0 was +$22.21 / 2.78%).
Cross-check on the previous round's dev window: v3 **+$10.30** vs v2 **+$10.38**,
so the retune is not fitted to one window alone.

## Determinism

No clock, no randomness, no network, no files. All decisions are pure functions
of the bars seen so far.
