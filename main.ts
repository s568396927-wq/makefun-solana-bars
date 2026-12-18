// Conservative EMA-cross bot for Solana hourly bars replay (v2).
// Long only. Enter when the fast EMA is clearly above the slow EMA after
// a warm-up; leave on a cross back down. Small weight per symbol so one
// bad coin cannot sink the book. Deterministic: no clock, no randomness.
import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const FAST = 2 / 13;        // 12-bar EMA smoothing
const SLOW = 2 / 49;        // 48-bar EMA smoothing
const WARMUP = 50;          // bars before any signal counts
const WEIGHT = 0.08;        // 8% of equity per position
const MAX_POSITIONS = 5;
const ENTER_EDGE = 1.004;   // fast must beat slow by 0.4%
const EXIT_EDGE = 0.998;    // exit once fast is 0.2% under slow

interface Sym { fast: number; slow: number; n: number; last: number; prevFast: number; }
const syms = new Map<string, Sym>();
const entryClose = new Map<string, number>();   // close at buy signal, for stop-loss
const STOP = 0.92;                              // -8% from entry close

await runBars({
  onBatch(state, batch) {
    const orders: OrderInput[] = [];
    const equity = Number((batch.account as any).equity_quote_units ?? '0');
    const held = new Map<string, any>(
      ((batch.account as any).positions ?? []).map((p: any) => [p.symbol, p]),
    );

    for (const bar of batch.bars as any[]) {
      const close = Number(bar.c);
      if (!(close > 0)) continue;
      let s = syms.get(bar.symbol);
      if (!s) { s = { fast: close, slow: close, n: 0, last: close, prevFast: close }; syms.set(bar.symbol, s); }
      s.n++;
      s.last = close;
      s.prevFast = s.fast;
      s.fast += (close - s.fast) * FAST;
      s.slow += (close - s.slow) * SLOW;
      if (s.n <= WARMUP) continue;

      const pos = held.get(bar.symbol);
      if (pos) {
        const entry = entryClose.get(bar.symbol);
        const stopped = entry !== undefined && close < entry * STOP;
        if (s.fast < s.slow * EXIT_EDGE || stopped) {
          orders.push({ side: 'sell', symbol: bar.symbol, qty: BigInt(pos.qty), max_slippage_bps: 10000 });
          entryClose.delete(bar.symbol);
        }
      } else if (s.fast > s.slow * ENTER_EDGE
                 && close > s.slow                 // price itself in uptrend
                 && s.fast > s.prevFast            // fast EMA still rising
                 && equity > 0
                 && held.size < MAX_POSITIONS && orders.length < MAX_POSITIONS) {
        const notional = BigInt(Math.floor(equity * WEIGHT));
        if (notional > 0n) {
          orders.push({ side: 'buy', symbol: bar.symbol, notional_quote_units: notional, max_slippage_bps: 3000 });
          entryClose.set(bar.symbol, close);
        }
      }
    }
    return orders;
  },
});
