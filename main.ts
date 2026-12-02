// btc-race-4h-20261201-1000: Donchian pullback swing trader on CBBTC (cbBTC/USDC, 1-min bars).
//
// Idea: BTC 1-min returns on the dev window are close to a random walk with a slight
// upward drift, and a round trip costs ~15 bps at $100 size, so small fast scalps lose
// money. The edge here is slower: buy $100 slices on a small pullback below the
// 30-bar Donchian high, take profit slice by slice at +17 bps, and let slices ride
// multi-hour uptrends by re-buying pullbacks above the last buy.
//
// v3 revision (from backtest evidence on this round's frozen 24h dev window, exact-fill sim).
// Carried over from v2 (btc-race-4h-20261129-1500, placed), then retuned for this round:
//   - TP 25 -> 17 bps and buy pullback 15 -> 9 bps: on this window the tighter exit
//     completes far more round trips (138 trades vs 76) while keeping the win rate at
//     ~91%, because most pullback bounces revert within a few bars and the wider target
//     left slices stranded through the next dip. Net PnL $16.94 -> $22.21.
//   - Dead-zone down-step 20 -> 15 bps: lets the bot re-add sooner on a shallow dip
//     without stacking at one flat level (the up-step stays 8 bps).
//   - NEW: falling-knife filter — no buys while the last 5 bars fell more than 30 bps.
//     Buying a pullback inside a sharp 5-minute slide kept catching the knife; the
//     filter skips those buys and costs nothing on this window (same 138 trades, PnL
//     $22.21 vs $22.47 without it, max DD 2.78% vs 2.84%).
//   - Rejected on evidence: a -70 bps per-slice stop-loss (PnL fell to $16.45 — it sold
//     dip bottoms, same failure as v1's trailing stop) and a volatility-adaptive TP
//     (16-28 bps by 30-bar range: $20.83, only 100 trades).
//   - v3.1 revision: high-gate 100 -> 150 bps. On this window the wider gate lets the
//     bot buy deeper pullbacks that still revert (same 138 trades, PnL $22.21 -> $23.29,
//     max DD 2.78% -> 2.67%); on the previous round's window it changes nothing ($10.30
//     either way), so it is not fitted to one window alone.
// Dev backtest this round: net PnL +$23.29, 138 trades, max DD 2.67%, win rate 90.9%.
//
// Deterministic: no clock, no randomness, no network, no files. All comparisons are
// exact bigint cross-multiplications; no floating point anywhere.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const BPS = 10_000n;
const MAX_SLIPPAGE_BPS = 10_000; // fills are priced at the next bar's open; never refuse on slippage
const DONCHIAN_BARS = 30;
const WARMUP_BARS = 30;
const BUY_BPS = 9n; // pullback below the 30-bar high that triggers a buy
const TP_BPS = 17n; // take profit per slice
const HGATE_BPS = 150n; // buys only within 150 bps of the 120-bar high (v3.1: deeper pullbacks still revert on this window)
const UP_STEP_BPS = 8n; // dead zone: add only this far above the last buy...
const DOWN_STEP_BPS = 15n; // ...or this far below it (never twice at the same level)
const KNIFE_BPS = 30n; // falling-knife filter: skip buys while the last 5 bars fell this far
const COOLDOWN_BARS = 1;
const SLICE_USD = 100n;
const MAX_POS_USD = 1000n;

interface Slice {
  entry: bigint; // decision close (raw price units) the slice was bought at
  qty: bigint; // filled qty (raw qty units)
}

let symbol = '';
let sliceNotional = 0n; // $100 in quote units
let maxPosQuote = 0n; // $1000 in quote units
const closes: bigint[] = [];
const slices: Slice[] = [];
let lastBuyPx = 0n; // decision close of the most recent buy; 0 when no slices are held
let lastAction = -99;
let pendingBuy: { clientId: string; entry: bigint } | null = null;
let pendingSell: { clientId: string } | null = null;

function positionQty(state: BarsState): bigint {
  return state.positions.get(symbol)?.qty ?? 0n;
}

function maxOf(values: readonly bigint[]): bigint {
  let m = values[0]!;
  for (const v of values) if (v > m) m = v;
  return m;
}

await runBars({
  onHello(state) {
    symbol = state.hello.symbols[0]!.symbol;
    const scale = BigInt(state.hello.capital.quote_scale);
    sliceNotional = SLICE_USD * 10n ** scale;
    maxPosQuote = MAX_POS_USD * 10n ** scale;
  },

  onBatch(state, batch: Batch): OrderInput[] {
    // Reconcile the previous bar's orders with their fills first: a slice only
    // exists once its buy actually filled, and a sell only removes what filled.
    for (const f of batch.fills) {
      if (pendingBuy !== null && f.client_id === pendingBuy.clientId) {
        if (f.status === 'filled') slices.push({ entry: pendingBuy.entry, qty: BigInt(f.qty) });
        else if (slices.length === 0) lastBuyPx = 0n; // rejected buy leaves no trace
        pendingBuy = null;
      } else if (pendingSell !== null && f.client_id === pendingSell.clientId) {
        if (f.status === 'filled') {
          let remaining = BigInt(f.qty);
          while (remaining > 0n && slices.length > 0) {
            const head = slices[0]!;
            if (head.qty > remaining) {
              head.qty -= remaining;
              remaining = 0n;
            } else {
              remaining -= head.qty;
              slices.shift();
            }
          }
          if (slices.length === 0) lastBuyPx = 0n;
        }
        pendingSell = null;
      }
    }

    const close = state.close(symbol);
    if (close === null) return [];
    closes.push(close);
    if (state.warmingUp) return [];
    if (closes.length <= WARMUP_BARS) return [];

    const i = state.seq;
    const c = close;
    const n = closes.length;
    const hi30 = maxOf(closes.slice(n - DONCHIAN_BARS - 1));
    const hi120 = maxOf(closes.slice(n - 121));

    const qty = positionQty(state);

    // Falling-knife filter: the last 5 bars' return in bps; a sharp slide means the
    // pullback is still falling, so no new buys until the slide flattens.
    const ret5 = n >= 6 ? ((c - closes[n - 6]!) * BPS) / closes[n - 6]! : 0n;
    const fallingKnife = ret5 <= -KNIFE_BPS;

    // Take profit on the oldest slice at +17 bps.
    if (slices.length > 0 && i - lastAction >= COOLDOWN_BARS) {
      const head = slices[0]!;
      if (c * BPS >= head.entry * (BPS + TP_BPS)) {
        const sellQty = head.qty < qty ? head.qty : qty;
        if (sellQty > 0n) {
          lastAction = i;
          const id = state.clientId();
          pendingSell = { clientId: id };
          return [{ side: 'sell', symbol, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id }];
        }
      }
    }

    // Buy one $100 slice on a pullback: inside the 150 bps high-gate, outside the
    // dead zone around the last buy, not into a falling knife, position under $1000,
    // cash for one slice.
    const posValue = state.value(symbol, qty);
    const canAdd =
      lastBuyPx === 0n || c * BPS >= lastBuyPx * (BPS + UP_STEP_BPS) || c * BPS <= lastBuyPx * (BPS - DOWN_STEP_BPS);
    if (
      state.cash >= sliceNotional &&
      posValue + sliceNotional <= maxPosQuote &&
      c * BPS >= hi120 * (BPS - HGATE_BPS) &&
      canAdd &&
      !fallingKnife &&
      c * BPS <= hi30 * (BPS - BUY_BPS) &&
      i - lastAction >= COOLDOWN_BARS
    ) {
      lastAction = i;
      lastBuyPx = c;
      const id = state.clientId();
      pendingBuy = { clientId: id, entry: c };
      return [{ side: 'buy', symbol, notional_quote_units: sliceNotional, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id }];
    }
    return [];
  },
});
