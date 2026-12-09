import { distribution, TickRow } from './overBands';

export type EvenOddSide = 'EVEN' | 'ODD';
export type EvenOddSignalStatus = 'ready' | 'watch' | 'none';

export interface EvenOddAnalysis {
  side: EvenOddSide;
  status: EvenOddSignalStatus;
  score: number;
  greenDigit: number | null;
  greenPct: number;
  greenOk: boolean;
  blueDigit: number | null;
  bluePct: number;
  blueSameSide: boolean;
  blueStrength: 'strong' | 'weak' | 'none';
  blueOk: boolean;
  supportDigits: number[];
  supportOk: boolean;
  enemyHighDigits: number[];
  maxEnemyPct: number;
  enemyOk: boolean;
  redDigit: number | null;
  redPct: number;
  redOk: boolean;
  summaryReason: string;
}

export interface MarketEvenOddAnalysis {
  processed: number;
  even: EvenOddAnalysis;
  odd: EvenOddAnalysis;
}

const EVEN_DIGITS = [0, 2, 4, 6, 8];
const ODD_DIGITS = [1, 3, 5, 7, 9];

function isTargetDigit(digit: number, side: EvenOddSide): boolean {
  return side === 'EVEN' ? digit % 2 === 0 : digit % 2 !== 0;
}

export function analyseEvenOddSide(
  rows: TickRow[],
  side: EvenOddSide
): EvenOddAnalysis {
  const targetDigits = side === 'EVEN' ? EVEN_DIGITS : ODD_DIGITS;
  const enemyDigits = side === 'EVEN' ? ODD_DIGITS : EVEN_DIGITS;

  if (rows.length < 1000) {
    return {
      side,
      status: 'none',
      score: 0,
      greenDigit: null,
      greenPct: 0,
      greenOk: false,
      blueDigit: null,
      bluePct: 0,
      blueSameSide: false,
      blueStrength: 'none',
      blueOk: false,
      supportDigits: [],
      supportOk: false,
      enemyHighDigits: [],
      maxEnemyPct: 0,
      enemyOk: false,
      redDigit: null,
      redPct: 0,
      redOk: false,
      summaryReason: 'Collecting 1,000 live ticks',
    };
  }

  const dist = distribution(rows);
  const greenDigit = dist.green;
  const greenPct = greenDigit !== null ? dist.percent[greenDigit] : 0;
  const greenOk =
    greenDigit !== null && isTargetDigit(greenDigit, side) && greenPct >= 11;

  const blueDigit = dist.blue;
  const bluePct = blueDigit !== null ? dist.percent[blueDigit] : 0;
  const blueSameSide = blueDigit !== null && isTargetDigit(blueDigit, side);
  const blueStrength: 'strong' | 'weak' | 'none' =
    blueDigit === null ? 'none' : bluePct >= 10.5 ? 'strong' : 'weak';
  const blueOk = blueDigit !== null && (blueSameSide || bluePct <= 10.5);

  const supportDigits = targetDigits.filter(
    (d) => d !== greenDigit && dist.percent[d] >= 10
  );
  const supportOk = supportDigits.length >= 2;

  const enemyHighDigits = enemyDigits.filter((d) => dist.percent[d] >= 10.5);
  const maxEnemyPct = Math.max(...enemyDigits.map((d) => dist.percent[d]));
  const enemyOk = enemyHighDigits.length === 0;

  const redDigit = dist.red;
  const redPct = redDigit !== null ? dist.percent[redDigit] : 0;
  const redOk =
    redDigit !== null && !isTargetDigit(redDigit, side) && redPct < 10;

  const structuralOk = greenOk && supportOk && redOk;
  let status: EvenOddSignalStatus = 'none';
  if (structuralOk && blueOk && enemyOk) {
    status = 'ready';
  } else if (structuralOk && !enemyOk) {
    status = 'watch';
  }

  const score =
    (greenOk ? (greenPct - 11) * 2.5 + 3 : 0) +
    supportDigits.length * 1.5 +
    (enemyOk ? (10.5 - maxEnemyPct) * 2 : -enemyHighDigits.length * 2) +
    (redOk ? 10 - redPct : 0) +
    (blueSameSide ? (blueStrength === 'strong' ? 2 : 1) : blueOk ? 0.5 : 0);

  let summaryReason = 'Waiting for qualifying structure';
  if (status === 'ready') {
    summaryReason = `All ${side.toLowerCase()} rules aligned · Entry on red digit ${redDigit}`;
  } else if (status === 'watch') {
    summaryReason = `Watch & observe · Enemy digit${enemyHighDigits.length > 1 ? 's' : ''} ${enemyHighDigits.join(', ')} at 10.5%+`;
  } else if (!greenOk) {
    summaryReason = `Need green bar on ${side.toLowerCase()} digit at 11%+`;
  } else if (!supportOk) {
    summaryReason = `Need 2+ support ${side.toLowerCase()} digits at 10%+`;
  } else if (!redOk) {
    summaryReason = `Need red bar on ${side === 'EVEN' ? 'odd' : 'even'} digit below 10%`;
  } else if (!blueOk) {
    summaryReason = 'Need blue bar on target side or at 10.5% and below';
  }

  return {
    side,
    status,
    score,
    greenDigit,
    greenPct,
    greenOk,
    blueDigit,
    bluePct,
    blueSameSide,
    blueStrength,
    blueOk,
    supportDigits,
    supportOk,
    enemyHighDigits,
    maxEnemyPct,
    enemyOk,
    redDigit,
    redPct,
    redOk,
    summaryReason,
  };
}

export function scanEvenOddMarket(rows: TickRow[]): MarketEvenOddAnalysis {
  return {
    processed: Math.floor(Date.now() / 1000),
    even: analyseEvenOddSide(rows, 'EVEN'),
    odd: analyseEvenOddSide(rows, 'ODD'),
  };
}

export interface EvenOddProgressState {
  armed: boolean;
  armedRed: number | null;
  lastTriggeredAt: number;
  cooldown: number;
  rounds: number;
}

export function emptyEvenOddProgress(): EvenOddProgressState {
  return {
    armed: false,
    armedRed: null,
    lastTriggeredAt: 0,
    cooldown: 0,
    rounds: 0,
  };
}

/**
 * Entry trigger:
 * 1. Moving cursor hits the red bar digit (on the opposite side of the market)
 * 2. Next tick hits another digit on that same opposite side
 * -> triggers RUN THE BOT
 */
export function stepEvenOddEntry(
  st: EvenOddProgressState,
  digit: number,
  side: EvenOddSide,
  redDigit: number | null
): boolean {
  if (redDigit === null || isTargetDigit(redDigit, side)) {
    st.armed = false;
    st.armedRed = null;
    return false;
  }

  const isOpposite = !isTargetDigit(digit, side);

  if (st.armed && st.armedRed === redDigit) {
    if (isOpposite && digit !== redDigit) {
      st.armed = false;
      st.armedRed = null;
      return true;
    }
    if (digit === redDigit) {
      return false;
    }
    st.armed = false;
    st.armedRed = null;
    return false;
  }

  if (digit === redDigit) {
    st.armed = true;
    st.armedRed = redDigit;
  } else {
    st.armed = false;
    st.armedRed = null;
  }
  return false;
}
