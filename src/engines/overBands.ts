export interface TickRow {
  q: string;
  d: number;
  t: number;
}

export interface DigitDistribution {
  counts: number[];
  percent: number[];
  green: number | null;
  blue: number | null;
  yellow: number | null;
  red: number | null;
}

export interface BandAnalysisResult {
  ready: boolean;
  barrier: number;
  entryMin?: number;
  gainLimit?: number;
  red?: number | null;
  trigger?: number;
}

export interface MarketBandAnalysis {
  processed: number;
  high: BandAnalysisResult | null;
  low: BandAnalysisResult | null;
  under: BandAnalysisResult | null;
  reverse: BandAnalysisResult | null;
}

export type BandName = 'high' | 'low' | 'under' | 'reverse';

export function distribution(rows: TickRow[]): DigitDistribution {
  const sample = rows.slice(-1000);
  const counts = Array<number>(10).fill(0);
  for (const r of sample) {
    if (r.d >= 0 && r.d <= 9) counts[r.d] += 1;
  }
  const percent = counts.map((n) => (sample.length ? (n / sample.length) * 100 : 0));
  const maxVal = Math.max(...counts);
  const minVal = Math.min(...counts);
  const leaders = counts.flatMap((n, d) => (n === maxVal ? [d] : []));
  const least = counts.flatMap((n, d) => (n === minVal ? [d] : []));
  const rank = counts
    .map((n, d) => ({ n, d }))
    .sort((a, b) => b.n - a.n || a.d - b.d);

  return {
    counts,
    percent,
    blue: rank[1].n > rank[2].n && rank[0].n > rank[1].n ? rank[1].d : null,
    yellow: rank[8].n < rank[7].n && rank[9].n < rank[8].n ? rank[8].d : null,
    green: leaders.length === 1 ? leaders[0] : null,
    red: least.length === 1 ? least[0] : null,
  };
}

export type DigitMomentumDirection = 'up' | 'down' | 'flat';

export interface DigitMomentumEntry {
  digit: number;
  direction: DigitMomentumDirection;
  delta: number;
}

export function digitMomentum(rows: TickRow[]): DigitMomentumEntry[] {
  const sample = rows.slice(-1000);
  if (sample.length < 20) {
    return Array.from({ length: 10 }, (_, digit) => ({
      digit,
      direction: 'flat' as const,
      delta: 0,
    }));
  }

  const recentSize = Math.max(10, Math.floor(sample.length * 0.25));
  const recent = sample.slice(-recentSize);
  const prior = sample.slice(0, -recentSize);

  const recentCounts = Array<number>(10).fill(0);
  const priorCounts = Array<number>(10).fill(0);

  for (const r of recent) {
    if (r.d >= 0 && r.d <= 9) recentCounts[r.d] += 1;
  }
  for (const r of prior) {
    if (r.d >= 0 && r.d <= 9) priorCounts[r.d] += 1;
  }

  return Array.from({ length: 10 }, (_, digit) => {
    const recentPct = (recentCounts[digit] / recent.length) * 100;
    const priorPct = prior.length ? (priorCounts[digit] / prior.length) * 100 : recentPct;
    const delta = recentPct - priorPct;
    const direction: DigitMomentumDirection =
      delta > 0.05 ? 'up' : delta < -0.05 ? 'down' : 'flat';
    return { digit, direction, delta };
  });
}

export function scanOverBandsLocal(
  rows: TickRow[],
  highSel: 'auto' | number,
  lowSel: 'auto' | number,
  tool: 'over' | 'reversal'
): MarketBandAnalysis {
  const processed = Math.floor(Date.now() / 1000);
  const recentRows = rows.slice(tool === 'reversal' ? -1000 : -2000);
  const recent = distribution(recentRows);
  const prior = distribution(recentRows.slice(-2000, -1000));

  // Higher risk: Over 5-7
  let high: BandAnalysisResult | null = null;
  if (
    recentRows.length >= 1000 &&
    recent.green !== null &&
    recent.green <= 3 &&
    recent.red !== null
  ) {
    const candidates = highSel === 'auto' ? [5, 6, 7] : [highSel];
    for (const barrier of candidates) {
      if (recent.red > barrier) {
        high = {
          ready: true,
          barrier,
          entryMin: barrier + 1,
          red: recent.red,
        };
        break;
      }
    }
  }

  // Lower risk: Over 0-3
  let low: BandAnalysisResult | null = null;
  if (
    recentRows.length >= 2000 &&
    recent.counts.slice(0, 4).every((n) => n <= 105)
  ) {
    const gainLimit = 1;
    const noSurge = !recent.counts
      .slice(0, 4)
      .some((n, i) => (n - prior.counts[i]) / 10 >= gainLimit);
    if (noSurge) {
      const candidates = lowSel === 'auto' ? [0, 1, 2, 3] : [lowSel];
      let chosen = candidates[0];
      let lowestSum = Infinity;
      for (const b of candidates) {
        const riskDigits = recent.counts.slice(0, b + 1).reduce((a, c) => a + c, 0);
        if (riskDigits < lowestSum) {
          lowestSum = riskDigits;
          chosen = b;
        }
      }
      low = {
        ready: true,
        barrier: chosen,
        gainLimit,
      };
    }
  }

  // Reversal Under 6
  let under: BandAnalysisResult | null = null;
  if (
    recentRows.length >= 1000 &&
    recent.green !== null &&
    recent.green < 6 &&
    recent.blue !== null &&
    recent.blue < 6 &&
    recent.red !== null &&
    recent.red >= 6 &&
    recent.yellow !== null &&
    recent.yellow >= 6
  ) {
    under = {
      ready: true,
      barrier: 6,
      red: recent.red,
    };
  }

  // Reversal Over 3
  let reverse: BandAnalysisResult | null = null;
  if (
    recentRows.length >= 1000 &&
    recent.green !== null &&
    recent.green > 3 &&
    recent.blue !== null &&
    recent.blue > 3 &&
    recent.red !== null &&
    recent.red <= 3 &&
    recent.yellow !== null &&
    recent.yellow <= 3
  ) {
    reverse = {
      ready: true,
      barrier: 3,
      red: recent.red,
    };
  }

  return { processed, high, low, under, reverse };
}
