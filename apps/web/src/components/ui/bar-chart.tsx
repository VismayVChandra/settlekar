import { formatMinor } from '@settlekar/money';
import { Table2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

export interface Bar {
  key: string;
  /** Short axis label, e.g. "Jan" or "3". */
  label: string;
  /** Full label for the tooltip and table, e.g. "January 2027". */
  title: string;
  value: bigint;
  /** Extra tooltip / table line, e.g. "Income ₹3,000". */
  detail?: string;
}

/**
 * Single-series bar chart (magnitude over time). Follows the dataviz rules:
 * - one validated colour (--chart-1), so no legend; identity never depends on colour
 * - thin bars, 4px rounded data-end anchored to the baseline, 2px gap between bars
 * - recessive grid, direct label on the largest bar only
 * - hover/focus tooltip on every bar with a hit area the full height of its column
 * - a table view of the same numbers
 * - an optional reference line (e.g. daily budget), drawn recessively and labelled
 */
export function BarChart({
  bars,
  ariaLabel,
  reference,
  height = 168,
}: {
  bars: Bar[];
  ariaLabel: string;
  reference?: { value: bigint; label: string } | undefined;
  height?: number;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  // Draw at the real pixel width so text stays 11px on every screen (a fixed viewBox would
  // scale the labels down to unreadable on phones).
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);

  const { max, ticks } = useMemo(() => {
    const top = bars.reduce((a, b) => (b.value > a ? b.value : a), reference?.value ?? 0n);
    const nice = niceCeil(top > 0n ? top : 100n);
    return { max: nice, ticks: [nice / 2n, nice] };
  }, [bars, reference]);

  const padL = 44;
  const padB = 22;
  const padT = 14;
  const plotW = W - padL;
  const plotH = height - padB - padT;
  const band = plotW / Math.max(bars.length, 1);
  const barW = Math.max(4, Math.min(28, band * 0.62) - 2); // thin, with >= 2px gap
  const y = (v: bigint) => padT + plotH - (Number(v) / Number(max)) * plotH;
  const peak = bars.reduce((best, b, i) => (b.value > (bars[best]?.value ?? -1n) ? i : best), 0);
  // Put the reference label on whichever end has no bar rising through it (~130px of text).
  const refSide = (() => {
    if (!reference) return 'end' as const;
    const clear = (from: number, to: number) =>
      bars.every((b, i) => { const cx = padL + band * i + band / 2; return cx < from || cx > to || b.value < reference.value; });
    if (clear(W - 140, W)) return 'end' as const;
    if (clear(padL, padL + 140)) return 'start' as const;
    return 'end' as const; // both blocked: the halo keeps it legible
  })();
  const labelEvery = Math.max(1, Math.ceil(bars.length / Math.max(2, Math.floor(plotW / 44)))); // ~44px per label, no collisions

  return (
    <div className="relative">
      <div className="mb-2 flex justify-end">
        <button type="button" onClick={() => setTable(!table)} aria-pressed={table}
          className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-ink-muted hover:bg-surface-2 hover:text-ink">
          <Table2 className="size-3.5" aria-hidden /> {table ? 'Show chart' : 'Show as table'}
        </button>
      </div>

      {table ? (
        <table className="w-full text-sm">
          <caption className="sr-only">{ariaLabel}</caption>
          <thead>
            <tr className="text-left text-xs text-ink-muted">
              <th scope="col" className="py-1.5 font-semibold">Period</th>
              <th scope="col" className="py-1.5 text-right font-semibold">Amount</th>
              {bars.some((b) => b.detail) && <th scope="col" className="py-1.5 text-right font-semibold">Also</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {bars.map((b) => (
              <tr key={b.key}>
                <th scope="row" className="py-1.5 text-left font-medium">{b.title}</th>
                <td className="py-1.5 text-right font-semibold tabular">{formatMinor(b.value)}</td>
                {bars.some((x) => x.detail) && <td className="py-1.5 text-right text-ink-muted tabular">{b.detail ?? ''}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative" ref={box}>
          <svg viewBox={`0 0 ${W} ${height}`} width={W} height={height} className="block max-w-full overflow-visible" role="img" aria-labelledby={`${id}-t`}>
            <title id={`${id}-t`}>{ariaLabel}</title>
            {/* recessive grid + y labels */}
            {ticks.map((t) => (
              <g key={t.toString()} pointerEvents="none">
                <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" strokeWidth={1} />
                <text x={padL - 8} y={y(t)} textAnchor="end" dominantBaseline="central" className="fill-[var(--ink-faint)] text-[11px] tabular">
                  {compact(t)}
                </text>
              </g>
            ))}
            <line x1={padL} x2={W} y1={padT + plotH} y2={padT + plotH} stroke="var(--border)" strokeWidth={1} />

            {bars.map((b, i) => {
              const cx = padL + band * i + band / 2;
              const top = y(b.value);
              const h = padT + plotH - top;
              return (
                <g key={b.key}>
                  {b.value > 0n && <path d={roundedTop(cx - barW / 2, top, barW, h, 4)} fill="var(--chart-1)" opacity={active === null || active === i ? 1 : 0.45} />}
                  {i === peak && b.value > 0n && (
                    <text x={cx} y={top - 6} textAnchor="middle" className="fill-[var(--ink)] text-[11px] font-semibold tabular">{compact(b.value)}</text>
                  )}
                  {i % labelEvery === 0 && (
                    <text x={cx} y={height - 6} textAnchor="middle" className="fill-[var(--ink-muted)] text-[11px]">{b.label}</text>
                  )}
                  {/* hit target: the whole column, bigger than the mark */}
                  <rect x={padL + band * i} y={padT} width={band} height={plotH} fill="transparent" tabIndex={0}
                    aria-label={`${b.title}: ${formatMinor(b.value)}${b.detail ? `, ${b.detail}` : ''}`}
                    onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}
                    onFocus={() => setActive(i)} onBlur={() => setActive(null)} className="cursor-default outline-none" />
                </g>
              );
            })}

            {reference && reference.value > 0n && (
              <g aria-hidden pointerEvents="none">
                <line x1={padL} x2={W} y1={y(reference.value)} y2={y(reference.value)} stroke="var(--ink-faint)" strokeWidth={1} strokeDasharray="4 4" />
                {/* the clear end, plus a surface-coloured halo in case neither end is clear */}
                <text x={refSide === 'start' ? padL + 4 : W - 2} y={y(reference.value) - 5} textAnchor={refSide} paintOrder="stroke" stroke="var(--surface)" strokeWidth={4} strokeLinejoin="round" className="fill-[var(--ink-muted)] text-[11px]">{reference.label}</text>
              </g>
            )}
          </svg>

          {active !== null && bars[active] && (
            <div role="status" className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs shadow-pop"
              style={{ left: `${((padL + band * active + band / 2) / W) * 100}%` }}>
              <p className="font-semibold">{bars[active].title}</p>
              <p className="tabular">{formatMinor(bars[active].value)}</p>
              {bars[active].detail && <p className="text-ink-muted tabular">{bars[active].detail}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Rectangle with only the top corners rounded, so the bar stays anchored to the baseline. */
function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

/** Round up to 1, 2 or 5 × 10^n rupees, in paise, for a tidy axis. */
function niceCeil(v: bigint): bigint {
  let step = 100n; // ₹1
  while (step * 10n < v) step *= 10n;
  for (const m of [1n, 2n, 5n, 10n]) if (step * m >= v) return step * m;
  return step * 10n;
}

/** ₹1.2k, ₹15k, ₹1.5L: short axis labels in the Indian system. */
function compact(minor: bigint): string {
  const rupees = Number(minor) / 100;
  if (rupees >= 100_000) return `₹${trim(rupees / 100_000)}L`;
  if (rupees >= 1_000) return `₹${trim(rupees / 1_000)}k`;
  return `₹${Math.round(rupees)}`;
}
const trim = (n: number) => (n >= 10 ? Math.round(n).toString() : n.toFixed(1).replace(/\.0$/, ''));

