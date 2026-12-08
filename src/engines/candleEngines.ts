export interface Candle {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface CandleTick {
  q: number;
  t: number;
}

export interface IndicatorPoint {
  middle: number | null;
  upper: number | null;
  lower: number | null;
  rsi: number | null;
}

export interface OnlyState {
  direction: number;
  count: number;
  last: CandleTick | null;
  entered: {
    side: 'up' | 'down';
    entry: CandleTick;
    ticks: CandleTick[];
    good: boolean;
  } | null;
  usedSetup?: number | null;
}

export interface RiseState {
  last: CandleTick | null;
  side: 'up' | 'down' | null;
  armedAt: number;
  confirmed: boolean;
  count: number;
  entered: {
    side: 'up' | 'down';
    entry: CandleTick;
    ticks: CandleTick[];
    stopped?: boolean;
  } | null;
  used: number | null;
}

export interface HighLowState {
  last: CandleTick | null;
  entered: {
    side: 'up' | 'down';
    entry: CandleTick;
    ticks: CandleTick[];
    selectedTick: number;
  } | null;
  usedSetup: number | null;
}

export interface EngineEvent {
  phase: 'entry' | 'settled' | 'cancelled' | 'stop';
  side?: 'up' | 'down';
  entry?: CandleTick;
  expiry?: CandleTick;
  ticks?: CandleTick[];
  hit?: boolean;
  tied?: boolean;
  retests?: number;
  reason?: string;
  selectedTick?: number;
}

export const OnlyEngine = {
  indicators(candles: Candle[]): IndicatorPoint[] {
    const closes = candles.map((c) => c.close);
    const out: IndicatorPoint[] = [];
    let gain = 0;
    let loss = 0;

    for (let i = 0; i < closes.length; i++) {
      if (i > 0) {
        const d = closes[i] - closes[i - 1];
        if (i <= 14) {
          gain += Math.max(d, 0) / 14;
          loss += Math.max(-d, 0) / 14;
        } else {
          gain = (gain * 13 + Math.max(d, 0)) / 14;
          loss = (loss * 13 + Math.max(-d, 0)) / 14;
        }
      }

      let middle: number | null = null;
      let upper: number | null = null;
      let lower: number | null = null;
      if (i >= 19) {
        const values = closes.slice(i - 19, i + 1);
        middle = values.reduce((a, b) => a + b, 0) / 20;
        const sd = Math.sqrt(
          values.reduce((n, v) => n + (v - middle!) ** 2, 0) / 20
        );
        upper = middle + 2 * sd;
        lower = middle - 2 * sd;
      }

      const rsi =
        i < 14
          ? null
          : gain === 0 && loss === 0
            ? 50
            : loss === 0
              ? 100
              : 100 - 100 / (1 + gain / loss);

      out.push({ middle, upper, lower, rsi });
    }
    return out;
  },

  setup(candles: Candle[], epoch: number) {
    const c = candles.filter((item) => item.epoch + 60 <= epoch).slice(-500);
    if (c.length < 20 || epoch - (c[c.length - 1].epoch + 60) > 90) return null;

    const last = c[c.length - 1];
    const ind = OnlyEngine.indicators(c).at(-1);
    if (!ind || ind.upper === null || ind.lower === null || ind.rsi === null) {
      return null;
    }
    if (ind.upper === ind.lower) return null;

    let direction = 0;
    let pushes = 0;
    for (let j = c.length - 1; j > 0; j--) {
      if (c[j].epoch - c[j - 1].epoch !== 60) break;
      const d = Math.sign(c[j].close - c[j - 1].close);
      if (
        !d ||
        Math.sign(c[j].close - c[j].open) !== d ||
        (direction !== 0 && d !== direction)
      ) {
        break;
      }
      direction = d;
      pushes += 1;
    }
    if (pushes < 3) return null;

    const tolerance = (ind.upper - ind.lower) * 0.1;
    const side: 'up' | 'down' | null =
      direction === 1 && ind.rsi >= 67 && last.high >= ind.upper - tolerance
        ? 'down'
        : direction === -1 && ind.rsi <= 33 && last.low <= ind.lower + tolerance
          ? 'up'
          : null;

    return side ? { side, pushes, key: last.epoch, ...ind } : null;
  },

  trend(candles: Candle[], epoch: number): 'up' | 'down' | null {
    return OnlyEngine.setup(candles, epoch)?.side ?? null;
  },

  state(): OnlyState {
    return { direction: 0, count: 0, last: null, entered: null, usedSetup: null };
  },

  advance(
    s: OnlyState,
    tick: CandleTick,
    trend: 'up' | 'down' | null,
    setupKey: number | null = null
  ): EngineEvent[] {
    const events: EngineEvent[] = [];
    if (s.last && tick.t <= s.last.t) return events;

    if (s.last && tick.t - s.last.t > 15) {
      if (s.entered) events.push({ phase: 'cancelled', reason: 'Feed gap' });
      s.entered = null;
      s.count = 0;
      s.direction = 0;
      s.last = tick;
      return events;
    }

    if (s.entered) {
      const e = s.entered;
      const previous = e.ticks[e.ticks.length - 1] || e.entry;
      e.ticks.push(tick);
      e.good =
        e.good &&
        (e.side === 'up' ? tick.q > previous.q : tick.q < previous.q);
      if (e.ticks.length === 2) {
        events.push({
          phase: 'settled',
          side: e.side,
          entry: e.entry,
          ticks: [...e.ticks],
          hit: e.good,
          expiry: tick,
        });
        s.entered = null;
      }
    }

    if (s.last) {
      const d = Math.sign(tick.q - s.last.q);
      const side: 'up' | 'down' | null =
        s.direction === -1 && s.count >= 3 && d === 1
          ? 'up'
          : s.direction === 1 && s.count >= 3 && d === -1
            ? 'down'
            : null;
      const indicatorSide: 'up' | 'down' | null =
        setupKey !== null &&
        s.usedSetup !== setupKey &&
        ((trend === 'up' && d === 1) || (trend === 'down' && d === -1))
          ? trend
          : null;
      const trigger = setupKey === null ? side : indicatorSide;

      if (
        trigger &&
        trigger === trend &&
        !s.entered &&
        !events.some((e) => e.phase === 'settled')
      ) {
        s.usedSetup = setupKey;
        s.entered = { side: trigger, entry: tick, ticks: [], good: true };
        events.push({
          phase: 'entry',
          side: trigger,
          entry: tick,
          retests: s.count,
        });
      }

      s.count = d === 0 ? 0 : d === s.direction ? s.count + 1 : 1;
      s.direction = d;
    }

    s.last = tick;
    return events;
  },
};

export const RiseEngine = {
  state(): RiseState {
    return {
      last: null,
      side: null,
      armedAt: 0,
      confirmed: false,
      count: 0,
      entered: null,
      used: null,
    };
  },

  zone(candles: Candle[], epoch: number) {
    const c = candles.filter((item) => item.epoch + 60 <= epoch);
    if (c.length < 20 || epoch - c[c.length - 1].epoch > 150) return null;
    const b = OnlyEngine.indicators(c).at(-1);
    const last = c[c.length - 1];
    if (!b || b.upper === null || b.lower === null || b.rsi === null) return null;
    const width = b.upper - b.lower;
    if (!width) return null;

    if (b.rsi >= 60 && last.high >= b.upper - width * 0.1) {
      return { side: 'down' as const, key: last.epoch };
    }
    if (b.rsi <= 40 && last.low <= b.lower + width * 0.1) {
      return { side: 'up' as const, key: last.epoch };
    }
    return null;
  },

  trend(candles: Candle[], epoch: number, s?: RiseState): 'up' | 'down' | null {
    if (s?.side && epoch - s.armedAt <= 600) return s.side;
    return RiseEngine.zone(candles, epoch)?.side ?? null;
  },

  advance(
    s: RiseState,
    tick: CandleTick,
    allowed: 'up' | 'down' | null,
    candles: Candle[],
    duration = 2
  ): EngineEvent[] {
    const events: EngineEvent[] = [];
    if (s.last && tick.t <= s.last.t) return events;

    if (s.last && tick.t - s.last.t > 15) {
      if (s.entered || s.side) {
        events.push({
          phase: 'cancelled',
          side: s.side ?? undefined,
          reason: 'Live feed interrupted. Entry validity cannot be confirmed.',
        });
      }
      const used = s.used;
      Object.assign(s, RiseEngine.state(), { last: tick, used });
      return events;
    }

    if (s.entered) {
      const e = s.entered;
      const previous = e.ticks[e.ticks.length - 1] || e.entry;
      if (
        !e.stopped &&
        (e.side === 'up' ? tick.q < previous.q : tick.q > previous.q)
      ) {
        e.stopped = true;
        events.push({
          phase: 'stop',
          side: e.side,
          reason: `Price reversed against the ${e.side === 'up' ? 'Rise' : 'Fall'} entry. Stop further runs.`,
        });
      }
      e.ticks.push(tick);
      if (e.ticks.length === duration) {
        events.push({
          phase: 'settled',
          side: e.side,
          entry: e.entry,
          ticks: [...e.ticks],
          hit: e.side === 'up' ? tick.q > e.entry.q : tick.q < e.entry.q,
          expiry: tick,
        });
        s.entered = null;
        s.side = null;
        s.confirmed = false;
        s.count = 0;
        s.last = tick;
        return events;
      }
    }

    if (s.side && tick.t - s.armedAt > 600) {
      events.push({
        phase: 'stop',
        side: s.side,
        reason: 'Setup expired before a fresh entry. Wait for a new market.',
      });
      s.side = null;
      s.confirmed = false;
      s.count = 0;
      s.last = tick;
      return events;
    }

    const opposite = RiseEngine.zone(candles, tick.t);
    if (s.side && !s.entered && s.confirmed && opposite && opposite.side !== s.side) {
      events.push({
        phase: 'stop',
        side: s.side,
        reason: 'Bollinger / RSI conditions now favour the opposite direction.',
      });
      s.side = null;
      s.confirmed = false;
      s.count = 0;
      s.used = opposite.key;
      s.last = tick;
      return events;
    }

    if (!s.side) {
      const z = RiseEngine.zone(candles, tick.t);
      if (z && z.key !== s.used) {
        s.side = z.side;
        s.armedAt = tick.t;
        s.confirmed = false;
        s.count = 0;
        s.used = z.key;
      }
    }

    if (s.last && s.side && !s.entered) {
      const d = Math.sign(tick.q - s.last.q);
      const target = s.side === 'up' ? 1 : -1;
      if (!s.confirmed) {
        if (d === target) {
          s.confirmed = true;
          s.count = 0;
        }
      } else if (d === -target) {
        s.count += 1;
      } else if (d === target) {
        if (s.count >= 3 && allowed === s.side) {
          s.entered = { side: s.side, entry: tick, ticks: [] };
          events.push({
            phase: 'entry',
            side: s.side,
            entry: tick,
            retests: s.count,
          });
        }
        s.count = 0;
      } else {
        s.count = 0;
      }
    }

    s.last = tick;
    return events;
  },
};

export const HighLowEngine = {
  setup: OnlyEngine.setup,
  trend: OnlyEngine.trend,
  indicators: OnlyEngine.indicators,

  state(): HighLowState {
    return { last: null, entered: null, usedSetup: null };
  },

  advance(
    s: HighLowState,
    tick: CandleTick,
    side: 'up' | 'down' | null,
    setupKey: number | null = null
  ): EngineEvent[] {
    const events: EngineEvent[] = [];
    if (
      !Number.isFinite(tick.q) ||
      !Number.isFinite(tick.t) ||
      (s.last && tick.t <= s.last.t)
    ) {
      return events;
    }

    if (s.last && tick.t - s.last.t > 15) {
      if (s.entered) events.push({ phase: 'cancelled', reason: 'Feed gap' });
      s.entered = null;
      s.last = tick;
      return events;
    }

    if (s.entered) {
      const e = s.entered;
      e.ticks.push(tick);
      if (e.ticks.length === 5) {
        const values = e.ticks.map((t) => t.q);
        const selected = values[0];
        const extreme =
          e.side === 'down' ? Math.max(...values) : Math.min(...values);
        const tied = values.filter((v) => v === selected).length > 1;
        events.push({
          phase: 'settled',
          side: e.side,
          entry: e.entry,
          ticks: [...e.ticks],
          selectedTick: e.selectedTick,
          hit: selected === extreme && !tied,
          tied: selected === extreme && tied,
          expiry: tick,
        });
        s.entered = null;
      }
    }

    if (
      s.last &&
      !s.entered &&
      !events.some((e) => e.phase === 'settled') &&
      setupKey !== null &&
      s.usedSetup !== setupKey &&
      ((side === 'down' && tick.q < s.last.q) ||
        (side === 'up' && tick.q > s.last.q))
    ) {
      s.usedSetup = setupKey;
      s.entered = { side: side!, entry: tick, ticks: [], selectedTick: 1 };
      events.push({
        phase: 'entry',
        side: side!,
        entry: tick,
        selectedTick: 1,
      });
    }

    s.last = tick;
    return events;
  },
};

export const ResetEngine = {
  ...RiseEngine,
  advance(
    s: RiseState,
    tick: CandleTick,
    allowed: 'up' | 'down' | null,
    candles: Candle[]
  ): EngineEvent[] {
    return RiseEngine.advance(s, tick, allowed, candles, 5).map((event) => {
      if (event.phase === 'settled') {
        const { hit: _ignored, ...observation } = event;
        void _ignored;
        return observation;
      }
      return event;
    });
  },
};
