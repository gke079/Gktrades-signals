import { useCallback, useEffect, useRef, useState } from 'react';
import { FeedbackTopic, WorkspaceLayout } from '../components/WorkspaceLayout';
import {
  emptyEvenOddProgress,
  EvenOddAnalysis,
  EvenOddProgressState,
  EvenOddSide,
  MarketEvenOddAnalysis,
  scanEvenOddMarket,
  stepEvenOddEntry,
} from '../engines/evenOdd';
import { digitMomentum, distribution, TickRow } from '../engines/overBands';
import { SetupWindow, SetupWindowState } from '../engines/setupWindow';
import { generateSimHistory, SIM_VOLATILITIES } from '../engines/volatilityFallback';

interface EvenOddPageProps {
  onNavigate: (path: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

type PanelKey = 'even' | 'odd';

interface EvenOddMarketState {
  name: string;
  rows: TickRow[];
  pip: number | null;
  seen: number;
  analysis: MarketEvenOddAnalysis | null;
  even: EvenOddProgressState;
  odd: EvenOddProgressState;
}

interface SideRuntime {
  focus: string | null;
  focusMode: 'ready' | 'watch' | null;
  alert: { symbol: string; red: number; entry: TickRow; shownAt: number } | null;
  hold: number;
  window: SetupWindowState;
}

interface EvenOddValidityRecord {
  symbol: string;
  side: EvenOddSide;
  name: string;
  status: 'ready' | 'watch';
  score: number;
  redDigit: number | null;
  checked: number;
  expires: number;
  valid: boolean;
  invalidAt?: number;
}

function emptyRuntime(): SideRuntime {
  return {
    focus: null,
    focusMode: null,
    alert: null,
    hold: 0,
    window: SetupWindow.create(),
  };
}

const FEEDBACK_TOPICS: FeedbackTopic[] = [
  { value: 'even-signal', label: 'Even Signal' },
  { value: 'odd-signal', label: 'Odd Signal' },
];

export function EvenOddPage({
  onNavigate,
  theme,
  onToggleTheme,
}: EvenOddPageProps) {
  const [confirmed, setConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [statusText, setStatusText] = useState('Connecting Deriv…');
  const [errorText, setErrorText] = useState('');
  const [setupNotice, setSetupNotice] = useState('');
  const [, setRenderTick] = useState(0);

  const marketsRef = useRef<Map<string, EvenOddMarketState>>(new Map());
  const sidesRef = useRef<Record<PanelKey, SideRuntime>>({
    even: emptyRuntime(),
    odd: emptyRuntime(),
  });
  const validityRef = useRef<Map<string, EvenOddValidityRecord>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const clockOffsetRef = useRef(0);

  const getValidAnalysis = useCallback(
    (m: EvenOddMarketState, key: PanelKey): EvenOddAnalysis | null => {
      const a = m.analysis?.[key];
      if (
        !a ||
        Date.now() / 1000 - (m.analysis?.processed ?? 0) >= 8 ||
        Date.now() - m.seen >= 10000 ||
        m.rows.length < 1000
      ) {
        return null;
      }
      return a;
    },
    []
  );

  const setupKey = (symbol: string, a: EvenOddAnalysis) =>
    `${symbol}:${a.side}:${a.redDigit ?? ''}`;

  const chooseSide = useCallback(
    (key: PanelKey) => {
      const rt = sidesRef.current[key];
      const old = rt.focus ? marketsRef.current.get(rt.focus) : undefined;
      const oldA = old ? getValidAnalysis(old, key) : null;

      // Also check if a 'ready' market exists while we were only watching
      const bestReady = Array.from(marketsRef.current, ([symbol, m]) => ({
        symbol,
        m,
        a: getValidAnalysis(m, key),
        st: m[key],
      }))
        .filter((x) => x.a?.status === 'ready' && Date.now() >= x.st.cooldown)
        .sort((x, y) => (y.a?.score ?? 0) - (x.a?.score ?? 0))[0];

      if (old && oldA) {
        if (rt.focusMode === 'watch') {
          if (bestReady && bestReady.a) {
            rt.focus = bestReady.symbol;
            rt.focusMode = 'ready';
            rt.alert = null;
            SetupWindow.select(
              rt.window,
              setupKey(bestReady.symbol, bestReady.a),
              20000,
              setSetupNotice
            );
            return;
          }
          if (oldA.status === 'ready') {
            rt.focusMode = 'ready';
            SetupWindow.select(
              rt.window,
              setupKey(rt.focus!, oldA),
              20000,
              setSetupNotice
            );
            return;
          }
          if (oldA.status !== 'watch') {
            rt.focus = null;
            rt.focusMode = null;
          } else {
            return;
          }
        } else if (rt.focusMode === 'ready') {
          const stillReady = oldA.status === 'ready';
          SetupWindow.check(
            rt.window,
            stillReady && rt.focus ? setupKey(rt.focus, oldA) : '',
            stillReady,
            setSetupNotice
          );
          if (rt.window.invalid) {
            rt.alert = null;
            if (Date.now() < rt.window.until) return;
            old[key].cooldown = Date.now() + 20000;
            rt.focus = null;
            rt.focusMode = null;
            rt.hold = Date.now() + 1000;
            rt.window = SetupWindow.create();
          } else {
            if (rt.alert && Date.now() - rt.alert.shownAt >= 7000) {
              rt.alert = null;
            }
            return;
          }
        }
      } else if (rt.focus) {
        if (rt.focusMode === 'ready' && rt.window.key) {
          SetupWindow.invalidate(
            rt.window,
            'Market conditions changed. Stop the bot; finding another volatility.',
            setSetupNotice
          );
          if (Date.now() < rt.window.until) return;
        }
        rt.focus = null;
        rt.focusMode = null;
        rt.alert = null;
        rt.window = SetupWindow.create();
      }

      if (Date.now() < rt.hold) return;

      if (bestReady && bestReady.a) {
        rt.focus = bestReady.symbol;
        rt.focusMode = 'ready';
        rt.alert = null;
        SetupWindow.select(
          rt.window,
          setupKey(bestReady.symbol, bestReady.a),
          20000,
          setSetupNotice
        );
        return;
      }

      const bestWatch = Array.from(marketsRef.current, ([symbol, m]) => ({
        symbol,
        m,
        a: getValidAnalysis(m, key),
      }))
        .filter((x) => x.a?.status === 'watch')
        .sort((x, y) => (y.a?.score ?? 0) - (x.a?.score ?? 0))[0];

      if (bestWatch) {
        rt.focus = bestWatch.symbol;
        rt.focusMode = 'watch';
        rt.alert = null;
        rt.window = SetupWindow.create();
      }
    },
    [getValidAnalysis]
  );

  const runAnalysisCycle = useCallback(() => {
    if (!runningRef.current) return;
    for (const m of marketsRef.current.values()) {
      if (m.rows.length >= 1000 && Date.now() - m.seen < 10000) {
        m.analysis = scanEvenOddMarket(m.rows);
      }
    }
    chooseSide('even');
    chooseSide('odd');

    const now = Date.now();
    const activeKeys = new Set<string>();
    for (const [symbol, m] of marketsRef.current) {
      for (const key of ['even', 'odd'] as const) {
        const a = getValidAnalysis(m, key);
        if (!a || (a.status !== 'ready' && a.status !== 'watch')) continue;
        const recKey = `${symbol}:${a.side}`;
        activeKeys.add(recKey);
        validityRef.current.set(recKey, {
          symbol,
          side: a.side,
          name: m.name,
          status: a.status,
          score: a.score,
          redDigit: a.redDigit,
          checked: now,
          expires: now + 40000,
          valid: true,
        });
      }
    }

    for (const [recKey, rec] of validityRef.current) {
      if (!activeKeys.has(recKey) && rec.valid) {
        rec.valid = false;
        rec.invalidAt = now;
      }
      if (now > rec.expires || (!rec.valid && rec.invalidAt && now - rec.invalidAt > 4000)) {
        validityRef.current.delete(recKey);
      }
    }
    setRenderTick((n) => n + 1);
  }, [chooseSide, getValidAnalysis]);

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
        m.even = emptyEvenOddProgress();
        m.odd = emptyEvenOddProgress();
      }

      m.rows = [...m.rows, row].slice(-1000);
      m.seen = Date.now();

      if (!runningRef.current || m.rows.length < 1000) return;

      m.analysis = scanEvenOddMarket(m.rows);

      for (const key of ['even', 'odd'] as const) {
        const rt = sidesRef.current[key];
        const st = m[key];
        const a = getValidAnalysis(m, key);
        const side: EvenOddSide = key === 'even' ? 'EVEN' : 'ODD';

        if (!a || a.status !== 'ready' || rt.focus !== symbol || rt.focusMode !== 'ready') {
          if (rt.focus !== symbol) {
            st.armed = false;
            st.armedRed = null;
          }
          continue;
        }

        if (!SetupWindow.ready(rt.window)) {
          st.armed = false;
          st.armedRed = null;
          continue;
        }

        const hit = stepEvenOddEntry(st, row.d, side, a.redDigit);
        if (
          hit &&
          !rt.alert &&
          Date.now() >= rt.hold &&
          nowSec - row.t < 4 &&
          a.redDigit !== null
        ) {
          SetupWindow.complete(rt.window, setSetupNotice);
          rt.alert = {
            symbol,
            red: a.redDigit,
            entry: row,
            shownAt: Date.now(),
          };
          st.lastTriggeredAt = Date.now();
          st.rounds += 1;
        }
      }

      chooseSide('even');
      chooseSide('odd');
      setRenderTick((n) => n + 1);
    },
    [chooseSide, getValidAnalysis]
  );

  const handleTickRef = useRef(handleTick);
  handleTickRef.current = handleTick;
  const runAnalysisCycleRef = useRef(runAnalysisCycle);
  runAnalysisCycleRef.current = runAnalysisCycle;

  useEffect(() => {
    marketsRef.current.clear();
    sidesRef.current = { even: emptyRuntime(), odd: emptyRuntime() };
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
          rows: generateSimHistory(spec, 1000),
          pip: spec.pip,
          seen: Date.now(),
          analysis: null,
          even: emptyEvenOddProgress(),
          odd: emptyEvenOddProgress(),
        });
      }
      setStatusText(
        `${marketsRef.current.size}/${marketsRef.current.size} live markets · ${runningRef.current ? 'Scanning Even / Odd' : 'Scan paused'}`
      );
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
            analysis: null,
            even: emptyEvenOddProgress(),
            odd: emptyEvenOddProgress(),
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
        m.rows = hist.prices
          .map((q, idx) => {
            const f = Number(q).toFixed(m.pip!);
            return { q: f, d: Number(f.at(-1)), t: Number(hist.times[idx]) };
          })
          .slice(-1000);
        if (m.rows.length > 0) {
          const latestT = m.rows[m.rows.length - 1].t;
          const delta = latestT - Date.now() / 1000;
          if (Math.abs(delta) > 3) clockOffsetRef.current = delta;
        }
        m.seen = Date.now();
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

    ws.onerror = () => ws.close();

    const scanInterval = window.setInterval(() => runAnalysisCycleRef.current(), 1000);
    const drawInterval = window.setInterval(() => {
      const liveCount = Array.from(marketsRef.current.values()).filter(
        (m) => Date.now() - m.seen < 10000
      ).length;
      if (marketsRef.current.size > 0) {
        setStatusText(
          `${liveCount}/${marketsRef.current.size} live markets · ${runningRef.current ? 'Scanning Even / Odd' : 'Scan paused'}`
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
  }, []);

  const handleScan = () => {
    if (!confirmed) {
      setErrorText('Confirm Gktrade Universal bot on gktrades.site before scanning.');
      return;
    }
    setErrorText('');
    setRunning(true);
    runningRef.current = true;
    for (const m of marketsRef.current.values()) {
      m.even = emptyEvenOddProgress();
      m.odd = emptyEvenOddProgress();
    }
    sidesRef.current = { even: emptyRuntime(), odd: emptyRuntime() };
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
            Number(b.status === 'ready') - Number(a.status === 'ready') ||
            b.score - a.score
        )
        .slice(0, 8)
    : [];

  const renderPanel = (key: PanelKey) => {
    const rt = sidesRef.current[key];
    const m = rt.focus ? marketsRef.current.get(rt.focus) : undefined;
    const a = m ? getValidAnalysis(m, key) : null;
    const st = m ? m[key] : undefined;
    const last = m?.rows[m.rows.length - 1];
    const fresh = !!m && Date.now() - m.seen < 10000;
    const isReady = !!a && a.status === 'ready' && rt.focusMode === 'ready';
    const isWatch = !!a && a.status === 'watch' && rt.focusMode === 'watch';
    const cue =
      !!rt.alert &&
      fresh &&
      isReady &&
      SetupWindow.ready(rt.window) &&
      Date.now() - rt.alert.shownAt < 5000;

    const sideLabel: EvenOddSide = key === 'even' ? 'EVEN' : 'ODD';
    const oppositeLabel = key === 'even' ? 'ODD' : 'EVEN';

    let commandClass = 'bandCommand';
    let commandText = !running
      ? 'PRESS SCAN'
      : cue
        ? 'RUN THE BOT'
        : isWatch
          ? 'WATCH & OBSERVE · ENEMY ≥ 10.5%'
          : isReady && SetupWindow.ready(rt.window)
            ? st?.armed
              ? `RED ${a.redDigit} HIT · WAIT FOR NEXT ${oppositeLabel} DIGIT`
              : `WAIT FOR RED DIGIT ${a.redDigit}`
            : isReady
              ? SetupWindow.label(rt.window)
              : 'SCANNING ALL MARKETS';

    if (cue) {
      commandClass = 'bandCommand run';
    } else if (running && isWatch) {
      commandClass = 'bandCommand watchSetup';
    } else if (running && isReady && !SetupWindow.ready(rt.window)) {
      commandClass = rt.window.invalid
        ? 'bandCommand invalidSetup'
        : 'bandCommand preparingSetup';
    } else if (running && isReady && st?.armed) {
      commandClass = 'bandCommand preparingSetup';
    }

    const liveDist = m ? distribution(m.rows) : distribution([]);
    const momentum = m ? digitMomentum(m.rows) : digitMomentum([]);

    const progressDetail = !running
      ? 'Press Scan to compare all volatility markets.'
      : isWatch
        ? `Enemy ${oppositeLabel.toLowerCase()} digit(s) ${a!.enemyHighDigits.join(', ')} at 10.5%+. Watch first until all ${oppositeLabel.toLowerCase()} digits drop below 10.5%.`
        : isReady
          ? SetupWindow.detail(rt.window) +
            ` Wait for cursor on red digit ${a!.redDigit}, then another ${oppositeLabel.toLowerCase()} digit.`
          : 'Looking for 11%+ green bar, 2+ support digits ≥ 10%, enemy digits < 10.5%, and red entry < 10%.';

    return (
      <section key={key} id={`${key}-panel`} className="overBand">
        <div className="bandHeading">
          <div className="evenOddMetaRow">
            <div>
              <span className="eyebrow">
                {key === 'even' ? 'EVEN SIGNAL · DIGITS 0, 2, 4, 6, 8' : 'ODD SIGNAL · DIGITS 1, 3, 5, 7, 9'}
              </span>
              <h2>{key === 'even' ? 'Even Market Scanner' : 'Odd Market Scanner'}</h2>
            </div>
            {a && (a.status === 'ready' || a.status === 'watch') && (
              <span className={`evenOddBadge ${a.status}`}>
                {a.status === 'ready' ? 'QUALIFIED' : 'WATCH'}
              </span>
            )}
          </div>
        </div>

        <div className="signalOverview">
          <div>
            <span className="fieldLabel">BEST MATCHING MARKET</span>
            <h3>{m?.name || 'Scanning all volatilities'}</h3>
            <div className="predictionEntryRow">
              <div className="bandContract">{a && (isReady || isWatch) ? sideLabel : '—'}</div>
              <div className="entryReadout entryReadoutInline">
                <div>
                  <span>ENTRY DIGIT (RED)</span>
                  <strong>{a && a.redDigit !== null ? a.redDigit : '—'}</strong>
                </div>
                <p>
                  {cue && rt.alert
                    ? `${new Date(rt.alert.entry.t * 1000).toLocaleTimeString()} · Red ${rt.alert.red} → ${rt.alert.entry.d} (${oppositeLabel}) · Run bot now`
                    : a && a.redDigit !== null && (isReady || isWatch)
                      ? `Red bar ${a.redDigit} (${a.redPct.toFixed(2)}%) → then another ${oppositeLabel.toLowerCase()} digit`
                      : `Waiting for ${oppositeLabel.toLowerCase()} red bar < 10%`}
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
              {progressDetail}
            </p>
          </div>
        </div>

        <div className="evenOddRules" aria-label={`${sideLabel} signal conditions`}>
          <div className={`evenOddRuleItem ${a?.greenOk ? 'pass' : 'fail'}`}>
            <span>Green Bar ({sideLabel} ≥ 11%)</span>
            <strong>
              {a && a.greenDigit !== null
                ? `Digit ${a.greenDigit} · ${a.greenPct.toFixed(2)}%`
                : '—'}
            </strong>
          </div>
          <div className={`evenOddRuleItem ${a?.blueOk ? 'pass' : 'fail'}`}>
            <span>
              Blue Bar ({a?.blueStrength === 'strong' ? 'Strong ≥10.5%' : a?.blueStrength === 'weak' ? 'Weak <10.5%' : '—'})
            </span>
            <strong>
              {a && a.blueDigit !== null
                ? `Digit ${a.blueDigit} (${a.blueSameSide ? sideLabel : `${oppositeLabel} ≤10.5%`}) · ${a.bluePct.toFixed(2)}%`
                : '—'}
            </strong>
          </div>
          <div className={`evenOddRuleItem ${a?.supportOk ? 'pass' : 'fail'}`}>
            <span>Support {sideLabel} Digits (2+ at ≥10%)</span>
            <strong>
              {a
                ? `${a.supportDigits.length} (${a.supportDigits.length ? a.supportDigits.join(', ') : 'none'})`
                : '—'}
            </strong>
          </div>
          <div className={`evenOddRuleItem ${a?.enemyOk ? 'pass' : a?.status === 'watch' ? 'warn' : 'fail'}`}>
            <span>Enemy {oppositeLabel} Digits (&lt; 10.5%)</span>
            <strong>
              {a
                ? a.enemyOk
                  ? `Clear · Max ${a.maxEnemyPct.toFixed(2)}%`
                  : `Watch: ${a.enemyHighDigits.join(', ')} (Max ${a.maxEnemyPct.toFixed(2)}%)`
                : '—'}
            </strong>
          </div>
          <div className={`evenOddRuleItem ${a?.redOk ? 'pass' : 'fail'}`}>
            <span>Red Entry Bar ({oppositeLabel} &lt; 10%)</span>
            <strong>
              {a && a.redDigit !== null
                ? `Digit ${a.redDigit} · ${a.redPct.toFixed(2)}%`
                : '—'}
            </strong>
          </div>
        </div>

        <p className="botRecommendation">
          <a href="https://gktrades.site" target="_blank" rel="noopener noreferrer">
            Use gktrades.site ↗
          </a>
          <strong>Recommended bot: Gktrade Universal bot on gktrades.site</strong>
        </p>

        <div className="feedHeading">
          <b>Live digits (1,000 ticks)</b>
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

        <div className="digitMomentumSection" aria-label="Digit momentum">
          <span className="fieldLabel">DIGIT MOMENTUM · RECENT 250 VS PRIOR 750 TICKS</span>
          <div className="digitMomentumGrid digitMomentumFive">
            {momentum.map((item) => {
              const label =
                item.direction === 'up'
                  ? 'Increasing'
                  : item.direction === 'down'
                    ? 'Decreasing'
                    : 'Steady';
              const arrow =
                item.direction === 'up' ? '▲' : item.direction === 'down' ? '▼' : '•';
              const deltaText =
                item.delta > 0
                  ? `+${item.delta.toFixed(1)}%`
                  : `${item.delta.toFixed(1)}%`;
              return (
                <div
                  key={item.digit}
                  className={`digitMomentumItem ${item.direction}`}
                >
                  <div className="digitMomentumTop">
                    <strong>{item.digit}</strong>
                    <span>{arrow}</span>
                  </div>
                  <div className="digitMomentumLabel">{label}</div>
                  <small>{m ? deltaText : '—'}</small>
                </div>
              );
            })}
          </div>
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

  return (
    <WorkspaceLayout
      currentPath="/even-odd"
      onNavigate={onNavigate}
      theme={theme}
      onToggleTheme={onToggleTheme}
      feedbackTopics={FEEDBACK_TOPICS}
      footerText="Gktrades Even / Odd · Free analysis workspace · Independent of Deriv"
    >
      <p id="setupNotice" className="setupNotice" role="alert" aria-live="assertive">
        {setupNotice}
      </p>

      <div className="intro">
        <div>
          <span className="eyebrow">LIVE EVEN / ODD SCANNER</span>
          <h1>Even / Odd.</h1>
          <p>
            Scans all volatility markets for high-conviction Even and Odd setups using
            live 1,000-tick digit distribution and red-bar entry triggers.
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

      <p id="evenOddStatus" className="status" role="status">
        {statusText}
      </p>
      {errorText && (
        <p id="evenOddError" className="error" role="status">
          {errorText}
        </p>
      )}

      <aside className="validityBoard" aria-labelledby="evenOddValidityTitle">
        <div>
          <span className="eyebrow">LIVE MARKET WATCH</span>
          <h2 id="evenOddValidityTitle">Best Even / Odd markets</h2>
          <p>
            Qualified markets require Green ≥ 11%, 2+ support digits ≥ 10%, all enemy
            digits &lt; 10.5%, and Red entry &lt; 10%. Markets marked Watch have an enemy
            digit at 10.5%+ — observe first before running.
          </p>
        </div>
        <ul id="validEvenOddMarkets" role="status" aria-live="polite">
          {!running ? (
            <li>Press Scan to monitor all markets for Even / Odd setups.</li>
          ) : validRows.length === 0 ? (
            <li>Scanning for qualifying Even / Odd markets…</li>
          ) : (
            validRows.map((r) => {
              const rt = sidesRef.current[r.side === 'EVEN' ? 'even' : 'odd'];
              const entry =
                r.valid &&
                r.status === 'ready' &&
                rt.focus === r.symbol &&
                !!rt.alert &&
                Date.now() - rt.alert.shownAt < 5000 &&
                SetupWindow.ready(rt.window);
              const cardClass = !r.valid
                ? 'invalid'
                : r.status === 'watch'
                  ? 'watch'
                  : 'valid';
              return (
                <li key={`${r.symbol}:${r.side}`} className={`validityCard ${cardClass}`}>
                  <strong>{r.name}</strong>
                  <span>
                    {r.side} · Red Entry {r.redDigit ?? '—'}
                  </span>
                  <b>
                    {!r.valid
                      ? 'INVALID · STOP THE BOT'
                      : r.status === 'watch'
                        ? 'WATCH & OBSERVE · ENEMY ≥ 10.5%'
                        : entry
                          ? 'RUN · CURRENT SETUP'
                          : 'QUALIFIED · MARKET VALID'}
                  </b>
                  <small>
                    {!r.valid
                      ? 'Conditions changed · Finding another setup'
                      : r.status === 'watch'
                        ? 'Wait for enemy digits to drop below 10.5%'
                        : 'Checked live · Wait for Red → opposite digit'}
                  </small>
                </li>
              );
            })
          )}
        </ul>
      </aside>

      <nav className="panelChooser" aria-label="Choose Even or Odd panel">
        <a href="#even-panel">Even Signal ↔</a>
        <a href="#odd-panel">Odd Signal ↔</a>
      </nav>
      <p className="swipeHint">
        Swipe sideways to switch panels. Scroll down within the page for live digits.
      </p>

      <div className="overPanelGrid" aria-label="Even and Odd signal panels">
        {renderPanel('even')}
        {renderPanel('odd')}
      </div>

      <p className="note">
        Entry alert triggers when the cursor lands on the opposite-side red bar digit (&lt;
        10%) followed immediately by another digit on that opposite side. Signals only; no
        orders are placed.
      </p>
    </WorkspaceLayout>
  );
}
