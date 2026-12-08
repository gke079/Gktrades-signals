import { TickRow } from './overBands';

export interface RankedOverAnalysis {
  rank: Array<{ n: number; d: number }>;
  entry: number;
  side: 'UNDER 6' | 'OVER 3';
  key: string;
}

export function analyseRankedOver(rows: TickRow[]): RankedOverAnalysis | null {
  if (rows.length < 1000) return null;
  const count = Array<number>(10).fill(0);
  for (const r of rows.slice(-1000)) {
    if (r.d >= 0 && r.d <= 9) count[r.d] += 1;
  }
  const rank = count
    .map((n, d) => ({ n, d }))
    .sort((a, b) => b.n - a.n || a.d - b.d);

  if (
    rank[0].n - rank[1].n < 10 ||
    rank[1].n === rank[2].n ||
    rank[2].n === rank[3].n
  ) {
    return null;
  }

  return {
    rank,
    entry: rank[2].d,
    side: rank[1].d <= 4 ? 'UNDER 6' : 'OVER 3',
    key: rank
      .slice(0, 3)
      .map((x) => x.d)
      .join(':'),
  };
}
