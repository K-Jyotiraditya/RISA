import { useMemo, useRef, useState } from 'react';
import type { FunnelStage, Driver } from '../engine/metrics';
import { inrC, pct } from '../engine/format';
import { fmtDate } from '../engine/time';
import { Prov } from './primitives';

// Hand-built SVG/HTML charts: thin marks, hairline grids, one accent hue for
// magnitude, status colours only where the colour means good/bad.

const ORDINAL = ['var(--ord-1)', 'var(--ord-2)', 'var(--ord-3)', 'var(--ord-4)', 'var(--ord-5)']; // funnel stages, theme ramp

export function FunnelChart({ stages, compare }: { stages: FunnelStage[]; compare?: FunnelStage[] }) {
  const max = Math.max(1, ...stages.map((s) => s.count));
  return (
    <div className="funnel" role="table" aria-label="Sponsorship funnel">
      <div className="f-row head" role="row">
        <div>Stage</div>
        <div>Count</div>
        <div className="right">Value</div>
        <div className="right">Conv.</div>
        <div className="right">Avg days</div>
      </div>
      {stages.map((s, i) => {
        const c = compare?.[i];
        const w = (s.count / max) * 100;
        return (
          <div className="f-row" role="row" key={s.key} title={s.note}>
            <div className="f-label">
              {s.label}
              <small>{s.unit}</small>
            </div>
            <div className="f-track">
              <div className="f-bar" style={{ width: `max(2px, calc((100% - 58px) * ${(w / 100).toFixed(4)}))`, background: ORDINAL[i] }}>
                <span className="f-bar-label">
                  {s.count}
                  {c && c.count !== s.count && (
                    <span className={c.count < s.count ? 'good' : 'bad'} style={{ fontWeight: 500, marginLeft: 6 }}>
                      {s.count - c.count > 0 ? '+' : ''}
                      {s.count - c.count}
                    </span>
                  )}
                </span>
              </div>
            </div>
            <div className="f-cell">{s.value === null ? <span className="muted">—</span> : inrC(s.value)}</div>
            <div className="f-cell">{s.conv === null ? <span className="muted">—</span> : pct(s.conv)}</div>
            <div className="f-cell">{s.avgDays === null ? <span className="muted">—</span> : `${s.avgDays.toFixed(1)}d`}</div>
          </div>
        );
      })}
    </div>
  );
}

interface TimelinePoint {
  date: string;
  collected: number;
  contracted: number;
  target: number;
}

export function CashTimeline({ points, stretchTarget, height = 230 }: { points: TimelinePoint[]; stretchTarget?: number; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = height;
  const pad = { l: 44, r: 12, t: 10, b: 24 };
  const maxV = Math.max(1, ...points.map((p) => Math.max(p.collected, p.contracted, p.target)));
  // round tick step (in lakh multiples 1/2/2.5/5/10/20) so labels read as clean numbers
  const step = [100_000, 200_000, 250_000, 500_000, 1_000_000, 2_000_000, 5_000_000].find((st) => st * 4 >= maxV) ?? 10_000_000;
  const niceMax = step * 4;
  const x = (i: number) => pad.l + (i / Math.max(1, points.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / niceMax) * (H - pad.t - pad.b);
  const line = (k: keyof TimelinePoint) => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k] as number).toFixed(1)}`).join('');
  const area = `${line('collected')}L${x(points.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * niceMax);
  const months = points.map((p, i) => ({ p, i })).filter(({ p }) => p.date.endsWith('-01') || p.date.endsWith('-15'));
  const onMove = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  const last = points[points.length - 1];
  const hp = hover !== null ? points[hover] : null;
  if (!points.length) return <div className="muted small">No data before this date.</div>;
  return (
    <div className="chart">
      <div className="legend">
        <span>
          <i className="key-line" style={{ background: 'var(--chart-primary)' }} /> Cash collected <Prov kind="simulated" />
        </span>
        <span>
          <i className="key-line" style={{ background: 'var(--chart-secondary)' }} /> Contracted cash <Prov kind="dataset" />
        </span>
        <span>
          <i className="key-line" style={{ background: 'repeating-linear-gradient(90deg,var(--chart-target) 0 4px,transparent 4px 7px)' }} /> Base target path <Prov kind="assumption" />
        </span>
      </div>
      <div ref={ref} onMouseMove={onMove} onMouseLeave={() => setHover(null)} style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Cumulative cash collected compared with contracted cash and the base target path">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} style={{ stroke: 'var(--chart-grid)' }} strokeWidth={1} />
              <text x={pad.l - 6} y={y(t) + 3.5} textAnchor="end" fontSize="10" style={{ fill: 'var(--chart-axis)', fontVariantNumeric: 'tabular-nums' }}>
                {t === 0 ? '0' : inrC(t, t % 100_000 ? 1 : 0)}
              </text>
            </g>
          ))}
          {months.map(({ p, i }) => (
            <text key={p.date} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" style={{ fill: 'var(--chart-axis)' }}>
              {fmtDate(p.date)}
            </text>
          ))}
          <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} style={{ stroke: 'var(--chart-base)' }} />
          <path d={line('target')} fill="none" style={{ stroke: 'var(--chart-target)' }} strokeWidth={1.25} strokeDasharray="4 3" />
          <path d={line('contracted')} fill="none" style={{ stroke: 'var(--chart-secondary)' }} strokeWidth={2} strokeLinejoin="round" />
          <path d={area} style={{ fill: 'var(--chart-primary)' }} opacity={0.1} />
          <path d={line('collected')} fill="none" style={{ stroke: 'var(--chart-primary)' }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(points.length - 1)} cy={y(last.collected)} r={4.5} style={{ fill: 'var(--chart-primary)', stroke: 'var(--surface)' }} strokeWidth={2} />
          <text x={x(points.length - 1) - 8} y={y(last.collected) - 9} textAnchor="end" fontSize="11" fontWeight={600} style={{ fill: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>
            {inrC(last.collected)}
          </text>
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={y(0)} style={{ stroke: 'var(--chart-secondary)' }} strokeWidth={1} />
              <circle cx={x(hover)} cy={y(points[hover].collected)} r={4} style={{ fill: 'var(--chart-primary)', stroke: 'var(--surface)' }} strokeWidth={2} />
              <circle cx={x(hover)} cy={y(points[hover].contracted)} r={4} style={{ fill: 'var(--chart-secondary)', stroke: 'var(--surface)' }} strokeWidth={2} />
            </g>
          )}
        </svg>
        {hp && hover !== null && (
          <div className="tooltip" style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(Math.max(hp.contracted, hp.collected)) / H) * 100}%` }}>
            <div>{fmtDate(hp.date, true)}</div>
            <div className="mono">Collected {inrC(hp.collected)}</div>
            <div className="mono">Contracted {inrC(hp.contracted)}</div>
            <div className="mono">Target path {inrC(hp.target)}</div>
          </div>
        )}
      </div>
    </div>
  );
}

export function Waterfall({ plan, actual, drivers }: { plan: number; actual: number; drivers: Driver[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const rows = useMemo(() => {
    let run = plan;
    const out: { label: string; from: number; to: number; kind: 'total' | 'pos' | 'neg'; d?: Driver }[] = [{ label: 'Plan to date', from: 0, to: plan, kind: 'total' }];
    for (const d of drivers) {
      out.push({ label: d.label, from: run, to: run + d.effect, kind: d.effect >= 0 ? 'pos' : 'neg', d });
      run += d.effect;
    }
    out.push({ label: 'Actual cash before festival', from: 0, to: actual, kind: 'total' });
    return out;
  }, [plan, actual, drivers]);
  const max = Math.max(...rows.map((r) => Math.max(r.from, r.to)), 1);
  const W = 100;
  return (
    <div className="chart">
      <div className="legend">
        <span>
          <span className="swatch" style={{ background: 'var(--wf-total)' }} /> Plan and actual totals
        </span>
        <span>
          <span className="swatch" style={{ background: 'var(--wf-neg)' }} /> Reduced cash
        </span>
        <span>
          <span className="swatch" style={{ background: 'var(--wf-pos)' }} /> Added cash
        </span>
      </div>
      {rows.map((r, i) => {
        const a = (Math.min(r.from, r.to) / max) * W;
        const w = Math.max(0.4, (Math.abs(r.to - r.from) / max) * W);
        const color = r.kind === 'total' ? 'var(--wf-total)' : r.kind === 'neg' ? 'var(--wf-neg)' : 'var(--wf-pos)';
        return (
          <div
            key={r.label}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            style={{ display: 'grid', gridTemplateColumns: '170px minmax(0,1fr) 84px', gap: 12, alignItems: 'center', padding: '5px 0', borderBottom: '1px solid var(--line)' }}
          >
            <div className="small" style={{ fontWeight: r.kind === 'total' ? 600 : 450 }}>
              {r.label}
            </div>
            <div style={{ position: 'relative', height: 16 }}>
              <div style={{ position: 'absolute', left: `${a}%`, width: `${w}%`, top: 2, bottom: 2, background: color, borderRadius: 3, opacity: hover === null || hover === i ? 1 : 0.55 }} />
            </div>
            <div className="mono small right" style={{ color: r.kind === 'neg' ? 'var(--bad)' : r.kind === 'pos' ? 'var(--good)' : 'var(--ink)' }}>
              {r.kind === 'total' ? inrC(r.to) : `${r.to - r.from >= 0 ? '+' : '−'}${inrC(Math.abs(r.to - r.from))}`}
            </div>
            {hover === i && r.d && (
              <div className="small muted" style={{ gridColumn: '1 / -1', marginTop: -2 }}>
                Plan {fmtDriverValue(r.d)} → actual {fmtDriverValue(r.d, true)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function fmtDriverValue(d: Driver, actual = false) {
  const v = actual ? d.actual : d.plan;
  if (d.kind === 'volume') return Math.round(v).toString();
  if (d.kind === 'value') return inrC(v);
  return pct(v, 1);
}

export interface Segment {
  label: string;
  value: number;
  color: string;
  dark?: boolean;
}

export function SegmentedBar({ segments, total }: { segments: Segment[]; total?: number }) {
  const sum = total ?? segments.reduce((a, s) => a + s.value, 0);
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div className="chart">
      <div className="seg" role="img" aria-label={segments.map((s) => `${s.label} ${inrC(s.value)}`).join(', ')}>
        {segments
          .filter((s) => s.value > 0)
          .map((s, i) => {
            const w = (s.value / Math.max(1, sum)) * 100;
            return (
              <div
                key={s.label}
                style={{ width: `${w}%`, background: s.color, color: s.dark ? '#0f172a' : '#fff', opacity: hover === null || hover === i ? 1 : 0.6 }}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                title={`${s.label}: ${inrC(s.value)} (${pct(s.value / Math.max(1, sum))})`}
              >
                {w > 9 ? pct(s.value / Math.max(1, sum)) : ''}
              </div>
            );
          })}
      </div>
      <div className="legend" style={{ marginTop: 10, marginBottom: 0 }}>
        {segments.map((s) => (
          <span key={s.label}>
            <span className="swatch" style={{ background: s.color }} />
            {s.label} <span className="mono">{inrC(s.value)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function BarList({ rows, format = (n: number) => n.toFixed(1), max }: { rows: { label: string; value: number; color?: string; note?: string }[]; format?: (n: number) => string; max?: number }) {
  const m = max ?? Math.max(1e-9, ...rows.map((r) => r.value));
  return (
    <div>
      {rows.map((r) => (
        <div key={r.label} style={{ display: 'grid', gridTemplateColumns: '190px minmax(0,1fr) 64px', gap: 12, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
          <div className="small" style={{ fontWeight: 500 }}>
            {r.label}
            {r.note && <div className="tiny muted">{r.note}</div>}
          </div>
          <div style={{ height: 14, position: 'relative' }}>
            <div style={{ position: 'absolute', left: 0, top: 1, bottom: 1, width: `${Math.max(0.6, (r.value / m) * 100)}%`, background: r.color ?? 'var(--accent)', borderRadius: '0 4px 4px 0' }} />
          </div>
          <div className="mono small right">{format(r.value)}</div>
        </div>
      ))}
    </div>
  );
}
