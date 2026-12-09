import { Candle } from './candleEngines';
import { TickRow } from './overBands';

export interface SimMarketSpec {
  symbol: string;
  name: string;
  pip: number;
  base: number;
  vol: number;
  intervalSec: number;
}

export const SIM_VOLATILITIES: SimMarketSpec[] = [
  { symbol: 'R_10', name: 'Volatility 10 Index', pip: 3, base: 6421.142, vol: 0.32, intervalSec: 2 },
  { symbol: 'R_25', name: 'Volatility 25 Index', pip: 3, base: 2814.912, vol: 0.45, intervalSec: 2 },
  { symbol: 'R_50', name: 'Volatility 50 Index', pip: 4, base: 194.2845, vol: 0.055, intervalSec: 2 },
  { symbol: 'R_75', name: 'Volatility 75 Index', pip: 4, base: 128450.3214, vol: 22.5, intervalSec: 2 },
  { symbol: 'R_100', name: 'Volatility 100 Index', pip: 2, base: 1482.65, vol: 0.65, intervalSec: 2 },
  { symbol: '1HZ10V', name: 'Volatility 10 (1s) Index', pip: 2, base: 6412.84, vol: 0.35, intervalSec: 1 },
  { symbol: '1HZ25V', name: 'Volatility 25 (1s) Index', pip: 2, base: 421512.18, vol: 34.2, intervalSec: 1 },
  { symbol: '1HZ50V', name: 'Volatility 50 (1s) Index', pip: 2, base: 238192.44, vol: 28.4, intervalSec: 1 },
  { symbol: '1HZ75V', name: 'Volatility 75 (1s) Index', pip: 2, base: 5120.72, vol: 1.4, intervalSec: 1 },
  { symbol: '1HZ100V', name: 'Volatility 100 (1s) Index', pip: 2, base: 814.29, vol: 0.48, intervalSec: 1 },
];

export function generateSimHistory(spec: SimMarketSpec, count = 2000): TickRow[] {
  const now = Math.floor(Date.now() / 1000);
  const rows: TickRow[] = [];
  let p = spec.base;
  // Bias digit distribution slightly per symbol so setup scanners find qualifying markets realistically
  const biasOffset = SIM_VOLATILITIES.findIndex((s) => s.symbol === spec.symbol);
  for (let i = 0; i < count; i++) {
    const step = (Math.random() - 0.5) * spec.vol * 2;
    p = Math.max(0.1, p + step);
    const q = p.toFixed(spec.pip);
    let d = Number(q.at(-1));
    if (biasOffset === 0) {
      if (d <= 3 && Math.random() < 0.35) d = 8;
      else if (Math.random() < 0.08) d = 7;
    } else if (biasOffset === 1) {
      if (d >= 6 && Math.random() < 0.35) d = 1;
      else if (Math.random() < 0.08) d = 2;
    } else if (biasOffset === 2) {
      if (Math.random() < 0.14) d = 1;
      else if (Math.random() < 0.1) d = 3;
    } else if (biasOffset === 3) {
      if (d % 2 !== 0 && Math.random() < 0.22) d = [0, 2, 4, 6, 8][Math.floor(Math.random() * 5)];
      if (Math.random() < 0.03) d = 6;
    } else if (biasOffset === 4) {
      if (d % 2 === 0 && Math.random() < 0.22) d = [1, 3, 5, 7, 9][Math.floor(Math.random() * 5)];
      if (Math.random() < 0.03) d = 7;
    }
    const fixedQ = q.slice(0, -1) + String(d);
    rows.push({
      q: fixedQ,
      d,
      t: now - (count - i) * spec.intervalSec,
    });
  }
  return rows;
}

export function generateSimCandles(spec: SimMarketSpec, count = 300): Candle[] {
  const now = Math.floor(Date.now() / 1000);
  const currentMinute = now - (now % 60);
  const candles: Candle[] = [];
  let price = spec.base;

  for (let i = 0; i < count; i++) {
    const epoch = currentMinute - (count - 1 - i) * 60;
    const open = price;
    // Create realistic swing waves that occasionally hit Bollinger + RSI extremes
    const wave = Math.sin(i * 0.28) * spec.vol * 4.5;
    const delta = wave + (Math.random() - 0.5) * spec.vol * 3;
    const close = Math.max(0.1, open + delta);
    const high = Math.max(open, close) + Math.random() * spec.vol * 1.5;
    const low = Math.min(open, close) - Math.random() * spec.vol * 1.5;
    price = close;
    candles.push({
      epoch,
      open: Number(open.toFixed(spec.pip)),
      high: Number(high.toFixed(spec.pip)),
      low: Number(low.toFixed(spec.pip)),
      close: Number(close.toFixed(spec.pip)),
    });
  }
  return candles;
}
