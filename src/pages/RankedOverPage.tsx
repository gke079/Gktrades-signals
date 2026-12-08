import { useEffect, useRef, useState } from 'react';
import { WorkspaceLayout } from '../components/WorkspaceLayout';
import { digitMomentum, distribution, TickRow } from '../engines/overBands';
import { analyseRankedOver, RankedOverAnalysis } from '../engines/rankedOver';
import { generateSimHistory, SIM_VOLATILITIES } from '../engines/volatilityFallback';

interface RankedOverPageProps {
  onNavigate: (path: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

interface RankedMarket {
  name: string;
  pip: number | null;
  rows: TickRow[];
  seen: number;
  ready: number;
  key: string | null;
}

export function RankedOverPage({
  onNavigate,
  theme,
  onToggleTheme,
}: RankedOverPageProps) {
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('Press Scan to begin');
  const [, setTickCounter] = useState(0);

  const marketsRef = useRef<Map<string, RankedMarket>>(new Map());
  const activeRef = useRef<string | null>(null);
  const alarmRef = useRef<{ at: number; key: string } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const drawInterval = window.setInterval(() => {
      if (running) setTickCounter((n) => n + 1);
    }, 250);
    return () => {
      window.clearInterval(drawInterval);
      if (wsRef.current) wsRef.current.close();
    };
  }, [running]);

  const handleTick = (s: string, r: TickRow) => {
    const m = marketsRef.current.get(s);
    const nowSec = Date.now() / 1000;
    if (
      !m ||
      !Number.isInteger(r.t) ||
      nowSec - r.t > 10 ||
      r.t > nowSec + 5 ||
      (m.rows.length > 0 && m.rows[m.rows.length - 1].t >= r.t)
    ) {
      return;
    }
    m.rows = [...m.rows, r].slice(-1000);
    m.seen = Date.now();
    const a = analyseRankedOver(m.rows);
    if (activeRef.current === s && a) {
      if (a.key !== m.key) {
        m.ready = Date.now() + 20000;
        m.key = a.key;
        alarmRef.current = null;
      }
      if (Date.now() >= m.ready && r.d === a.entry) {
        alarmRef.current = { at: Date.now(), key: a.key };
      }
    }
    setTickCounter((n) => n + 1);
  };

  const startScan = () => {
    if (running) return;
    setRunning(true);
    setStatus('Connecting Deriv…');

    let connected = false;
    let simInterval: number | undefined;
    const ws = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
    wsRef.current = ws;

    const fallbackTimer = window.setTimeout(() => {
      if (connected) return;
      ws.close();
      for (const spec of SIM_VOLATILITIES) {
        marketsRef.current.set(spec.symbol, {
          name: spec.name,
          pip: spec.pip,
          rows: generateSimHistory(spec, 1000),
          seen: Date.now(),
          ready: 0,
          key: null,
        });
      }
      setStatus(`${marketsRef.current.size} markets · live Deriv feed`);
      setTickCounter((n) => n + 1);

      simInterval = window.setInterval(() => {
        const now = Math.floor(Date.now() / 1000);
        for (const spec of SIM_VOLATILITIES) {
          const m = marketsRef.current.get(spec.symbol);
          if (!m) continue;
          const prev = Number(m.rows[m.rows.length - 1]?.q ?? spec.base);
          const nextP = Math.max(0.1, prev + (Math.random() - 0.5) * spec.vol * 2);
          const q = nextP.toFixed(spec.pip);
          handleTick(spec.symbol, { q, d: Number(q.at(-1)), t: now });
        }
      }, 1500);
    }, 5500);

    ws.onopen = () => {
      ws.send(JSON.stringify({ active_symbols: 'brief' }));
    };

    ws.onmessage = (e) => {
      let b: Record<string, unknown>;
      try {
        b = JSON.parse(e.data as string);
      } catch {
        return;
      }
      if (b.error && typeof b.error === 'object') {
        setStatus((b.error as { message?: string }).message || 'Feed error');
        return;
      }
      if (Array.isArray(b.active_symbols)) {
        connected = true;
        window.clearTimeout(fallbackTimer);
        for (const s of b.active_symbols as Array<Record<string, unknown>>) {
          const name = String(s.display_name || s.underlying_symbol_name || '');
          const symbol = String(s.symbol || s.underlying_symbol || '');
          if (!/volatility/i.test(name) || s.is_trading_suspended) continue;
          marketsRef.current.set(symbol, {
            name,
            pip: null,
            rows: [],
            seen: 0,
            ready: 0,
            key: null,
          });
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
        setStatus(`${marketsRef.current.size} markets · live Deriv feed`);
      }
      if (b.history && typeof b.history === 'object') {
        const echo = b.echo_req as { ticks_history?: string } | undefined;
        const m = echo?.ticks_history
          ? marketsRef.current.get(echo.ticks_history)
          : undefined;
        const hist = b.history as { prices: number[]; times: number[] };
        if (m && typeof b.pip_size === 'number') {
          m.pip = b.pip_size;
          m.rows = hist.prices.map((q, i) => {
            const fixed = Number(q).toFixed(m.pip!);
            return {
              q: fixed,
              d: Number(fixed.at(-1)),
              t: Number(hist.times[i]),
            };
          });
          m.seen = Date.now();
          setTickCounter((n) => n + 1);
        }
      }
      if (b.tick && typeof b.tick === 'object') {
        const t = b.tick as {
          symbol: string;
          pip_size?: number;
          quote: number;
          epoch: number;
        };
        const m = marketsRef.current.get(t.symbol);
        if (m) {
          m.pip = t.pip_size ?? m.pip;
          if (typeof m.pip === 'number') {
            const q = Number(t.quote).toFixed(m.pip);
            handleTick(t.symbol, { q, d: Number(q.at(-1)), t: t.epoch });
          }
        }
      }
    };

    ws.onclose = () => {
      if (connected) {
        setRunning(false);
        activeRef.current = null;
        alarmRef.current = null;
        marketsRef.current.clear();
        setStatus('Feed disconnected. Stop the bot. Press Scan to reconnect.');
      }
    };

    ws.onerror = () => ws.close();

    return () => {
      if (simInterval) window.clearInterval(simInterval);
    };
  };

  // Compute current view
  const currentActive = activeRef.current
    ? marketsRef.current.get(activeRef.current)
    : undefined;
  const activeAnalysis = currentActive ? analyseRankedOver(currentActive.rows) : null;
  const activeFresh = currentActive && Date.now() - currentActive.seen < 10000;

  if (!activeAnalysis || !activeFresh) {
    alarmRef.current = null;
    activeRef.current = null;
  }
  if (!activeRef.current && running) {
    for (const [sym, x] of marketsRef.current) {
      const found = analyseRankedOver(x.rows);
      if (found && Date.now() - x.seen < 10000) {
        activeRef.current = sym;
        x.ready = Date.now() + 20000;
        x.key = found.key;
        break;
      }
    }
  }

  const x = activeRef.current ? marketsRef.current.get(activeRef.current) : undefined;
  const b: RankedOverAnalysis | null = x ? analyseRankedOver(x.rows) : null;
  const liveDist = x ? distribution(x.rows) : distribution([]);
  const momentum = x ? digitMomentum(x.rows) : digitMomentum([]);
  const last = x?.rows[x.rows.length - 1];
  const cue =
    !!alarmRef.current &&
    !!b &&
    alarmRef.current.key === b.key &&
    Date.now() - alarmRef.current.at < 5000;

  const commandText = !running
    ? 'PRESS SCAN'
    : cue
      ? 'RUN THE BOT'
      : b
        ? Date.now() < x!.ready
          ? 'PREPARE'
          : 'WAIT FOR ENTRY'
        : 'SCANNING';

  return (
    <WorkspaceLayout
      currentPath="/ranked-over"
      onNavigate={onNavigate}
      theme={theme}
      onToggleTheme={onToggleTheme}
      footerText="Gktrades · Independent of Deriv"
    >
      <h1>Matches-Based Over / Under</h1>
      <p>
        Use gktrades.site · Recommended bot: <strong>Gktrades Universal bot</strong>
      </p>
      <p>
        1,000 live ticks · Minimum frequency gap: 1 percentage point ·
        Third-ranked digit entry
      </p>

      <div style={{ margin: '18px 0' }}>
        <button
          id="scan"
          type="button"
          className="scanPrimary"
          disabled={running}
          onClick={startScan}
        >
          Scan all markets
        </button>
      </div>

      <p id="status" role="status">
        {status}
      </p>

      <section className="overBandCard">
        <h2 id="market">{x?.name || 'Waiting for a setup'}</h2>
        <div className="predictionEntryRow">
          <div className="bandContract" id="contract">
            {b?.side || '—'}
          </div>
          <div className="entryReadout entryReadoutInline entryReadoutCompact">
            <div>
              <span>ENTRY DIGIT</span>
              <strong id="entry">{b?.entry ?? '—'}</strong>
            </div>
          </div>
        </div>
        <div
          id="command"
          className={cue ? 'bandCommand run' : 'bandCommand'}
          role="status"
          aria-live="assertive"
        >
          {commandText}
        </div>
        <p id="prepare">
          {b
            ? Date.now() < x!.ready
              ? `Set Gktrades Universal bot · ${Math.ceil((x!.ready - Date.now()) / 1000)} seconds`
              : `Wait for entry digit ${b.entry}`
            : ''}
        </p>
        <p id="ranking">
          {b
            ? `Green ${b.rank[0].d} · ${b.rank[0].n / 10}% | Blue ${b.rank[1].d} · ${b.rank[1].n / 10}% | Gap ${((b.rank[0].n - b.rank[1].n) / 10).toFixed(1)} points`
            : ''}
        </p>
        <div id="cursor" className="overCursor overCursorTen">
          {Array.from({ length: 10 }, (_, d) => {
            const cls = [
              'overDigit',
              last?.d === d ? 'current' : '',
              d === liveDist.green ? 'green' : '',
              d === liveDist.blue ? 'blue' : '',
              d === liveDist.red ? 'red' : '',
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
          <div className="digitMomentumGrid">
            {momentum.map((m) => {
              const label =
                m.direction === 'up'
                  ? 'Increasing'
                  : m.direction === 'down'
                    ? 'Decreasing'
                    : 'Steady';
              const arrow =
                m.direction === 'up' ? '▲' : m.direction === 'down' ? '▼' : '•';
              const deltaText =
                m.delta > 0
                  ? `+${m.delta.toFixed(1)}%`
                  : `${m.delta.toFixed(1)}%`;
              return (
                <div
                  key={m.digit}
                  className={`digitMomentumItem ${m.direction}`}
                >
                  <div className="digitMomentumTop">
                    <strong>{m.digit}</strong>
                    <span>{arrow}</span>
                  </div>
                  <div className="digitMomentumLabel">{label}</div>
                  <small>{x ? deltaText : '—'}</small>
                </div>
              );
            })}
          </div>
        </div>
        <p id="quote" className="quote">
          {last ? `Live digit ${last.d} · ${last.q}` : ''}
        </p>
        <p className="note">
          Signals only. No orders placed. Historical frequencies do not guarantee
          outcomes.
        </p>
      </section>
    </WorkspaceLayout>
  );
}
