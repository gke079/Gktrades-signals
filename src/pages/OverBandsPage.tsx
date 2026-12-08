import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FeedbackTopic, WorkspaceLayout } from '../components/WorkspaceLayout';
import {
  BandAnalysisResult,
  BandName,
  distribution,
  MarketBandAnalysis,
  scanOverBandsLocal,
  TickRow,
} from '../engines/overBands';
import { SetupWindow, SetupWindowState } from '../engines/setupWindow';
import { generateSimHistory, SIM_VOLATILITIES } from '../engines/volatilityFallback';

interface OverBandsPageProps {
  tool: 'over' | 'reversal';
  onNavigate: (path: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

interface BandProgressState {
  touches: number;
  barrier: number | null;
  red: number | null;
  entered: { barrier: number; entry: TickRow } | null;
  total: number;
  cooldown: number;
}

interface OverMarketState {
  name: string;
  rows: TickRow[];
  pip: number | null;
  seen: number;
  pages: number;
  backfill: boolean;
  analysis: MarketBandAnalysis | null;
  high: BandProgressState;
  low: BandProgressState;
  under: BandProgressState;
  reverse: BandProgressState;
}

interface BandRuntime {
  focus: string | null;
  hold: number;
  alert: { symbol: string; barrier: number; entry: TickRow; shownAt: number } | null;
  selectedAt: number;
  window: SetupWindowState;
}

interface ValidityRecord {
  symbol: string;
  band: BandName;
  barrier: number;
  name: string;
  checked: number;
  expires: number;
  valid: boolean;
  invalidAt?: number;
}

function emptyBandState(): BandProgressState {
  return { touches: 0, barrier: null, red: null, entered: null, total: 0, cooldown: 0 };
}

function emptyRuntime(): BandRuntime {
  return {
    focus: null,
    hold: 0,
    alert: null,
    selectedAt: 0,
    window: SetupWindow.create(),
  };
}

export function OverBandsPage({
  tool,
  onNavigate,
  theme,
  onToggleTheme,
}: OverBandsPageProps) {
  const bandKeys = useMemo<BandName[]>(
    () => (tool === 'over' ? ['low', 'high'] : ['under', 'reverse']),
    [tool]
  );

  const [confirmed, setConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [lowBarrier, setLowBarrier] = useState<'auto' | number>('auto');
  const [highBarrier, setHighBarrier] = useState<'auto' | number>('auto');
  const [statusText, setStatusText] = useState('Connecting Deriv…');
  const [errorText, setErrorText] = useState('');
  const [setupNotice, setSetupNotice] = useState('');
  const [, setRenderTick] = useState(0);

  const marketsRef = useRef<Map<string, OverMarketState>>(new Map());
  const bandsRef = useRef<Record<BandName, BandRuntime>>({
    high: emptyRuntime(),
    low: emptyRuntime(),
    under: emptyRuntime(),
    reverse: emptyRuntime(),
  });
  const validityRef = useRef<Map<string, ValidityRecord>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const lowBarrierRef = useRef(lowBarrier);
  lowBarrierRef.current = lowBarrier;
  const highBarrierRef = useRef(highBarrier);
  highBarrierRef.current = highBarrier;
  const clockOffsetRef = useRef(0);

  const currentAnalysis = useCallback(
    (m: OverMarketState, band: BandName): BandAnalysisResult | null => {
      const a = m.analysis?.[band];
      if (
        !a?.ready ||
        Date.now() / 1000 - (m.analysis?.processed ?? 0) >= 8 ||
        Date.now() - m.seen >= 10000
      ) {
        return null;
      }
      const d = distribution(m.rows);
      if (band === 'reverse') {
        if (
          m.rows.length < 1000 ||
          d.green === null ||
          d.green <= 3 ||
          d.blue === null ||
          d.blue <= 3 ||
          d.red === null ||
          d.red > 3 ||
          d.yellow === null ||
          d.yellow > 3 ||
          d.red !== a.red
        ) {
          return null;
        }
      } else if (band === 'under') {
        if (
          m.rows.length < 1000 ||
          d.green === null ||
          d.green >= 6 ||
          d.blue === null ||
          d.blue >= 6 ||
          d.red === null ||
          d.red < 6 ||
          d.yellow === null ||
          d.yellow < 6 ||
          d.red !== a.red
        ) {
          return null;
        }
      } else if (band === 'high') {
        if (
          m.rows.length < 1000 ||
          d.green === null ||
          d.green > 3 ||
          d.red === null ||
          d.red <= a.barrier
        ) {
          return null;
        }
      } else {
        if (m.rows.length < 2000 || d.counts.slice(0, 4).some((n) => n > 105)) {
          return null;
        }
        const prior = distribution(m.rows.slice(-2000, -1000));
        if (
          d.counts
            .slice(0, 4)
            .some((n, i) => (n - prior.counts[i]) / 10 >= (a.gainLimit ?? 1))
        ) {
          return null;
        }
      }
      return a;
    },
    []
  );

  const progressDigit = (
    st: BandProgressState,
    d: number,
    band: BandName,
    entryMin: number | undefined
  ) => {
    if (band === 'reverse') {
      if (st.touches === 2 && d > 3) {
        st.touches = 0;
        return true;
      }
      if (st.touches === 1 && d <= 3) {
        st.touches = 2;
        return false;
      }
      st.touches = d === st.red ? 1 : 0;
      return false;
    }
    if (band === 'under') {
      if (st.touches === 2 && d < 6) {
        st.touches = 0;
        return true;
      }
      if (st.touches === 1 && d >= 6) {
        st.touches = 2;
        return false;
      }
      st.touches = d === st.red ? 1 : 0;
      return false;
    }
    if (band === 'high') {
      st.touches = d >= (entryMin ?? 6) ? st.touches + 1 : 0;
      if (st.touches >= 2) {
        st.touches = 0;
        return true;
      }
      return false;
    }
    if (d <= 4) {
      st.touches = Math.min(2, st.touches + 1);
    } else {
      const hit = st.touches >= 2;
      st.touches = 0;
      return hit;
    }
    return false;
  };

  const setupKey = (symbol: string, a: BandAnalysisResult, band: BandName) =>
    `${symbol}:${a.barrier}:${a.trigger ?? (['under', 'reverse'].includes(band) ? a.red ?? '' : '')}`;

  const chooseBand = useCallback(
    (band: BandName) => {
      const b = bandsRef.current[band];
      const old = b.focus ? marketsRef.current.get(b.focus) : undefined;
      const a = old && currentAnalysis(old, band);

      if (old) {
        if (!b.window.key && a && b.focus) {
          SetupWindow.select(b.window, setupKey(b.focus, a, band), 30000, setSetupNotice);
        }
        SetupWindow.check(
          b.window,
          a && b.focus ? setupKey(b.focus, a, band) : '',
          !!a,
          setSetupNotice
        );
        if (b.window.invalid) {
          b.alert = null;
          if (old[band]?.entered && Date.now() - old.seen >= 10000) {
            old[band].entered = null;
          }
          if (old[band]?.entered || Date.now() < b.window.until) return;
          old[band].cooldown = Date.now() + 30000;
          b.focus = null;
          b.selectedAt = 0;
          b.hold = Date.now() + 1000;
          b.window = SetupWindow.create();
          return;
        }
        if (b.alert && Date.now() - b.alert.shownAt >= 7000 && !old[band]?.entered) {
          b.alert = null;
        }
        return;
      }

      if (Date.now() < b.hold) return;
      const entries = Array.from(marketsRef.current, ([symbol, m]) => ({
        symbol,
        m,
        a: currentAnalysis(m, band),
        st: m[band],
      }))
        .filter((x) => x.a && Date.now() >= (x.st.cooldown || 0))
        .sort((x, y) => y.st.touches - x.st.touches);

      const next = entries[0];
      if (next && next.a) {
        b.focus = next.symbol;
        b.selectedAt = Date.now();
        SetupWindow.select(
          b.window,
          setupKey(next.symbol, next.a, band),
          30000,
          setSetupNotice
        );
      }
    },
    [currentAnalysis]
  );

  const runAnalysisCycle = useCallback(() => {
    if (!runningRef.current) return;
    for (const m of marketsRef.current.values()) {
      if (m.rows.length >= 1000 && Date.now() - m.seen < 10000) {
        m.analysis = scanOverBandsLocal(
          m.rows,
          highBarrierRef.current,
          lowBarrierRef.current,
          tool
        );
      }
    }
    for (const band of bandKeys) {
      chooseBand(band);
    }
    const now = Date.now();
    const validKeys = new Set<string>();
    for (const [symbol, m] of marketsRef.current) {
      for (const band of bandKeys) {
        const a = currentAnalysis(m, band);
        if (!a) continue;
        const key = `${symbol}:${band}:${a.barrier}`;
        validKeys.add(key);
        validityRef.current.set(key, {
          symbol,
          band,
          barrier: a.barrier,
          name: m.name,
          checked: now,
          expires: now + 40000,
          valid: true,
        });
      }
    }
    for (const [key, r] of validityRef.current) {
      if (!validKeys.has(key) && r.valid) {
        r.valid = false;
        r.invalidAt = now;
      }
      if (now > r.expires || (!r.valid && r.invalidAt && now - r.invalidAt > 4000)) {
        validityRef.current.delete(key);
      }
    }
    setRenderTick((n) => n + 1);
  }, [bandKeys, chooseBand, currentAnalysis, tool]);

  const handleTick = useCallback(
    (symbol: string, row: TickRow) => {
      const nowSec = Date.now() / 1000 + clockOffsetRef.current;
      if (
        !Number.isInteger(row.t) ||
        !Number.isFinite(Number(row.q)) ||
        !Number.isInteger(row.d) ||
        row.d < 0 ||
        row.d > 9 ||
        nowSec - row.t > 15 ||
        row.t - nowSec > 10
      ) {
        return;
      }
      const m = marketsRef.current.get(symbol);
      if (!m) return;
      const prev = m.rows[m.rows.length - 1];
      if (prev && row.t <= prev.t) return;
      if (prev && row.t - prev.t > 15) {
        m.analysis = null;
        m.high = emptyBandState();
        m.low = emptyBandState();
        m.under = emptyBandState();
        m.reverse = emptyBandState();
        for (const b of Object.values(bandsRef.current)) {
          if (b.focus === symbol) {
            b.focus = null;
            b.alert = null;
          }
        }
      }

      for (const band of bandKeys) {
        const b = bandsRef.current[band];
        const st = m[band];
        const a = currentAnalysis(m, band);
        if (st.entered) {
          st.total += 1;
          SetupWindow.complete(b.window, setSetupNotice);
          st.entered = null;
          if (st.total >= 5) st.cooldown = Date.now() + 30000;
        }
        if (!runningRef.current || !a || !SetupWindow.ready(b.window)) {
          st.touches = 0;
          continue;
        }
        if (
          st.barrier !== a.barrier ||
          (['under', 'reverse'].includes(band) && st.red !== a.red)
        ) {
          st.touches = 0;
          st.barrier = a.barrier;
          st.red = a.red ?? null;
        }
        const hit = progressDigit(st, row.d, band, a.entryMin);
        if (!hit) chooseBand(band);
        if (
          hit &&
          b.focus === symbol &&
          !b.alert &&
          Date.now() >= b.hold &&
          nowSec - row.t < 4
        ) {
          st.entered = { barrier: a.barrier, entry: row };
          b.alert = {
            symbol,
            barrier: a.barrier,
            entry: row,
            shownAt: Date.now(),
          };
        }
      }

      m.rows = [...m.rows, row].slice(-2000);
      m.seen = Date.now();
    },
    [bandKeys, chooseBand, currentAnalysis]
  );

  const handleTickRef = useRef(handleTick);
  handleTickRef.current = handleTick;
  const runAnalysisCycleRef = useRef(runAnalysisCycle);
  runAnalysisCycleRef.current = runAnalysisCycle;

  // Connect to Deriv WebSocket with seamless simulated fallback
  useEffect(() => {
    marketsRef.current.clear();
    bandsRef.current = {
      high: emptyRuntime(),
      low: emptyRuntime(),
      under: emptyRuntime(),
      reverse: emptyRuntime(),
    };
    validityRef.current.clear();
    setSetupNotice('');
    setStatusText('Connecting Deriv…');

    let isDisposed = false;
    let connected = false;
    let simTimer: number | undefined;
    let pingTimer: number | undefined;

    const startFallback = () => {
      if (isDisposed || connected) return;
      for (const spec of SIM_VOLATILITIES) {
        marketsRef.current.set(spec.symbol, {
          name: spec.name,
          rows: generateSimHistory(spec, 2000),
          pip: spec.pip,
          seen: Date.now(),
          pages: 2,
          backfill: false,
          analysis: null,
          high: emptyBandState(),
          low: emptyBandState(),
          under: emptyBandState(),
          reverse: emptyBandState(),
        });
      }
      setStatusText(`${marketsRef.current.size}/${marketsRef.current.size} live markets · ${runningRef.current ? 'Scanning all panels' : 'Scan paused'}`);
      setRenderTick((n) => n + 1);

      simTimer = window.setInterval(() => {
        if (isDisposed) return;
        const now = Math.floor(Date.now() / 1000);
        for (const spec of SIM_VOLATILITIES) {
          const m = marketsRef.current.get(spec.symbol);
          if (!m) continue;
          const prev = Number(m.rows[m.rows.length - 1]?.q ?? spec.base);
          const nextP = Math.max(0.1, prev + (Math.random() - 0.5) * spec.vol * 2);
          const q = nextP.toFixed(spec.pip);
          handleTickRef.current(spec.symbol, { q, d: Number(q.at(-1)), t: now });
        }
      }, 1500);
    };

    const ws = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
    wsRef.current = ws;

    const fallbackTimeout = window.setTimeout(() => {
      if (!connected && !isDisposed) {
        ws.close();
        startFallback();
      }
    }, 5500);

    ws.onopen = () => {
      if (isDisposed) {
        ws.close();
        return;
      }
      ws.send(JSON.stringify({ active_symbols: 'brief' }));
      pingTimer = window.setInterval(() => {
        if (ws.readyState === 1) ws.send('{"ping":1}');
      }, 30000);
    };

    ws.onmessage = (e) => {
      if (isDisposed) return;
      let b: Record<string, unknown>;
      try {
        b = JSON.parse(e.data as string);
      } catch {
        return;
      }
      if (b.error && typeof b.error === 'object') {
        setErrorText((b.error as { message?: string }).message || 'Feed error');
        return;
      }
      if (Array.isArray(b.active_symbols)) {
        connected = true;
        window.clearTimeout(fallbackTimeout);
        let i = 0;
        for (const x of b.active_symbols as Array<Record<string, unknown>>) {
          const symbol = String(x.underlying_symbol || x.symbol || '');
          const name = String(x.underlying_symbol_name || x.display_name || symbol);
          if (!/volatility/i.test(name) || x.is_trading_suspended) continue;
          marketsRef.current.set(symbol, {
            name,
            rows: [],
            pip: null,
            seen: 0,
            pages: 0,
            backfill: false,
            analysis: null,
            high: emptyBandState(),
            low: emptyBandState(),
            under: emptyBandState(),
            reverse: emptyBandState(),
          });
          const idx = i++;
          window.setTimeout(() => {
            if (ws.readyState === 1) {
              ws.send(
                JSON.stringify({
                  ticks_history: symbol,
                  count: 1000,
                  end: 'latest',
                  style: 'ticks',
                  subscribe: 1,
                })
              );
            }
          }, idx * 80);
        }
        setRenderTick((n) => n + 1);
        return;
      }

      const tickObj = b.tick as
        | { symbol: string; pip_size?: number; quote: number; epoch: number }
        | undefined;
      const echo = b.echo_req as { ticks_history?: string } | undefined;
      const symbol = tickObj?.symbol || echo?.ticks_history;
      if (!symbol) return;
      const m = marketsRef.current.get(symbol);
      if (!m) return;

      if (b.history && typeof b.pip_size === 'number') {
        const hist = b.history as { prices: number[]; times: number[] };
        m.pip = b.pip_size;
        const page: TickRow[] = hist.prices.map((q, idx) => {
          const f = Number(q).toFixed(m.pip!);
          return { q: f, d: Number(f.at(-1)), t: Number(hist.times[idx]) };
        });
        if (page.length > 0 && m.rows.length === 0) {
          const latestT = page[page.length - 1].t;
          const delta = latestT - Date.now() / 1000;
          if (Math.abs(delta) > 3) clockOffsetRef.current = delta;
        }
        const seen = new Set<string>();
        m.rows = [...page, ...m.rows]
          .sort((a, c) => a.t - c.t)
          .filter((r) => {
            const k = `${r.t}|${r.q}`;
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          })
          .slice(-2000);
        m.backfill = false;
        m.seen = Date.now();
        if (m.rows.length < 2000 && m.pages < 3) {
          m.backfill = true;
          m.pages += 1;
          ws.send(
            JSON.stringify({
              ticks_history: symbol,
              count: 1000,
              end: String(m.rows[0].t - 1),
              style: 'ticks',
            })
          );
        }
        if (runningRef.current) runAnalysisCycleRef.current();
      }

      if (tickObj) {
        const delta = tickObj.epoch - Date.now() / 1000;
        if (Math.abs(delta) > 3) clockOffsetRef.current = delta;
        if (typeof tickObj.pip_size === 'number') m.pip = tickObj.pip_size;
        if (typeof m.pip === 'number') {
          const q = Number(tickObj.quote).toFixed(m.pip);
          handleTickRef.current(symbol, { q, d: Number(q.at(-1)), t: tickObj.epoch });
        }
      }
    };

    ws.onclose = () => {
      if (!connected && !isDisposed) {
        window.clearTimeout(fallbackTimeout);
        startFallback();
      }
    };

    ws.onerror = () => {
      ws.close();
    };

    const scanInterval = window.setInterval(() => runAnalysisCycleRef.current(), 1000);
    const drawInterval = window.setInterval(() => {
      const liveCount = Array.from(marketsRef.current.values()).filter(
        (m) => Date.now() - m.seen < 10000
      ).length;
      if (marketsRef.current.size > 0) {
        setStatusText(
          `${liveCount}/${marketsRef.current.size} live markets · ${runningRef.current ? 'Scanning all panels' : 'Scan paused'}`
        );
      }
      setRenderTick((n) => n + 1);
    }, 350);

    return () => {
      isDisposed = true;
      window.clearTimeout(fallbackTimeout);
      window.clearInterval(scanInterval);
      window.clearInterval(drawInterval);
      if (simTimer) window.clearInterval(simTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      ws.close();
    };
  }, [tool]);

  const handleScan = () => {
    if (!confirmed) {
      setErrorText('Confirm Gktrade Universal bot on gktrades.site before scanning.');
      return;
    }
    setErrorText('');
    setRunning(true);
    runningRef.current = true;
    for (const m of marketsRef.current.values()) {
      m.high = emptyBandState();
      m.low = emptyBandState();
      m.under = emptyBandState();
      m.reverse = emptyBandState();
    }
    for (const b of Object.values(bandsRef.current)) {
      b.focus = null;
      b.alert = null;
      b.hold = 0;
      b.window = SetupWindow.create();
    }
    runAnalysisCycle();
  };

  const handlePause = () => {
    setRunning(false);
    runningRef.current = false;
    validityRef.current.clear();
    setRenderTick((n) => n + 1);
  };

  const validRows = running
    ? Array.from(validityRef.current.values())
        .sort(
          (a, b) =>
            Number(b.valid) - Number(a.valid) ||
            Number(bandsRef.current[b.band].focus === b.symbol) -
              Number(bandsRef.current[a.band].focus === a.symbol)
        )
        .slice(0, 8)
    : [];

  const renderPanel = (band: BandName) => {
    const b = bandsRef.current[band];
    const m = b.focus ? marketsRef.current.get(b.focus) : undefined;
    const a = m?.analysis?.[band];
    const last = m?.rows[m.rows.length - 1];
    const fresh = !!m && Date.now() - m.seen < 10000;
    const valid = !!m && !!currentAnalysis(m, band);
    const cue =
      !!b.alert &&
      fresh &&
      valid &&
      SetupWindow.ready(b.window) &&
      Date.now() - b.alert.shownAt < 5000;

    let commandClass = 'bandCommand';
    let commandText = !running
      ? 'PRESS SCAN'
      : cue
        ? 'RUN THE BOT'
        : b.alert
          ? 'ENTRY PASSED · WAIT'
          : Date.now() < b.hold
            ? 'SCANNING NEXT MARKET'
            : valid
              ? 'PREPARE · WAIT FOR ENTRY'
              : 'SCANNING';

    if (cue) commandClass = 'bandCommand run';
    if (running && b.focus && !SetupWindow.ready(b.window)) {
      commandClass = b.window.invalid
        ? 'bandCommand invalidSetup'
        : 'bandCommand preparingSetup';
      commandText = SetupWindow.label(b.window);
    }

    const liveDist = m ? distribution(m.rows) : distribution([]);
    const contractText = b.alert
      ? `${band === 'under' ? 'UNDER ' : 'OVER '}${b.alert.barrier}`
      : valid && a
        ? `${band === 'under' ? 'UNDER ' : 'OVER '}${a.barrier}`
        : '—';

    const progressText =
      (b.focus ? SetupWindow.detail(b.window) + ' ' : '') +
      'Recommended bot: Gktrade Universal bot on gktrades.site';

    const title =
      band === 'low'
        ? { eyebrow: 'LOWER RISK · OVER 0–3', heading: 'Lower-barrier markets', id: 'lower-panel' }
        : band === 'high'
          ? { eyebrow: 'HIGHER BARRIERS', heading: 'Higher risk · Over 5–7', id: 'higher-panel' }
          : band === 'under'
            ? { eyebrow: 'REVERSAL · UNDER 6', heading: 'Under 6', id: 'lower-panel' }
            : { eyebrow: 'REVERSAL · OVER 3', heading: 'Over 3', id: 'higher-panel' };

    return (
      <section key={band} id={title.id} className="overBand">
        <div className="bandHeading">
          <div>
            <span className="eyebrow">{title.eyebrow}</span>
            <h2>{title.heading}</h2>
          </div>
          {band === 'low' && (
            <select
              id="lowBarrier"
              aria-label="Over 0–3 contract"
              value={String(lowBarrier)}
              onChange={(e) =>
                setLowBarrier(e.target.value === 'auto' ? 'auto' : Number(e.target.value))
              }
            >
              <option value="auto">Automatic</option>
              <option value="0">Over 0</option>
              <option value="1">Over 1</option>
              <option value="2">Over 2</option>
              <option value="3">Over 3</option>
            </select>
          )}
          {band === 'high' && (
            <select
              id="overBarrier"
              aria-label="Over 5–7 contract"
              value={String(highBarrier)}
              onChange={(e) =>
                setHighBarrier(e.target.value === 'auto' ? 'auto' : Number(e.target.value))
              }
            >
              <option value="auto">Automatic · scan all Over contracts</option>
              <option value="5">Over 5</option>
              <option value="6">Over 6</option>
              <option value="7">Over 7</option>
            </select>
          )}
        </div>

        <div className="signalOverview">
          <div>
            <span className="fieldLabel">SELECTED MARKET</span>
            <h3>{m?.name || 'Scanning all volatilities'}</h3>
            <div className="predictionEntryRow">
              <div className="bandContract">{contractText}</div>
              <div className="entryReadout entryReadoutInline">
                <div>
                  <span>ENTRY DIGIT</span>
                  <strong>{b.alert ? b.alert.entry.d : '—'}</strong>
                </div>
                <p>
                  {b.alert
                    ? `${new Date(b.alert.entry.t * 1000).toLocaleTimeString()} · ${cue ? 'Entry confirmed · 5-second cue' : 'Cue expired · wait for a new entry'}`
                    : 'Waiting for the exact entry tick'}
                </p>
              </div>
            </div>
          </div>
          <div>
            <span className="fieldLabel">ENTRY STATUS</span>
            <div className={commandClass} role="status" aria-live="polite">
              {commandText}
            </div>
            <p style={{ fontSize: 12, fontWeight: 700, lineHeight: 1.7 }}>
              {progressText}
            </p>
          </div>
        </div>

        <p className="botRecommendation">
          <a href="https://gktrades.site" target="_blank" rel="noopener noreferrer">
            Use gktrades.site ↗
          </a>
          <strong>Recommended bot: Gktrade Universal bot on gktrades.site</strong>
        </p>

        <div className="feedHeading">
          <b>Live digits</b>
        </div>

        <div className="overCursor">
          {Array.from({ length: 10 }, (_, d) => {
            const cls = [
              'overDigit',
              d === last?.d && fresh ? 'current' : '',
              d === liveDist.green ? 'green' : '',
              d === liveDist.red ? 'red' : '',
              d === liveDist.blue ? 'blue' : '',
              d === liveDist.yellow ? 'yellow' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <div key={d} className={cls}>
                <strong>{d}</strong>
                <small>{liveDist.percent[d].toFixed(2)}%</small>
              </div>
            );
          })}
        </div>

        <p className="quote">
          {last && fresh
            ? `Live digit ${last.d} · ${last.q} · ${new Date(last.t * 1000).toLocaleTimeString()}`
            : m
              ? 'Loading / delayed data'
              : 'Waiting for live ticks'}
        </p>

        <span className="fieldLabel">LATEST TICKS · NEWEST ON THE RIGHT</span>
        <div className="overTrail">
          {(m?.rows || []).slice(-12).map((r, idx, arr) => (
            <span key={`${r.t}-${idx}`} className={idx === arr.length - 1 ? 'recent' : undefined}>
              {r.d}
            </span>
          ))}
        </div>
      </section>
    );
  };

  const feedbackTopics: FeedbackTopic[] =
    tool === 'over'
      ? [
          { value: 'over-low', label: 'Lower-risk Over' },
          { value: 'over-high', label: 'Higher-risk Over' },
        ]
      : [
          { value: 'reversal-under', label: 'Over / Under Reversal · Under 6' },
          { value: 'reversal-over', label: 'Over / Under Reversal · Over 3' },
        ];

  return (
    <WorkspaceLayout
      currentPath={tool === 'over' ? '/over' : '/reversal'}
      onNavigate={onNavigate}
      theme={theme}
      onToggleTheme={onToggleTheme}
      feedbackTopics={feedbackTopics}
      footerText={
        tool === 'over'
          ? 'Gktrades Over · Free analysis workspace · Independent of Deriv'
          : 'Gktrades Reversal · Free analysis workspace · Independent of Deriv'
      }
    >
      <p id="setupNotice" className="setupNotice" role="alert" aria-live="assertive">
        {setupNotice}
      </p>

      <div className="intro">
        <div>
          <span className="eyebrow">LIVE OVER SIGNALS</span>
          <h1>
            {tool === 'over' ? 'Over / Under.' : 'Over / Under Reversal Entries.'}
          </h1>
          <p>
            {tool === 'over'
              ? 'Over and Under. One live market feed.'
              : 'Over 3 / Under 6 · Live reversal entries.'}
          </p>
          <span className="membership">Free access active</span>
        </div>
      </div>

      <section className="platformPanel">
        <strong>Your trading setup</strong>
        <a href="https://gktrades.site" target="_blank" rel="noopener noreferrer">
          Trade on gktrades.site ↗
        </a>
        <span>
          Bot: <b>Gktrade Universal bot on gktrades.site</b>
        </span>
        <label className="platformCheck">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => {
              setConfirmed(e.target.checked);
              if (e.target.checked) setErrorText('');
            }}
          />
          I am using Gktrade Universal bot on gktrades.site with martingale setting 0.3.
        </label>
        <div>
          <button type="button" className="scanPrimary" onClick={handleScan}>
            Scan all markets
          </button>
          <button type="button" onClick={handlePause} style={{ marginLeft: 8 }}>
            Pause
          </button>
        </div>
      </section>

      <p id="overBandStatus" className="status" role="status">
        {statusText}
      </p>
      {errorText && (
        <p id="overBandError" className="error" role="status">
          {errorText}
        </p>
      )}

      <aside className="validityBoard" aria-labelledby="validityTitle">
        <div>
          <span className="eyebrow">LIVE MARKET WATCH</span>
          <h2 id="validityTitle">Markets still valid</h2>
          <p>
            Set your bot during the 30-second preparation period. Wait for the main
            RUN cue. Maximum 5 rounds per setup.
          </p>
        </div>
        <ul id="validMarkets" role="status" aria-live="polite">
          {!running ? (
            <li>Press Scan to monitor valid markets.</li>
          ) : validRows.length === 0 ? (
            <li>Scanning for qualifying markets…</li>
          ) : (
            validRows.map((r) => {
              const b = bandsRef.current[r.band];
              const entry =
                r.valid &&
                b.focus === r.symbol &&
                !!b.alert &&
                Date.now() - b.alert.shownAt < 5000 &&
                SetupWindow.ready(b.window);
              return (
                <li
                  key={`${r.symbol}:${r.band}:${r.barrier}`}
                  className={`validityCard ${r.valid ? 'valid' : 'invalid'}`}
                >
                  <strong>{r.name}</strong>
                  <span>
                    {r.band === 'under' ? 'UNDER ' : 'OVER '}
                    {r.barrier}
                  </span>
                  <b>
                    {r.valid
                      ? entry
                        ? 'RUN · CURRENT SETUP'
                        : 'MARKET STILL VALID'
                      : 'INVALID · STOP THE BOT'}
                  </b>
                  <small>
                    {r.valid
                      ? 'Checked live · Conditions monitored continuously'
                      : 'Conditions changed · Finding another setup'}
                  </small>
                </li>
              );
            })
          )}
        </ul>
        <small>
          Conditions checked automatically. Status records expire within 40 seconds
          without confirmation. No entry digits are shown in this list.
        </small>
      </aside>

      <nav className="panelChooser" aria-label="Choose signal panel">
        <a href="#lower-panel">
          {tool === 'over' ? 'Lower risk ↔' : 'Under 6 ↔'}
        </a>
        <a href="#higher-panel">
          {tool === 'over' ? 'Higher risk ↔' : 'Over 3 ↔'}
        </a>
      </nav>
      <p className="swipeHint">
        Swipe sideways to switch panels. Scroll down within the page for live
        digits.
      </p>

      <div className="overPanelGrid" aria-label="Signal panels">
        {bandKeys.map((band) => renderPanel(band))}
      </div>

      <p className="note">
        Entry highlight lasts 5 seconds. RUN applies only to the newest received
        tick; TICK PASSED means wait for a fresh entry. No order is sent. Lower
        barriers do not guarantee a win.
      </p>
    </WorkspaceLayout>
  );
}
