[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/nuannan13579/makefun-btc-race-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/nuannan13579/makefun-btc-race-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

# btc-race-4h — Donchian pullback swing trader (CBBTC)

Entry for the make.fun bounty
[btc-race-4h-20261129-1500](https://make.fun/bounty/btc-race-4h-20261129-1500):
a 4-hour scalp race on cbBTC/USDC, 1-minute bars, $1000 paper USDC, long only.

## Strategy

BTC 1-minute returns on the dev window are close to a random walk with a slight
upward drift, and a $100 round trip costs ~15 bps in fees + slippage + impact, so
fast small scalps lose money. This bot trades slower swings instead:

- **Buy** $100 slices on a 15 bps pullback below the 30-bar Donchian high, only
  within 100 bps of the 120-bar high (no buying into a hard grind down), and only
  outside a dead zone around the last buy: at least 8 bps above it or 20 bps below
  it, so the bot never stacks slices at the same flat level.
- **Take profit** slice by slice at +25 bps above each slice's entry, oldest first.
- **Caps**: $1000 max position, one order per bar at most, $100 minimum slice.

v1 (superseded, see git history) also had a 120 bps trailing stop, a sell-skip in
strong uptrends, a 120-bar return gate and an $800 cap. Backtesting showed the
stop sold at dip bottoms and forfeited the rally, the skip delayed exits, and a
flat-level pyramid lost $11.83 on the dip chunk alone — v2 removes the stop and
the skip and adds the dead zone instead.

## Files

- `main.ts` — the bot (Node 22 erasable TypeScript, stdlib only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's bars-replay shim.
- `.makefun/owner.json` — claim file naming the payout wallet.

## Local grade (dev window)

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/this/repo --driver process --json
```

v1: net PnL **+$2.79**, 55 trades, max drawdown 1.6% (exact-fill backtest).
v2: net PnL **+$10.38**, 40 trades, max drawdown 2.2% (exact-fill backtest).

## Determinism

No clock, no randomness, no network, no files. All decisions are pure functions
of the bars seen so far.
