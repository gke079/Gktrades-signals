import { useCallback, useEffect, useRef, useState } from 'react';
import { FeedbackTopic, WorkspaceLayout } from '../components/WorkspaceLayout';
import { Candle } from '../engines/candleEngines';
import { analyseOnlyUpMacd, OnlyUpMacdAnalysis } from '../engines/onlyUpMacd';
import { generateSimCandles, SIM_VOLATILITIES } from '../engines/volatilityFallback';

interface OnlyUpPageProps {
  onNavigate: (path: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

interface OnlyUpMarket {
  symbol: string;
  name: string;
  pip: number;
  candles: Candle[];
  seen: number;
  analysis: OnlyUpMacdAnalysis;
}

const FEEDBACK_TOPICS: FeedbackTopic[] = [
  { value: 'only-up-macd', label: 'Only Up · 1m MACD' },
];

export function OnlyUpPage({
  onNavigate,
  theme,
  onToggleTheme,
}: OnlyUpPageProps) {
  const [scanEnabled, setScanEnabled] = useState(false);
  const [selectedMarket, setSelectedMarket] = useState<string>('auto');
  const [statusText, setStatusText] = useState('Connecting Deriv…');
  const [, setRenderTick] = useState(0);

  const marketsRef = useRef<Map<string, OnlyUpMarket>>(new Map());
  const focusRef = useRef<string | null>(null);
  const clockOffsetRef = useRef(0);
  const scanEnabledRef = useRef(scanEnabled);
  scanEnabledRef.current = scanEnabled;
  const selectedMarketRef = useRef(selectedMarket);
  selectedMarketRef.current = selectedMarket;

  const updateMarketAnalysis = useCallback((m: OnlyUpMarket) => {
    m.analysis = analyseOnlyUpMacd(m.candles);
  }, []);

  const pickBestFocus = useCallback(() => {
    const now = Date.now();
    const live = Array.from(marketsRef.current.values()).filter(
      (m) => now - m.seen < 12000
    );
    if (live.length === 0) return;

    if (selectedMarketRef.current !== 'auto') {
      if (marketsRef.current.has(selectedMarketRef.current)) {
        focusRef.current = selectedMarketRef.current;
      }
      return;
    }

    const currentFocus = focusRef.current
      ? marketsRef.current.get(focusRef.current)
      : undefined;
    if (
      currentFocus &&
      now - currentFocus.seen < 12000 &&
      currentFocus.analysis.qualifies
    ) {
      return;
    }

    const bestQualifying = live
      .filter((m) => m.analysis.qualifies)
      .sort((a, b) => b.analysis.score - a.analysis.score)[0];

    if (bestQualifying) {
      focusRef.current = bestQualifying.symbol;
    } else if (!focusRef.current && live[0]) {
      focusRef.current = live[0].symbol;
    }
  }, []);

  const handleTick = useCallback(
    (symbol: string, quote: number, epoch: number) => {
      const m = marketsRef.current.get(symbol);
      if (!m) return;
      m.seen = Date.now();

      const minuteEpoch = epoch - (epoch % 60);
      const lastC = m.candles[m.candles.length - 1];
      if (!lastC || lastC.epoch < minuteEpoch) {
        m.candles = [
          ...m.candles,
          {
            epoch: minuteEpoch,
            open: quote,
            high: quote,
            low: quote,
            close: quote,
          },
        ].slice(-500);
      } else if (lastC.epoch === minuteEpoch) {
        m.candles[m.candles.length - 1] = {
          ...lastC,
          high: Math.max(lastC.high, quote),
          low: Math.min(lastC.low, quote),
          close: quote,
        };
      }
      updateMarketAnalysis(m);
      if (scanEnabledRef.current) pickBestFocus();
    },
    [pickBestFocus, updateMarketAnalysis]
  );

  const handleTickRef = useRef(handleTick);
  handleTickRef.current = handleTick;
  const pickBestFocusRef = useRef(pickBestFocus);
  pickBestFocusRef.current = pickBestFocus;

  useEffect(() => {
    marketsRef.current.clear();
    focusRef.current = null;
    setStatusText('Connecting Deriv…');

    let disposed = false;
    let connected = false;
    let simTimer: number | undefined;
    let pingTimer: number | undefined;

    const startFallback = () => {
      if (disposed || connected) return;
      for (const spec of SIM_VOLATILITIES) {
        const candles = generateSimCandles(spec, 300);
        const m: OnlyUpMarket = {
          symbol: spec.symbol,
          name: spec.name,
          pip: spec.pip,
          candles,
          seen: Date.now(),
          analysis: analyseOnlyUpMacd(candles),
        };
        marketsRef.current.set(spec.symbol, m);
      }
      if (!focusRef.current) focusRef.current = SIM_VOLATILITIES[0].symbol;
      setRenderTick((n) => n + 1);

      simTimer = window.setInterval(() => {
        if (disposed) return;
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
          handleTickRef.current(spec.symbol, nextQ, now);
        }
      }, 1000);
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
            seen: 0,
            analysis: analyseOnlyUpMacd([]),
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
      const echo = b.echo_req as { ticks_history?: string } | undefined;
      const symbol = tickObj?.symbol || ohlc?.symbol || echo?.ticks_history;
      if (!symbol) return;
      const m = marketsRef.current.get(symbol);
      if (!m) return;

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
        updateMarketAnalysis(m);
        if (scanEnabledRef.current) pickBestFocusRef.current();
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
        updateMarketAnalysis(m);
        if (scanEnabledRef.current) pickBestFocusRef.current();
      }

      if (tickObj) {
        const delta = tickObj.epoch - Date.now() / 1000;
        if (Math.abs(delta) > 3) clockOffsetRef.current = delta;
        if (typeof tickObj.pip_size === 'number') m.pip = tickObj.pip_size;
        handleTickRef.current(
          symbol,
          Number(tickObj.quote),
          Number(tickObj.epoch)
        );
      }
    };

    ws.onclose = () => {
      if (!connected && !disposed) {
        window.clearTimeout(fallbackTimeout);
        startFallback();
      }
    };

    ws.onerror = () => ws.close();

    const uiInterval = window.setInterval(() => {
      if (scanEnabledRef.current) pickBestFocusRef.current();
      const live = Array.from(marketsRef.current.values()).filter(
        (m) => Date.now() - m.seen < 12000
      ).length;
      const qualifyingCount = Array.from(marketsRef.current.values()).filter(
        (m) => Date.now() - m.seen < 12000 && m.analysis.qualifies
      ).length;
      if (marketsRef.current.size > 0) {
        setStatusText(
          `${live}/${marketsRef.current.size} markets live · ${qualifyingCount} qualifying (Faded Red / Dark Green MACD)`
        );
      }
      setRenderTick((n) => n + 1);
    }, 250);

    return () => {
      disposed = true;
      window.clearTimeout(fallbackTimeout);
      window.clearInterval(uiInterval);
      if (simTimer) window.clearInterval(simTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      ws.close();
    };
  }, [updateMarketAnalysis]);

  const handleScan = () => {
    setScanEnabled(true);
    scanEnabledRef.current = true;
    pickBestFocus();
    setRenderTick((n) => n + 1);
  };

  const handlePause = () => {
    setScanEnabled(false);
    scanEnabledRef.current = false;
    setRenderTick((n) => n + 1);
  };

  const nowSec = Math.floor(Date.now() / 1000 + clockOffsetRef.current);
  const secondsRemaining = 60 - (nowSec % 60);
  const inEntryWindow = secondsRemaining <= 7 && secondsRemaining >= 1;

  const allMarkets = Array.from(marketsRef.current.values());
  const qualifyingMarkets = allMarkets
    .filter((m) => Date.now() - m.seen < 12000 && m.analysis.qualifies)
    .sort((a, b) => b.analysis.score - a.analysis.score);

  const focusMarket = focusRef.current
    ? marketsRef.current.get(focusRef.current)
    : allMarkets[0];
  const focusFresh = !!focusMarket && Date.now() - focusMarket.seen < 12000;
  const focusAnalysis = focusMarket?.analysis ?? analyseOnlyUpMacd([]);

  const entryTriggered =
    scanEnabled && focusFresh && focusAnalysis.qualifies && inEntryWindow;

  let commandClass = 'bandCommand';
  let commandText = 'PRESS SCAN TO ANALYSE';
  let detailText =
    'Scans 1-minute candlesticks across all markets for Faded Red or Dark Green MACD histogram.';

  if (scanEnabled) {
    if (!focusFresh || !focusAnalysis.ready) {
      commandText = 'COLLECTING 1M CANDLES…';
      detailText = 'Waiting for live 1-minute candle history and MACD (12, 26, 9).';
    } else if (entryTriggered) {
      commandClass = 'bandCommand run';
      commandText = `RUN THE BOT · ONLY UP (${secondsRemaining}s LEFT)`;
      detailText = `Confirmed ${focusAnalysis.stateLabel}. 1-minute candle closes in ${secondsRemaining} seconds — execute Only Up now.`;
    } else if (focusAnalysis.qualifies) {
      commandClass = 'bandCommand preparingSetup';
      commandText = `MARKET OKAY · WAIT FOR 7s CLOSE (${secondsRemaining}s)`;
      detailText = `MACD histogram is ${focusAnalysis.stateLabel}. Prepare Only Up on Gktrade Universal bot and enter when 7 seconds remain.`;
    } else {
      commandText = 'SCANNING FOR FADED RED / DARK GREEN';
      detailText = `Current market MACD: ${focusAnalysis.stateLabel}. Waiting for a qualifying market.`;
    }
  }

  return (
    <WorkspaceLayout
      currentPath="/only-up"
      onNavigate={onNavigate}
      theme={theme}
      onToggleTheme={onToggleTheme}
      feedbackTopics={FEEDBACK_TOPICS}
      footerText="Gktrades Only Up · 1m MACD Analysis · Independent of Deriv"
    >
      <div className="intro">
        <div>
          <span className="eyebrow">ONLY UP · 1-MINUTE MACD SCANNER</span>
          <h1>Only Up.</h1>
          <p>
            Scans all markets on the 1-minute timeframe using MACD (12, 26, 9). A
            qualifying market shows a <b>Faded Red</b> or <b>Dark Green</b> MACD
            histogram, with entry triggered when <b>7 seconds</b> remain before the
            1-minute candlestick closes.
          </p>
          <span className="membership">Free access active</span>
        </div>
      </div>

      <section className="platformPanel">
        <strong>Only Up Signal Scanner</strong>
        <a href="https://gktrades.site" target="_blank" rel="noopener noreferrer">
          Trade on gktrades.site ↗
        </a>
        <span>
          Bot: <b>Gktrade Universal bot on gktrades.site</b>
        </span>
        <div className="onlyUpControls">
          <button type="button" className="scanPrimary" onClick={handleScan}>
            Scan all markets
          </button>
          <button type="button" onClick={handlePause}>
            Pause
          </button>
          <select
            aria-label="Select market for Advanced Trading View"
            value={selectedMarket}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedMarket(val);
              selectedMarketRef.current = val;
              if (val !== 'auto') {
                focusRef.current = val;
              } else {
                pickBestFocus();
              }
              setRenderTick((n) => n + 1);
            }}
          >
            <option value="auto">Auto · Best qualifying market</option>
            {allMarkets.map((m) => (
              <option key={m.symbol} value={m.symbol}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      </section>

      <p id="onlyUpStatus" className="status" role="status">
        {statusText}
      </p>

      <section className="overBandCard onlyUpSignalCard">
        <div className="onlyUpHeaderRow">
          <div>
            <span className="fieldLabel">ACTIVE MARKET · 1 MINUTE TIMEFRAME</span>
            <h2>{focusMarket?.name || 'Scanning markets…'}</h2>
          </div>
          <div className="onlyUpStatGroup">
            <div className="onlyUpStatBox">
              <span>MACD HISTOGRAM</span>
              <strong
                className={
                  focusAnalysis.qualifies ? 'onlyUpStatOk' : 'onlyUpStatNeutral'
                }
              >
                {focusAnalysis.state === 'dark-green'
                  ? 'DARK GREEN ✓'
                  : focusAnalysis.state === 'faded-red'
                    ? 'FADED RED ✓'
                    : focusAnalysis.stateLabel}
              </strong>
            </div>
            <div className="onlyUpStatBox">
              <span>CANDLE CLOSE IN</span>
              <strong className={inEntryWindow ? 'onlyUpStatHot' : undefined}>
                00:{String(secondsRemaining).padStart(2, '0')}
              </strong>
            </div>
          </div>
        </div>

        <div className={commandClass} role="status" aria-live="assertive">
          {commandText}
        </div>
        <p style={{ fontSize: 13, lineHeight: 1.6, margin: '8px 0 0' }}>
          {detailText}
        </p>
      </section>

      <aside className="validityBoard" aria-labelledby="onlyUpWatchTitle">
        <div>
          <span className="eyebrow">QUALIFYING MARKETS · 1M MACD</span>
          <h2 id="onlyUpWatchTitle">Markets okay for Only Up</h2>
          <p>
            Click any qualifying market below to monitor its 1-minute MACD status and
            candle close countdown above.
          </p>
        </div>
        <ul id="onlyUpQualifyingList" role="status" aria-live="polite">
          {qualifyingMarkets.length === 0 ? (
            <li>
              {allMarkets.length === 0
                ? 'Loading market candles…'
                : 'No market currently shows Faded Red or Dark Green MACD histogram.'}
            </li>
          ) : (
            qualifyingMarkets.map((m) => {
              const isSelected = focusMarket?.symbol === m.symbol;
              return (
                <li
                  key={m.symbol}
                  className={`validityCard valid onlyUpMarketItem ${isSelected ? 'selected' : ''}`}
                >
                  <button
                    type="button"
                    className="onlyUpTileBtn"
                    onClick={() => {
                      setSelectedMarket(m.symbol);
                      selectedMarketRef.current = m.symbol;
                      focusRef.current = m.symbol;
                      setRenderTick((n) => n + 1);
                    }}
                  >
                    <strong>{m.name}</strong>
                    <span>
                      {m.analysis.state === 'dark-green'
                        ? 'MACD: Dark Green'
                        : 'MACD: Faded Red'}
                    </span>
                    <b>
                      {inEntryWindow && scanEnabled
                        ? `RUN ONLY UP · ${secondsRemaining}s`
                        : `MARKET OKAY · ${secondsRemaining}s TO CLOSE`}
                    </b>
                    <small>Click to monitor this market</small>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </aside>

      <p className="note">
        Signals only. Confirm the 1-minute MACD histogram (Faded Red or Dark Green) and
        enter Only Up with 7 seconds remaining before candle close.
      </p>
    </WorkspaceLayout>
  );
}
