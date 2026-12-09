import { Candle } from './candleEngines';

export type MacdHistState =
  | 'dark-green'
  | 'faded-green'
  | 'faded-red'
  | 'solid-red';

export interface MacdPoint {
  macd: number | null;
  signal: number | null;
  hist: number | null;
  state: MacdHistState | null;
}

export interface OnlyUpMacdAnalysis {
  ready: boolean;
  qualifies: boolean;
  state: MacdHistState | null;
  stateLabel: string;
  macd: number | null;
  signal: number | null;
  hist: number | null;
  prevHist: number | null;
  slope: number;
  score: number;
}

function computeEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null);
  if (values.length < period) return out;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
  }
  let ema = sum / period;
  out[period - 1] = ema;

  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function computeMacdSeries(
  candles: Candle[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): MacdPoint[] {
  const closes = candles.map((c) => c.close);
  const emaFast = computeEmaSeries(closes, fast);
  const emaSlow = computeEmaSeries(closes, slow);

  const macdLine: Array<number | null> = closes.map((_, i) => {
    const f = emaFast[i];
    const s = emaSlow[i];
    return f !== null && s !== null ? f - s : null;
  });

  const validMacd: number[] = [];
  const validIndices: number[] = [];
  for (let i = 0; i < macdLine.length; i++) {
    const v = macdLine[i];
    if (v !== null) {
      validMacd.push(v);
      validIndices.push(i);
    }
  }

  const signalOnValid = computeEmaSeries(validMacd, signalPeriod);
  const signalLine: Array<number | null> = Array(candles.length).fill(null);
  for (let j = 0; j < validIndices.length; j++) {
    signalLine[validIndices[j]] = signalOnValid[j];
  }

  const out: MacdPoint[] = [];
  let prevHist: number | null = null;

  for (let i = 0; i < candles.length; i++) {
    const macd = macdLine[i];
    const signal = signalLine[i];
    if (macd === null || signal === null) {
      out.push({ macd, signal: null, hist: null, state: null });
      continue;
    }
    const hist = macd - signal;
    let state: MacdHistState | null = null;
    if (prevHist !== null) {
      if (hist >= 0) {
        state = hist > prevHist ? 'dark-green' : 'faded-green';
      } else {
        state = hist > prevHist ? 'faded-red' : 'solid-red';
      }
    }
    prevHist = hist;
    out.push({ macd, signal, hist, state });
  }

  return out;
}

export function macdStateLabel(state: MacdHistState | null): string {
  switch (state) {
    case 'dark-green':
      return 'Dark Green (Bullish Rising)';
    case 'faded-red':
      return 'Faded Red (Bearish Fading)';
    case 'faded-green':
      return 'Faded Green (Bullish Fading)';
    case 'solid-red':
      return 'Solid Red (Bearish Falling)';
    default:
      return 'Calculating MACD…';
  }
}

export function analyseOnlyUpMacd(candles: Candle[]): OnlyUpMacdAnalysis {
  if (candles.length < 40) {
    return {
      ready: false,
      qualifies: false,
      state: null,
      stateLabel: 'Collecting 1m candles…',
      macd: null,
      signal: null,
      hist: null,
      prevHist: null,
      slope: 0,
      score: 0,
    };
  }

  const series = computeMacdSeries(candles);
  const last = series[series.length - 1];
  const prev = series[series.length - 2];
  const lastPrice = candles[candles.length - 1]?.close || 1;

  if (
    !last ||
    last.hist === null ||
    last.macd === null ||
    last.signal === null ||
    !prev ||
    prev.hist === null ||
    !last.state
  ) {
    return {
      ready: false,
      qualifies: false,
      state: null,
      stateLabel: 'Warming up MACD (12, 26, 9)…',
      macd: null,
      signal: null,
      hist: null,
      prevHist: null,
      slope: 0,
      score: 0,
    };
  }

  const slope = last.hist - prev.hist;
  const qualifies =
    last.state === 'faded-red' || last.state === 'dark-green';
  const normalizedSlope = (slope / Math.max(0.0001, lastPrice)) * 10000;
  const score = qualifies
    ? (last.state === 'dark-green' ? 10 : 6) + Math.max(0, normalizedSlope)
    : -Math.abs(normalizedSlope);

  return {
    ready: true,
    qualifies,
    state: last.state,
    stateLabel: macdStateLabel(last.state),
    macd: last.macd,
    signal: last.signal,
    hist: last.hist,
    prevHist: prev.hist,
    slope,
    score,
  };
}
