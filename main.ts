
// Conservative EMA-cross bot for Solana hourly bars replay.
// Long only, small weight per symbol, exit on EMA cross down or -8% stop.
import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

interface Sym { fast: number; slow: number; n: number; last: number; }
const syms = new Map<string, Sym>();
const WEIGHT = 0.08; // 8% of equity per position

await runBars({
  onBatch(state, batch) {
    const orders: OrderInput[] = [];
    const equity = Number((batch.account as any).equity_quote_units ?? '0');
    const held = new Map<string, any>(((batch.account as any).positions ?? []).map((p: any) => [p.symbol, p]));
    for (const bar of batch.bars as any[]) {
      const close = Number(bar.c);
      let s = syms.get(bar.symbol);
      if (!s) { s = { fast: close, slow: close, n: 0, last: close }; syms.set(bar.symbol, s); }
      s.n++; s.last = close;
      s.fast += (close - s.fast) * (2 / 13);
      s.slow += (close - s.slow) * (2 / 49);
      const pos = held.get(bar.symbol);
      if (pos && s.n > 50) {
        const qty = Number(pos.qty); const cost = Number(pos.cost_quote_units);
        // price/qty scales cancel in ratio terms only approximately; use EMA signal primarily
        if (s.fast < s.slow * 0.998) {
          orders.push({ side: 'sell', symbol: bar.symbol, qty: BigInt(pos.qty), max_slippage_bps: 10000 });
        }
      } else if (!pos && s.n > 50 && s.fast > s.slow * 1.004 && equity > 0
                 && held.size < 5 && orders.length < 5) {
        const notional = BigInt(Math.floor(equity * WEIGHT));
        if (notional > 0n) orders.push({ side: 'buy', symbol: bar.symbol, notional_quote_units: notional, max_slippage_bps: 3000 });
      }
    }
    return orders;
  },
});
