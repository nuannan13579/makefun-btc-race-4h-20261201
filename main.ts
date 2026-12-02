// btc-race-4h: Donchian pullback swing trader on CBBTC (cbBTC/USDC, 1-min bars).
//
// Idea: BTC 1-min returns on the dev window are close to a random walk with a slight
// upward drift, and a round trip costs ~15 bps at $100 size, so small fast scalps lose
// money. The edge here is slower: buy $100 slices on a 15 bps pullback below the
// 30-bar Donchian high, take profit slice by slice at +25 bps, and let slices ride
// multi-hour uptrends by re-buying pullbacks above the last buy.
//
// v2 revision (from backtest evidence on the frozen 24h dev window, exact-fill sim):
// v1's 120 bps trailing stop sold at the dip bottom and forfeited the rally that
// followed, and its sell-skip (no sells while the 30-bar return was above +25 bps)
// delayed exits so fewer round trips completed. Both are removed. In their place:
// a dead-zone accumulation control — a new slice only at least 8 bps above or 20 bps
// below the last buy — because v1's successor (a last-buy pyramid with a 3 bps
// tolerance) bought six slices at the same flat level into the dip and lost $11.83
// on that chunk alone; the dead zone caps the same chunk at about -$3.95. A
// 100 bps high-gate (no buys more than 100 bps below the 120-bar high) replaces the
// 120-bar return gate, take profit widens to +25 bps, max position to $1000, and the
// warm-up shortens to 30 bars. Dev backtest: net PnL +$10.38, 40 trades, max DD 2.2%.
//
// Deterministic: no clock, no randomness, no network, no files. All comparisons are
// exact bigint cross-multiplications; no floating point anywhere.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const BPS = 10_000n;
const MAX_SLIPPAGE_BPS = 10_000; // fills are priced at the next bar's open; never refuse on slippage
const DONCHIAN_BARS = 30;
const WARMUP_BARS = 30;
const BUY_BPS = 15n; // pullback below the 30-bar high that triggers a buy
const TP_BPS = 25n; // take profit per slice
const HGATE_BPS = 100n; // buys only within 100 bps of the 120-bar high
const UP_STEP_BPS = 8n; // dead zone: add only this far above the last buy...
const DOWN_STEP_BPS = 20n; // ...or this far below it (never twice at the same level)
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

    // Take profit on the oldest slice at +25 bps.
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

    // Buy one $100 slice on a pullback: inside the 100 bps high-gate, outside the
    // dead zone around the last buy, position under $1000, cash for one slice.
    const posValue = state.value(symbol, qty);
    const canAdd =
      lastBuyPx === 0n || c * BPS >= lastBuyPx * (BPS + UP_STEP_BPS) || c * BPS <= lastBuyPx * (BPS - DOWN_STEP_BPS);
    if (
      state.cash >= sliceNotional &&
      posValue + sliceNotional <= maxPosQuote &&
      c * BPS >= hi120 * (BPS - HGATE_BPS) &&
      canAdd &&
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
