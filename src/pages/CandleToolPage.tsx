import { useCallback, useEffect, useRef, useState } from 'react';
import { NoorChart } from '../components/NoorChart';
import { FeedbackTopic, WorkspaceLayout } from '../components/WorkspaceLayout';
import {
  Candle,
  CandleTick,
  EngineEvent,
  HighLowEngine,
  HighLowState,
  OnlyEngine,
  OnlyState,
  ResetEngine,
  RiseEngine,
  RiseState,
} from '../engines/candleEngines';
import { SetupWindow, SetupWindowState } from '../engines/setupWindow';
import { generateSimCandles, SIM_VOLATILITIES } from '../engines/volatilityFallback';

type CandleToolKind = 'only' | 'rise-fall' | 'high-low' | 'reset';

interface CandleToolPageProps {
  tool: CandleToolKind;
  onNavigate: (path: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

interface CandleMarket {
  symbol: string;
  name: string;
  pip: number;
  candles: Candle[];
  onlyState: OnlyState;
  riseState: RiseState;
  highLowState: HighLowState;
  seen: number;
  support: Array<{
    contract_type: string;
    expiry_type: string;
    min_contract_duration?: string;
    max_contract_duration?: string;
  }> | null;
}

export function CandleToolPage({
  tool,
  onNavigate,
  theme,
  onToggleTheme,
}: CandleToolPageProps) {
  const [platformChecked, setPlatformChecked] = useState(false);
  const [botChecked, setBotChecked] = useState(false);
  const [agreementNotice, setAgreementNotice] = useState(
    tool === 'high-low'
      ? 'Confirm your bot before scanning.'
      : 'Confirm both before scanning.'
  );
  const [selectedMarket, setSelectedMarket] = useState('auto');
  const [scanEnabled, setScanEnabled] = useState(false);
  const [running, setRunning] = useState(true);
  const [statusText, setStatusText] = useState('Connecting Deriv…');
  const [setupNotice, setSetupNotice] = useState('');
  const [, setRenderTick] = useState(0);

  const marketsRef = useRef<Map<string, CandleMarket>>(new Map());
  const focusRef = useRef<string | null>(null);
  const activeRef = useRef(false);
  const alertRef = useRef<{
    symbol: string;
    side: 'up' | 'down';
    entry: CandleTick;
    shownAt: number;
  } | null>(null);
  const nextScanAtRef = useRef(0);
  const cooldownRef = useRef<Map<string, number>>(new Map());
  const prepRef = useRef<SetupWindowState>(SetupWindow.create());

  const scanEnabledRef = useRef(scanEnabled);
  scanEnabledRef.current = scanEnabled;
  const runningRef = useRef(running);
  runningRef.current = running;
  const selectedMarketRef = useRef(selectedMarket);
  selectedMarketRef.current = selectedMarket;

  const agreementOk =
    tool === 'high-low' ? botChecked : platformChecked && botChecked;

  const contractSupported = useCallback(
    (m: CandleMarket, side: 'up' | 'down') => {
      if (!m.support) return true; // allow during initial check / sim
      if (tool === 'only') {
        return m.support.some(
          (c) =>
            c.contract_type === (side === 'up' ? 'RUNHIGH' : 'RUNLOW') &&
            c.expiry_type === 'tick' &&
            parseInt(c.min_contract_duration || '2', 10) <= 2
        );
      }
      if (tool === 'rise-fall') {
        return m.support.some(
          (c) =>
            c.contract_type === (side === 'up' ? 'CALL' : 'PUT') &&
            c.expiry_type === 'tick' &&
            parseInt(c.min_contract_duration || '2', 10) <= 2 &&
            parseInt(c.max_contract_duration || '5', 10) >= 2
        );
      }
      if (tool === 'high-low') {
        return m.support.some(
          (c) =>
            c.contract_type === (side === 'down' ? 'TICKHIGH' : 'TICKLOW') &&
            c.expiry_type === 'tick' &&
            parseInt(c.min_contract_duration || '5', 10) <= 5 &&
            parseInt(c.max_contract_duration || '5', 10) >= 5
        );
      }
      return m.support.some(
        (c) =>
          c.contract_type === (side === 'up' ? 'RESETCALL' : 'RESETPUT') &&
          c.expiry_type === 'tick' &&
          parseInt(c.min_contract_duration || '5', 10) <= 5 &&
          parseInt(c.max_contract_duration || '5', 10) >= 5
      );
    },
    [tool]
  );

  const candidateFor = useCallback(
    (symbol: string, m: CandleMarket) => {
      const epoch = Math.floor(Date.now() / 1000);
      if (Date.now() - m.seen >= 10000) return null;
      let side: 'up' | 'down' | null = null;
      let retests = 0;

      if (tool === 'only') {
        const s = OnlyEngine.setup(m.candles, epoch);
        side = s?.side ?? null;
        retests = s?.pushes ?? 0;
      } else if (tool === 'high-low') {
        const s = HighLowEngine.setup(m.candles, epoch);
        side = s?.side ?? null;
        retests = s?.pushes ?? 0;
      } else if (tool === 'rise-fall') {
        side = RiseEngine.trend(m.candles, epoch, m.riseState);
        retests = m.riseState.count || 0;
      } else {
        side = ResetEngine.trend(m.candles, epoch, m.riseState);
        retests = m.riseState.count || 0;
      }

      if (!side || !contractSupported(m, side)) return null;
      return { symbol, name: m.name, side, retests };
    },
    [contractSupported, tool]
  );

  const selectScanFocus = useCallback(() => {
    if (!agreementOk) return;
    if (
      alertRef.current &&
      Date.now() - alertRef.current.shownAt >= 7000 &&
      !activeRef.current
    ) {
      alertRef.current = null;
    }
    if (!scanEnabledRef.current || Date.now() < nextScanAtRef.current) return;

    const focusSym = focusRef.current;
    const m = focusSym ? marketsRef.current.get(focusSym) : undefined;
    const c = m && focusSym ? candidateFor(focusSym, m) : null;

    if (m && prepRef.current.key) {
      SetupWindow.check(
        prepRef.current,
        c ? `${c.symbol}:${c.side}` : '',
        !!c,
        setSetupNotice
      );
      if (prepRef.current.invalid) {
        if (!activeRef.current && Date.now() >= prepRef.current.until) {
          if (focusSym) cooldownRef.current.set(focusSym, Date.now() + 30000);
          focusRef.current = null;
          alertRef.current = null;
          prepRef.current.key = null;
          nextScanAtRef.current = Date.now() + 1000;
          setSelectedMarket('auto');
        }
        return;
      }
      return;
    }

    if (activeRef.current || alertRef.current) return;

    const entries = Array.from(marketsRef.current, ([s, mk]) => candidateFor(s, mk))
      .filter((x): x is NonNullable<typeof x> => !!x)
      .filter(
        (x) =>
          (selectedMarketRef.current === 'auto' ||
            selectedMarketRef.current === x.symbol) &&
          Date.now() >= (cooldownRef.current.get(x.symbol) || 0)
      )
      .sort((a, b) => b.retests - a.retests);

    if (entries[0]) {
      focusRef.current = entries[0].symbol;
      SetupWindow.select(
        prepRef.current,
        `${entries[0].symbol}:${entries[0].side}`,
        20000,
        setSetupNotice
      );
    }
  }, [agreementOk, candidateFor]);

  const handleTick = useCallback(
    (symbol: string, tick: CandleTick) => {
      const m = marketsRef.current.get(symbol);
      if (!m) return;
      m.seen = Date.now();

      // Update live forming candle
      const minuteEpoch = tick.t - (tick.t % 60);
      const lastC = m.candles[m.candles.length - 1];
      if (!lastC || lastC.epoch < minuteEpoch) {
        m.candles = [
          ...m.candles,
          {
            epoch: minuteEpoch,
            open: tick.q,
            high: tick.q,
            low: tick.q,
            close: tick.q,
          },
        ].slice(-500);
      } else if (lastC.epoch === minuteEpoch) {
        lastC.high = Math.max(lastC.high, tick.q);
        lastC.low = Math.min(lastC.low, tick.q);
        lastC.close = tick.q;
      }

      if (!scanEnabledRef.current || !SetupWindow.ready(prepRef.current)) return;
      if (focusRef.current !== symbol) return;

      const epoch = Math.floor(Date.now() / 1000);
      let events: EngineEvent[] = [];

      if (tool === 'only') {
        const setup = OnlyEngine.setup(m.candles, epoch);
        events = OnlyEngine.advance(
          m.onlyState,
          tick,
          setup?.side ?? null,
          setup?.key ?? null
        );
      } else if (tool === 'high-low') {
        const setup = HighLowEngine.setup(m.candles, epoch);
        events = HighLowEngine.advance(
          m.highLowState,
          tick,
          setup?.side ?? null,
          setup?.key ?? null
        );
      } else if (tool === 'rise-fall') {
        const allowed = RiseEngine.trend(m.candles, epoch, m.riseState);
        events = RiseEngine.advance(m.riseState, tick, allowed, m.candles, 2);
      } else {
        const allowed = ResetEngine.trend(m.candles, epoch, m.riseState);
        events = ResetEngine.advance(m.riseState, tick, allowed, m.candles);
      }

      for (const ev of events) {
        if (ev.phase === 'entry' && ev.side && ev.entry) {
          activeRef.current = true;
          alertRef.current = {
            symbol,
            side: ev.side,
            entry: ev.entry,
            shownAt: Date.now(),
          };
        } else if (ev.phase === 'settled') {
          activeRef.current = false;
          SetupWindow.complete(prepRef.current, setSetupNotice);
        } else if (ev.phase === 'cancelled' || ev.phase === 'stop') {
          activeRef.current = false;
          if (ev.reason) {
            SetupWindow.invalidate(prepRef.current, ev.reason, setSetupNotice);
          }
        }
      }
    },
    [tool]
  );

  const handleTickRef = useRef(handleTick);
  handleTickRef.current = handleTick;
  const selectScanFocusRef = useRef(selectScanFocus);
  selectScanFocusRef.current = selectScanFocus;

  useEffect(() => {
    marketsRef.current.clear();
    focusRef.current = null;
    activeRef.current = false;
    alertRef.current = null;
    prepRef.current = SetupWindow.create();
    setSetupNotice('');
    setScanEnabled(false);
    setAgreementNotice(
      tool === 'high-low'
        ? 'Confirm your bot before scanning.'
        : 'Confirm both before scanning.'
    );
    setStatusText('Connecting Deriv…');

    let disposed = false;
    let connected = false;
    let simTimer: number | undefined;
    let pingTimer: number | undefined;

    const startFallback = () => {
      if (disposed || connected) return;
      for (const spec of SIM_VOLATILITIES) {
        marketsRef.current.set(spec.symbol, {
          symbol: spec.symbol,
          name: spec.name,
          pip: spec.pip,
          candles: generateSimCandles(spec, 300),
          onlyState: OnlyEngine.state(),
          riseState: RiseEngine.state(),
          highLowState: HighLowEngine.state(),
          seen: Date.now(),
          support: null,
        });
      }
      if (!focusRef.current) focusRef.current = SIM_VOLATILITIES[0].symbol;
      setRenderTick((n) => n + 1);

      simTimer = window.setInterval(() => {
        if (disposed || !runningRef.current) return;
        const now = Math.floor(Date.now() / 1000);
        for (const spec of SIM_VOLATILITIES) {
          const m = marketsRef.current.get(spec.symbol);
          if (!m) continue;
          const prev = m.candles[m.candles.length - 1]?.close ?? spec.base;
          const nextQ = Number(
            Math.max(0.1, prev + (Math.random() - 0.5) * spec.vol * 1.9).toFixed(
              spec.pip
            )
          );
          handleTickRef.current(spec.symbol, { q: nextQ, t: now });
        }
      }, 1500);
    };

    const ws = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
    const fallbackTimeout = window.setTimeout(() => {
      if (!connected && !disposed) {
        ws.close();
        startFallback();
      }
    }, 5500);

    ws.onopen = () => {
      if (disposed) {
        ws.close();
        return;
      }
      ws.send(JSON.stringify({ active_symbols: 'brief' }));
      pingTimer = window.setInterval(() => {
        if (ws.readyState === 1) ws.send('{"ping":1}');
      }, 30000);
    };

    ws.onmessage = (e) => {
      if (disposed) return;
      let b: Record<string, unknown>;
      try {
        b = JSON.parse(e.data as string);
      } catch {
        return;
      }
      if (Array.isArray(b.active_symbols)) {
        connected = true;
        window.clearTimeout(fallbackTimeout);
        const all = (b.active_symbols as Array<Record<string, unknown>>)
          .map((m) => ({
            symbol: String(m.underlying_symbol || m.symbol || ''),
            display_name: String(
              m.underlying_symbol_name || m.display_name || m.symbol || ''
            ),
            is_trading_suspended: !!m.is_trading_suspended,
          }))
          .filter((m) => /volatility/i.test(m.display_name) && !m.is_trading_suspended)
          .sort(
            (a, c) =>
              Number(/1s/i.test(a.display_name)) -
                Number(/1s/i.test(c.display_name)) ||
              a.display_name.localeCompare(c.display_name, undefined, {
                numeric: true,
              })
          );

        for (const a of all) {
          marketsRef.current.set(a.symbol, {
            symbol: a.symbol,
            name: a.display_name,
            pip: 4,
            candles: [],
            onlyState: OnlyEngine.state(),
            riseState: RiseEngine.state(),
            highLowState: HighLowEngine.state(),
            seen: 0,
            support: null,
          });
          ws.send(
            JSON.stringify({
              ticks_history: a.symbol,
              count: 500,
              end: 'latest',
              style: 'candles',
              granularity: 60,
              subscribe: 1,
            })
          );
          ws.send(JSON.stringify({ ticks: a.symbol, subscribe: 1 }));
          ws.send(JSON.stringify({ contracts_for: a.symbol }));
        }
        if (!focusRef.current && all[0]) focusRef.current = all[0].symbol;
        setRenderTick((n) => n + 1);
        return;
      }

      const tickObj = b.tick as
        | { symbol: string; pip_size?: number; quote: number; epoch: number }
        | undefined;
      const ohlc = b.ohlc as
        | {
            symbol: string;
            open_time: number;
            open: string;
            high: string;
            low: string;
            close: string;
          }
        | undefined;
      const echo = b.echo_req as
        | { ticks_history?: string; contracts_for?: string }
        | undefined;
      const symbol =
        tickObj?.symbol || ohlc?.symbol || echo?.ticks_history || echo?.contracts_for;
      if (!symbol) return;

      const m = marketsRef.current.get(symbol);
      if (!m) return;

      if (b.contracts_for && typeof b.contracts_for === 'object') {
        m.support = (b.contracts_for as { available?: CandleMarket['support'] })
          .available ?? [];
      }
      if (Array.isArray(b.candles)) {
        m.candles = (
          b.candles as Array<{
            epoch: number;
            open: number;
            high: number;
            low: number;
            close: number;
          }>
        ).map((c) => ({
          epoch: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        }));
        if (typeof b.pip_size === 'number') m.pip = b.pip_size;
        m.seen = Date.now();
      }
      if (ohlc) {
        const c: Candle = {
          epoch: Number(ohlc.open_time),
          open: Number(ohlc.open),
          high: Number(ohlc.high),
          low: Number(ohlc.low),
          close: Number(ohlc.close),
        };
        const last = m.candles[m.candles.length - 1];
        if (!last || last.epoch < c.epoch) {
          m.candles = [...m.candles, c].slice(-500);
        } else if (last.epoch === c.epoch) {
          m.candles[m.candles.length - 1] = c;
        }
        m.seen = Date.now();
      }
      if (tickObj) {
        if (typeof tickObj.pip_size === 'number') m.pip = tickObj.pip_size;
        handleTickRef.current(symbol, {
          q: Number(tickObj.quote),
          t: Number(tickObj.epoch),
        });
      }
    };

    ws.onclose = () => {
      if (!connected && !disposed) {
        window.clearTimeout(fallbackTimeout);
        startFallback();
      }
    };

    ws.onerror = () => {
      ws.close();
    };

    const uiInterval = window.setInterval(() => {
      selectScanFocusRef.current();
      const live = Array.from(marketsRef.current.values()).filter(
        (m) => Date.now() - m.seen < 10000
      ).length;
      setStatusText(
        `${live}/${marketsRef.current.size} markets live${scanEnabledRef.current && !focusRef.current ? ' · Waiting for BB / RSI conditions' : ''}`
      );
      setRenderTick((n) => n + 1);
    }, 350);

    return () => {
      disposed = true;
      window.clearTimeout(fallbackTimeout);
      window.clearInterval(uiInterval);
      if (simTimer) window.clearInterval(simTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      ws.close();
    };
  }, [tool]);

  const startScan = (all: boolean) => {
    if (!agreementOk) {
      setAgreementNotice(
        tool === 'high-low'
          ? 'Confirm the revised Gktrade Universal bot on gktrades.site before scanning.'
          : 'Confirm Gktrade Universal bot on gktrades.site before scanning.'
      );
      return;
    }
    setAgreementNotice('Confirmed · ready to scan.');
    setScanEnabled(true);
    scanEnabledRef.current = true;
    if (all) {
      setSelectedMarket('auto');
      selectedMarketRef.current = 'auto';
      focusRef.current = null;
    } else if (selectedMarket !== 'auto') {
      focusRef.current = selectedMarket;
    }
    setRunning(true);
    runningRef.current = true;
    selectScanFocus();
    setRenderTick((n) => n + 1);
  };

  const focusMarket = focusRef.current
    ? marketsRef.current.get(focusRef.current)
    : undefined;
  const focusCandidate =
    focusMarket && focusRef.current
      ? candidateFor(focusRef.current, focusMarket)
      : null;
  const trend = focusCandidate?.side ?? null;
  const fresh = !!focusMarket && Date.now() - focusMarket.seen < 10000;
  const showAlert =
    !!alertRef.current &&
    alertRef.current.symbol === focusRef.current &&
    Date.now() - alertRef.current.shownAt < 7000 &&
    fresh;

  const directionLabel = (() => {
    if (tool === 'only') {
      if (!scanEnabled) return 'LIVE SIGNALS';
      if (alertRef.current)
        return alertRef.current.side === 'up' ? 'ONLY UPS' : 'ONLY DOWNS';
      if (fresh && trend) return trend === 'up' ? 'ONLY UPS' : 'ONLY DOWNS';
      return 'WAITING';
    }
    if (tool === 'rise-fall') {
      if (!scanEnabled) return 'LIVE SIGNALS';
      if (alertRef.current) return alertRef.current.side === 'up' ? 'RISE' : 'FALL';
      if (fresh && trend) return trend === 'up' ? 'RISE' : 'FALL';
      return 'WAITING';
    }
    if (tool === 'high-low') {
      if (!scanEnabled) return 'LIVE SIGNALS';
      if (alertRef.current)
        return alertRef.current.side === 'down' ? 'HIGH TICK' : 'LOW TICK';
      if (fresh && trend) return trend === 'down' ? 'HIGH TICK' : 'LOW TICK';
      return 'WAITING';
    }
    if (!scanEnabled) return 'LIVE SIGNALS';
    if (alertRef.current)
      return alertRef.current.side === 'up' ? 'RESET CALL' : 'RESET PUT';
    if (fresh && trend) return trend === 'up' ? 'RESET CALL' : 'RESET PUT';
    return 'WAITING';
  })();

  let commandClass = '';
  let commandText =
    scanEnabled && Date.now() < nextScanAtRef.current
      ? `SCANNING · ${Math.ceil((nextScanAtRef.current - Date.now()) / 1000)}s`
      : !scanEnabled
        ? 'PRESS SCAN'
        : !running
          ? 'SCAN PAUSED'
          : !fresh
            ? 'WAIT FOR LIVE DATA'
            : showAlert
              ? 'RUN NOW'
              : activeRef.current
                ? 'CHECKING RESULT'
                : trend
                  ? tool === 'high-low' || tool === 'reset'
                    ? 'PREPARE · 5 TICKS'
                    : 'PREPARE · 2 TICKS'
                  : 'SCANNING MARKETS';

  if (showAlert) commandClass = 'run';

  let detailText =
    scanEnabled && Date.now() < nextScanAtRef.current
      ? 'Finding the next market.'
      : showAlert
        ? tool === 'high-low' || tool === 'reset'
          ? 'Entry triggered · 5 ticks.'
          : 'Entry triggered · 2 ticks.'
        : activeRef.current
          ? 'Waiting for result.'
          : trend
            ? 'Prepare your bot · Wait for RUN.'
            : 'Finding a qualifying market.';

  if (scanEnabled && prepRef.current.key && !SetupWindow.ready(prepRef.current)) {
    commandClass = prepRef.current.invalid ? 'stopCommand' : 'preparingSetup';
    commandText = SetupWindow.label(prepRef.current);
    detailText = SetupWindow.detail(prepRef.current);
  } else if (scanEnabled && prepRef.current.key) {
    detailText += ` · Rounds ${prepRef.current.rounds}/5 · Maximum 5 runs.`;
  }

  const meta = {
    only: {
      path: '/only',
      small: 'ONLY UPS / ONLY DOWNS · TWO TICKS',
      h1: 'Only Ups / Downs.',
      guide: null as string | null,
      footer: 'Gktrades Only Ups / Downs · Free analysis workspace · Independent of Deriv',
      topics: [{ value: 'only', label: 'Only Ups / Downs' }] as FeedbackTopic[],
      agreeLabel2:
        'I agree that I am using Gktrade Universal bot on gktrades.site with martingale setting 0.3 for Only Ups / Downs.',
    },
    'rise-fall': {
      path: '/rise-fall',
      small: 'RISE / FALL · TWO TICKS',
      h1: 'Rise / Fall.',
      guide: null,
      footer: 'Gktrades Rise / Fall · Free analysis workspace · Independent of Deriv',
      topics: [{ value: 'rise-fall', label: 'Rise / Fall' }],
      agreeLabel2:
        'I agree that I am using Gktrade Universal bot on gktrades.site with martingale setting 0.3 for Rise / Fall.',
    },
    'high-low': {
      path: '/high-low',
      small: 'HIGH / LOW TICK · FIVE TICKS',
      h1: 'High / Low Tick.',
      guide:
        '5 ticks · Predict tick 1 · High Tick: Only Downs setup. Low Tick: Only Ups setup. Prepare the same market and contract on your bot. Wait for RUN.',
      footer: 'Gktrades High / Low Tick · Free analysis workspace · Independent of Deriv',
      topics: [] as FeedbackTopic[],
      agreeLabel2: '',
    },
    reset: {
      path: '/reset',
      small: 'RESET CALL / PUT · FIVE TICKS',
      h1: 'Reset Call / Put.',
      guide:
        '5 ticks · Reset Call uses the Rise entry. Reset Put uses the Fall entry. Prepare your bot and wait for RUN THE BOT.',
      footer: 'Gktrades Reset Call / Put · Free analysis workspace · Independent of Deriv',
      topics: [{ value: 'reset', label: 'Reset Call / Put' }],
      agreeLabel2:
        'I agree that I am using Gktrade Universal bot on gktrades.site with martingale setting 0.3 for Reset Call / Put.',
    },
  }[tool];

  const allMarkets = Array.from(marketsRef.current.values());

  return (
    <WorkspaceLayout
      currentPath={meta.path}
      onNavigate={onNavigate}
      theme={theme}
      onToggleTheme={onToggleTheme}
      onlyWorkspace
      feedbackTopics={meta.topics}
      footerText={meta.footer}
    >
      <p id="setupNotice" className="setupNotice" role="alert" aria-live="assertive">
        {setupNotice}
      </p>

      <small>{meta.small}</small>
      <h1>{meta.h1}</h1>

      {meta.guide && (
        <p className="highLowGuide" style={{ fontSize: 13 }}>
          {meta.guide}
        </p>
      )}

      {tool === 'high-low' ? (
        <section className="botConfirmation">
          <strong>Recommended bot: Gktrade Universal bot on gktrades.site · Revised version</strong>
          <label htmlFor="highLowBotConfirmed">
            <input
              type="checkbox"
              id="highLowBotConfirmed"
              checked={botChecked}
              onChange={(e) => setBotChecked(e.target.checked)}
            />
            I confirm I’m using the revised Gktrade Universal bot on gktrades.site with martingale
            setting 0.3.
          </label>
          <p id="highLowBotNotice" role="status">
            {agreementNotice}
          </p>
        </section>
      ) : (
        <section className="onlyAgreement">
          <strong>This tool is created to be used only at gktrades.site.</strong>
          <label>
            <input
              type="checkbox"
              checked={platformChecked}
              onChange={(e) => setPlatformChecked(e.target.checked)}
            />
            I agree that I am using gktrades.site.
          </label>
          <label>
            <input
              type="checkbox"
              checked={botChecked}
              onChange={(e) => setBotChecked(e.target.checked)}
            />
            {meta.agreeLabel2}
          </label>
          <p id="onlyAgreementNotice" role="status">
            {agreementNotice}
          </p>
          <a href="https://gktrades.site" target="_blank" rel="noopener noreferrer">
            Open gktrades.site
          </a>
        </section>
      )}

      <div className="simpleScanAction">
        <button
          type="button"
          className="scanPrimary"
          onClick={() => startScan(true)}
        >
          Scan all markets
        </button>
      </div>

      <details className="advancedMarket">
        <summary>Markets</summary>
        <div className="controls">
          <label htmlFor="market">Market</label>
          <select
            id="market"
            value={selectedMarket}
            onChange={(e) => setSelectedMarket(e.target.value)}
          >
            <option value="auto">Auto · all volatilities</option>
            {allMarkets.map((m) => (
              <option key={m.symbol} value={m.symbol}>
                {m.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => startScan(false)}>
            Get signals
          </button>
          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
          >
            {running ? 'Pause scanner' : 'Resume scanner'}
          </button>
        </div>
      </details>

      <p id="status" className="status" role="status">
        {statusText}
      </p>

      <section>
        <h2 id="focus">{focusMarket?.name || 'Scanning markets…'}</h2>
        <div id="onlyDirection">{directionLabel}</div>
        <p className="onlyUseNotice">Use only with Gktrade Universal bot on gktrades.site</p>
        <div id="command" className={commandClass} role="status" aria-live="assertive">
          {commandText}
        </div>
        <p id="detail">{detailText}</p>

        <details className="chartDetails">
          <summary>Chart</summary>
          <NoorChart
            candles={focusMarket?.candles ?? []}
            pip={focusMarket?.pip ?? 2}
          />
        </details>
      </section>

      <details className="allMarketsDetails">
        <summary>All markets</summary>
        <p>Choose your market.</p>
        <div id="marketList" className="marketList">
          {allMarkets.length === 0 ? (
            <p>Loading the Deriv market directory…</p>
          ) : (
            allMarkets.map((m) => {
              const isLive = Date.now() - m.seen < 10000;
              const cand = candidateFor(m.symbol, m);
              const isSelected = focusRef.current === m.symbol;
              return (
                <button
                  key={m.symbol}
                  type="button"
                  className={`marketTile ${isSelected ? 'selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedMarket(m.symbol);
                    focusRef.current = m.symbol;
                    setRenderTick((n) => n + 1);
                  }}
                >
                  <strong>{m.name}</strong>
                  <small>
                    {m.symbol} · {isLive ? 'LIVE' : 'CONNECTING'}
                  </small>
                  <span>
                    {cand?.side === 'up'
                      ? 'Lower-band reversal setup'
                      : cand?.side === 'down'
                        ? 'Upper-band reversal setup'
                        : 'Waiting for BB / RSI setup'}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </details>

      <p className="note">
        {tool === 'high-low'
          ? 'Signals only · No trades placed. Set your bot to 5 ticks and predict tick 1.'
          : 'Signals only · No trades placed.'}
      </p>
    </WorkspaceLayout>
  );
}
