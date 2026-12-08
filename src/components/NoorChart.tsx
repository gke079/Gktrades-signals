import { useMemo, useRef, useState } from 'react';
import { Candle, OnlyEngine } from '../engines/candleEngines';

interface NoorChartProps {
  candles: Candle[];
  pip: number;
}

export function NoorChart({ candles, pip }: NoorChartProps) {
  const [count, setCount] = useState(60);
  const [offset, setOffset] = useState(0);
  const [indicators, setIndicators] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);

  const visible = useMemo(() => {
    const end = Math.max(0, candles.length - offset);
    const start = Math.max(0, end - count);
    return { start, end, slice: candles.slice(start, end) };
  }, [candles, count, offset]);

  const W = 1000;
  const H = 300;
  const padR = 90;
  const padB = 34;
  const plot = W - padR;
  const ph = H - padB;

  const indAll = useMemo(
    () => (indicators ? OnlyEngine.indicators(candles) : []),
    [candles, indicators]
  );

  const c = visible.slice;
  if (c.length < 2) {
    return (
      <div>
        <div className="chartBar">
          <strong>1 MINUTE · BOLLINGER + RSI</strong>
          <button type="button" onClick={() => setCount((n) => Math.max(15, Math.floor(n * 0.8)))}>+</button>
          <button type="button" onClick={() => setCount((n) => Math.min(300, Math.ceil(n * 1.25)))}>−</button>
          <button type="button" onClick={() => setOffset((o) => Math.min(Math.max(0, candles.length - 15), o + Math.ceil(count / 3)))}>←</button>
          <button type="button" onClick={() => setOffset((o) => Math.max(0, o - Math.ceil(count / 3)))}>→</button>
          <button type="button" onClick={() => setOffset(0)}>Live</button>
          <button
            type="button"
            aria-pressed={indicators}
            onClick={() => setIndicators((v) => !v)}
          >
            BB 20 / 2 · RSI 14
          </button>
        </div>
        <p id="chartOhlc">Loading candles…</p>
        <div id="chart" />
        <small id="chartWindow">Waiting for 1-minute candle history</small>
      </div>
    );
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (const b of c) {
    if (b.low < lo) lo = b.low;
    if (b.high > hi) hi = b.high;
  }
  const pad = (hi - lo || 1) * 0.1;
  lo -= pad;
  hi += pad;

  const y = (v: number) => ((hi - v) / (hi - lo)) * ph;
  const step = plot / c.length;
  const x = (i: number) => (i + 0.5) * step;
  const width = Math.max(1, step * 0.65);

  const indSlice = indicators ? indAll.slice(visible.start, visible.end) : [];
  const last = c[c.length - 1];
  const idx =
    hover === null
      ? c.length - 1
      : Math.max(0, Math.min(c.length - 1, Math.floor(hover * c.length)));
  const hovered = c[idx];
  const latestRsi = indAll[indAll.length - 1]?.rsi;

  return (
    <div>
      <div className="chartBar">
        <strong>1 MINUTE · BOLLINGER + RSI</strong>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => setCount((n) => Math.max(15, Math.floor(n * 0.8)))}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => setCount((n) => Math.min(300, Math.ceil(n * 1.25)))}
        >
          −
        </button>
        <button
          type="button"
          aria-label="Earlier candles"
          onClick={() =>
            setOffset((o) =>
              Math.min(Math.max(0, candles.length - 15), o + Math.ceil(count / 3))
            )
          }
        >
          ←
        </button>
        <button
          type="button"
          aria-label="Later candles"
          onClick={() => setOffset((o) => Math.max(0, o - Math.ceil(count / 3)))}
        >
          →
        </button>
        <button type="button" onClick={() => setOffset(0)}>
          Live
        </button>
        <button
          type="button"
          aria-pressed={indicators}
          onClick={() => setIndicators((v) => !v)}
        >
          BB 20 / 2 · RSI 14
        </button>
      </div>

      <p id="chartOhlc">
        {new Date(hovered.epoch * 1000)
          .toISOString()
          .slice(0, 16)
          .replace('T', ' ')}{' '}
        UTC · O {hovered.open.toFixed(pip)} H {hovered.high.toFixed(pip)} L{' '}
        {hovered.low.toFixed(pip)} C {hovered.close.toFixed(pip)}
      </p>

      <div
        id="chart"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width / 0.91)));
          if (dragRef.current !== null) {
            setOffset((o) =>
              Math.max(
                0,
                Math.min(
                  Math.max(0, candles.length - 15),
                  o + Math.round(((dragRef.current! - e.clientX) / r.width) * count)
                )
              )
            );
            dragRef.current = e.clientX;
          }
        }}
        onPointerLeave={() => {
          setHover(null);
          dragRef.current = null;
        }}
        onPointerDown={(e) => {
          dragRef.current = e.clientX;
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onWheel={(e) => {
          e.preventDefault();
          setCount((n) =>
            Math.max(15, Math.min(300, Math.round(n * (e.deltaY > 0 ? 1.1 : 0.9))))
          );
        }}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Interactive one-minute Deriv candlestick chart"
          style={{ width: '100%', display: 'block' }}
        >
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const v = lo + ((hi - lo) * i) / 5;
            const yy = y(v);
            return (
              <g key={i}>
                <path d={`M0 ${yy}H${plot}`} stroke="#24364C" />
                <text x={plot + 8} y={yy + 4} fill="#9CACBF" fontSize="12">
                  {v.toFixed(pip)}
                </text>
              </g>
            );
          })}

          {c.map((b, i) => {
            const color = b.close >= b.open ? '#46D58A' : '#EF5B62';
            const showTime = i % Math.max(1, Math.floor(c.length / 6)) === 0;
            return (
              <g key={b.epoch}>
                <g stroke={color}>
                  <path d={`M${x(i)} ${y(b.high)}V${y(b.low)}`} />
                  <rect
                    x={x(i) - width / 2}
                    y={Math.min(y(b.open), y(b.close))}
                    width={width}
                    height={Math.max(1, Math.abs(y(b.open) - y(b.close)))}
                    fill={color}
                  />
                </g>
                {showTime && (
                  <text
                    x={x(i)}
                    y={H - 10}
                    textAnchor="middle"
                    fill="#9CACBF"
                    fontSize="12"
                  >
                    {new Date(b.epoch * 1000).toISOString().slice(11, 16)}
                  </text>
                )}
              </g>
            );
          })}

          {indicators &&
            (
              [
                ['upper', '#D6A84B'],
                ['middle', '#61A7F6'],
                ['lower', '#D6A84B'],
              ] as const
            ).map(([field, color]) => {
              const pts = indSlice.flatMap((v, i) =>
                v[field] === null ? [] : [[i, v[field] as number]]
              );
              if (pts.length === 0) return null;
              const d = pts
                .map(([i, v], j) => `${j ? 'L' : 'M'}${x(i)} ${y(v)}`)
                .join(' ');
              return (
                <path
                  key={field}
                  d={d}
                  stroke={color}
                  fill="none"
                  strokeWidth="1.8"
                />
              );
            })}

          <path
            d={`M0 ${y(last.close)}H${plot}`}
            stroke="#D6A84B"
            strokeDasharray="4 5"
          />

          {hover !== null && (
            <path
              d={`M${x(idx)} 0V${ph}M0 ${y(hovered.close)}H${plot}`}
              stroke="#C5D1E0"
              strokeDasharray="3 4"
            />
          )}
        </svg>

        {indicators && (
          <svg
            viewBox="0 0 1000 145"
            role="img"
            aria-label="RSI 14 indicator"
            style={{ width: '100%', display: 'block' }}
          >
            {[30, 50, 70].map((level) => {
              const yy = 125 - level;
              return (
                <g key={level}>
                  <path
                    d={`M0 ${yy}H${plot}`}
                    stroke="#526451"
                    strokeDasharray="4 5"
                  />
                  <text x={plot + 8} y={yy + 4} fill="#9CACBF" fontSize="12">
                    {level}
                  </text>
                </g>
              );
            })}
            <text x="10" y="16" fill="#D6A84B" fontSize="12">
              RSI 14
            </text>
            {(() => {
              const pts = indSlice.flatMap((v, i) =>
                v.rsi === null ? [] : [[i, v.rsi]]
              );
              if (pts.length === 0) return null;
              const d = pts
                .map(([i, v], j) => `${j ? 'L' : 'M'}${x(i)} ${125 - v}`)
                .join(' ');
              return <path d={d} fill="none" stroke="#BA9CF5" strokeWidth="2" />;
            })()}
          </svg>
        )}
      </div>

      <small id="chartWindow">
        {c.length} candles · {offset ? 'Historical view' : 'Live edge'} · UTC
        {indicators
          ? ` · RSI 14: ${latestRsi !== null && latestRsi !== undefined ? latestRsi.toFixed(1) : '—'}`
          : ''}
      </small>
    </div>
  );
}
