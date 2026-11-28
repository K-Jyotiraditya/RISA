import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { store, useAppState } from '../store/store';
import { buildSnapshot } from '../engine/snapshot';
import { campaignMetrics, collections, funnel, kpis, spendToDate } from '../engine/metrics';
import { runModel, scenarioFrom, type ModelResult, type Scenario } from '../engine/model';
import { sum } from '../engine/format';
import { addDays, endOfDayMs, fmtDate, ms } from '../engine/time';
import type { StrategyId } from '../engine/types';

// Three-slide strategy deck in case-competition format: one answer-first title per
// slide, module headers, infographics for every figure, footnotes and a progress bar.
// Every number is computed from the strategy model, the thresholds in force and the
// 2025 dataset, so the deck changes when the plan changes.

const L = (n: number, d = 1) => (n / 1e5).toFixed(d).replace(/\.0$/, '');
const lakh = (n: number, d = 1) => `₹${L(n, d)} lakh`;
const K = (n: number) => `₹${Math.round(n / 1000)}K`;
const pct = (n: number) => `${Math.round(n * 100)}%`;

const C = {
  ink: '#1f2a2e',
  ink2: '#3b4a50',
  muted: '#6f7c80',
  slate: '#34454c',
  slate2: '#5d6f76',
  slate3: '#a8b5b9',
  slate4: '#dde3e4',
  sienna: '#bb7125',
  siennaDark: '#8a5419',
  buff: '#ebd3a2',
  buffTint: '#f1e6cf',
  olive: '#6b7140',
  russet: '#793327',
  grid: '#e7e1d4',
};

type Decision = 'fund' | 'test' | 'cut';
const DEC_FILL: Record<Decision, string> = { fund: C.slate, test: C.sienna, cut: C.slate3 };
const SECTIONS = ['How high can we aim?', 'Where will we place our bets?', 'How will we know it is working?'];
const SHORT: Record<StrategyId, string> = { S1: 'Warm network', S2: 'Inbound packages', S3: 'Collection desk', S4: 'Anchor sponsors', S5: 'Cold outbound' };

// ---- frame ------------------------------------------------------------------------------
function Slide({ n, name, title, notes, source, children }: { n: number; name: string; title: string; notes: string[]; source: string; children: ReactNode }) {
  return (
    <div className="slide cc">
      <div className="cc-top">
        <span>CampusFest Bengaluru · Sponsorship growth strategy</span>
        <b>{name}</b>
      </div>
      <h1 className="cc-title">{title}</h1>
      <div className="cc-accent" />
      <div className="cc-body">{children}</div>
      <div className="cc-notes">
        {notes.map((t, i) => (
          <span key={i}>
            {i + 1}. {t}{' '}
          </span>
        ))}
        <span>Source: {source}</span>
      </div>
      <div className="cc-progress" aria-label={`Page ${n} of ${SECTIONS.length}`}>
        {SECTIONS.map((s, i) => (
          <div key={s} className={i + 1 < n ? 'done' : i + 1 === n ? 'on' : ''}>
            <span className="num">{i + 1}</span>
            <span>{s}</span>
            {i + 1 === n && (
              <span className="pg">
                {n} / {SECTIONS.length}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Mod({ title, unit, children, style }: { title: string; unit?: string; children: ReactNode; style?: React.CSSProperties }) {
  return (
    <section className="cc-mod" style={style}>
      <header>
        <span>{title}</span>
        {unit && <em>{unit}</em>}
      </header>
      {children}
    </section>
  );
}

function Scaled({ children, print }: { children: ReactNode; print?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (print || !ref.current) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.min(1, e.contentRect.width / 1282)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [print]);
  return (
    <div ref={ref} className="slide-scaler" style={{ height: print ? undefined : 722 * scale }}>
      <div style={{ transform: print ? undefined : `scale(${scale})`, transformOrigin: 'top center' }}>{children}</div>
    </div>
  );
}

/** Harvey ball, q = quarters filled (0–4). */
function Harvey({ q, size = 12 }: { q: number; size?: number }) {
  const c = size / 2;
  const r = c - 1;
  const a = (q / 4) * 2 * Math.PI;
  const x = c + r * Math.sin(a);
  const y = c - r * Math.cos(a);
  return (
    <svg width={size} height={size} style={{ verticalAlign: '-2px', flex: 'none' }} aria-label={`${q} of 4`}>
      <circle cx={c} cy={c} r={r} fill="#fff" stroke={C.slate} strokeWidth={1} />
      {q >= 4 ? <circle cx={c} cy={c} r={r} fill={C.slate} /> : q > 0 && <path d={`M${c},${c} L${c},${c - r} A${r},${r} 0 ${q > 2 ? 1 : 0} 1 ${x},${y} Z`} fill={C.slate} />}
    </svg>
  );
}

function Glyph({ kind, size = 8 }: { kind: 'scale' | 'change' | 'stop'; size?: number }) {
  const s = size;
  const col = kind === 'scale' ? C.olive : kind === 'change' ? C.sienna : C.russet;
  return (
    <svg width={s} height={s} style={{ marginRight: 5, verticalAlign: '-0.5px' }}>
      {kind === 'scale' ? <path d={`M${s / 2},0 L${s},${s} L0,${s} Z`} fill={col} /> : kind === 'change' ? <path d={`M${s / 2},0 L${s},${s / 2} L${s / 2},${s} L0,${s / 2} Z`} fill={col} /> : <rect width={s} height={s} fill={col} />}
    </svg>
  );
}

// ---- slide 1 graphics -------------------------------------------------------------------
interface FStage {
  label: string;
  value: string;
  h: number; // bar height in count-equivalents
  y25: string;
  str: string;
  extra?: string;
  cash?: boolean;
}
interface FLink {
  rate: number;
  rate25: number;
  days: number | null;
}

function Funnel({ stages, links, width = 612, height = 176 }: { stages: FStage[]; links: FLink[]; width?: number; height?: number }) {
  const col = width / stages.length;
  const bw = 50;
  const top = 26;
  const maxH = 93;
  const mid = top + maxH / 2;
  const maxV = Math.max(...stages.map((s) => s.h));
  const geo = stages.map((s, i) => {
    const h = Math.max(4, (s.h / maxV) * maxH);
    const x = i * col + (col - bw) / 2;
    return { x, y: mid - h / 2, h };
  });
  const yl = top + maxH + 15;
  return (
    <svg width={width} height={height} role="img" aria-label="Sponsorship funnel from prospects to cash before opening">
      {links.map((l, i) => {
        const a = geo[i];
        const b = geo[i + 1];
        const cx = (a.x + bw + b.x) / 2;
        return (
          <g key={i}>
            <polygon points={`${a.x + bw},${a.y} ${b.x},${b.y} ${b.x},${b.y + b.h} ${a.x + bw},${a.y + a.h}`} fill={C.buffTint} />
            <text x={cx} y={mid - 3} textAnchor="middle" fontSize="12.5" fontWeight={700} fill={C.ink}>
              {pct(l.rate)}
            </text>
            <text x={cx} y={mid + 9} textAnchor="middle" fontSize="8.4" fill={C.ink2}>
              {pct(l.rate25)} in 2025
            </text>
            {l.days != null && (
              <text x={cx} y={mid + 20} textAnchor="middle" fontSize="8.4" fill={C.muted}>
                {Math.round(l.days)} days
              </text>
            )}
          </g>
        );
      })}
      {stages.map((s, i) => {
        const g = geo[i];
        const cx = g.x + bw / 2;
        return (
          <g key={s.label}>
            <text x={cx} y={17} textAnchor="middle" fontSize="15" fontWeight={500} fontFamily="Montserrat, Arial, sans-serif" fill={s.cash ? C.siennaDark : C.ink}>
              {s.value}
            </text>
            <rect x={g.x} y={g.y} width={bw} height={g.h} fill={s.cash ? C.sienna : C.slate} />
            <text x={cx} y={yl} textAnchor="middle" fontSize="9.6" fontWeight={700} fill={C.ink}>
              {s.label}
            </text>
            <text x={cx} y={yl + 12} textAnchor="middle" fontSize="8.4" fill={C.ink2}>
              2025: {s.y25}
            </text>
            <text x={cx} y={yl + 23} textAnchor="middle" fontSize="8.4" fill={C.ink2}>
              Stretch: {s.str}
            </text>
            {s.extra && (
              <text x={cx} y={yl + 34} textAnchor="middle" fontSize="8.4" fill={C.siennaDark}>
                {s.extra}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

interface Step {
  label: string;
  value: number;
  kind: 'total' | 'base' | 'stretch';
}

function wrapWords(t: string, max = 10): string[] {
  const lines: string[] = [''];
  for (const w of t.split(' ')) {
    const cur = lines[lines.length - 1];
    if (cur && (cur + ' ' + w).length > max) lines.push(w);
    else lines[lines.length - 1] = (cur + ' ' + w).trim();
  }
  return lines;
}

function Bridge({ steps, width = 566, height = 192 }: { steps: Step[]; width?: number; height?: number }) {
  const pad = { l: 4, r: 4, t: 16, b: 50 };
  const max = Math.max(...steps.filter((s) => s.kind === 'total').map((s) => s.value)) * 1.06;
  const slot = (width - pad.l - pad.r) / steps.length;
  const bw = Math.min(24, slot * 0.6);
  const y = (v: number) => pad.t + (1 - v / max) * (height - pad.t - pad.b);
  let run = 0;
  const bars = steps.map((s, i) => {
    const x = pad.l + i * slot + (slot - bw) / 2;
    const lo = s.kind === 'total' ? 0 : run;
    const hi = s.kind === 'total' ? s.value : run + s.value;
    run = hi;
    return { ...s, x, top: y(hi), bottom: y(lo), cx: x + bw / 2, level: hi };
  });
  const groups = [
    { label: 'Base case: fix the funnel', kind: 'base' as const, color: C.siennaDark },
    { label: 'Stretch: scale what works', kind: 'stretch' as const, color: '#8c6d2e' },
  ];
  const y0 = y(0);
  return (
    <svg width={width} height={height} role="img" aria-label="Bridge from 2025 pre-festival cash to the base and stretch targets">
      <line x1={pad.l} x2={width - pad.r} y1={y0} y2={y0} stroke={C.slate3} />
      {bars.map((b, i) => (
        <g key={i}>
          {i < bars.length - 1 && <line x1={b.x + bw} x2={bars[i + 1].x} y1={y(b.level)} y2={y(b.level)} stroke={C.slate3} strokeDasharray="2 2" />}
          <rect x={b.x} y={b.top} width={bw} height={Math.max(1, b.bottom - b.top)} fill={b.kind === 'total' ? C.slate : b.kind === 'base' ? C.sienna : C.buff} />
          <text x={b.cx} y={b.top - 4} textAnchor="middle" fontSize={b.kind === 'total' ? 10.5 : 9.5} fontWeight={b.kind === 'total' ? 700 : 400} fill={C.ink}>
            {b.kind === 'total' ? L(b.value) : `+${L(b.value)}`}
          </text>
          {wrapWords(b.label, 8).map((ln, k) => (
            <text key={k} x={b.cx} y={y0 + 11 + k * 10} textAnchor="middle" fontSize="7.8" fontWeight={b.kind === 'total' ? 700 : 400} fill={b.kind === 'total' ? C.ink : C.ink2}>
              {ln}
            </text>
          ))}
        </g>
      ))}
      {groups.map((g) => {
        const idx = bars.map((b, i) => (b.kind === g.kind ? i : -1)).filter((i) => i >= 0);
        if (!idx.length) return null;
        const x0 = bars[idx[0]].x - 3;
        const x1 = bars[idx[idx.length - 1]].x + bw + 3;
        const yb = y0 + 31;
        return (
          <g key={g.label}>
            <path d={`M${x0},${yb - 4} V${yb} H${x1} V${yb - 4}`} fill="none" stroke={C.slate3} />
            <text x={(x0 + x1) / 2} y={yb + 12} textAnchor="middle" fontSize="9" fontWeight={700} fill={g.color}>
              {g.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function PayTimeline({ nodes, width = 566 }: { nodes: { t: string; lines: string[]; hot?: boolean }[]; width?: number }) {
  const x0 = 44;
  const x1 = width - 44;
  const step = (x1 - x0) / (nodes.length - 1);
  const ly = 22;
  return (
    <svg width={width} height={58} role="img" aria-label="How a signed deal becomes cash before opening">
      <line x1={x0 - 30} x2={x1} y1={ly} y2={ly} stroke={C.slate3} strokeWidth={2} />
      {nodes.map((n, i) => {
        const x = x0 + i * step;
        const anchor = 'middle';
        return (
          <g key={n.t}>
            <circle cx={x} cy={ly} r={5} fill={n.hot ? C.sienna : C.slate} stroke="#fff" strokeWidth={1.5} />
            <text x={x} y={11} textAnchor={anchor} fontSize="9" fontWeight={700} fill={n.hot ? C.siennaDark : C.ink}>
              {n.t}
            </text>
            {n.lines.map((ln, k) => (
              <text key={k} x={x} y={39 + k * 10} textAnchor={anchor} fontSize="8.3" fill={C.ink2}>
                {ln}
              </text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

// ---- slide 2 graphics -------------------------------------------------------------------
function RaceBars({ rows, width = 372 }: { rows: { id: StrategyId; race: number; formula: string; decision: Decision }[]; width?: number }) {
  const labelW = 112;
  const barMax = 98;
  const max = Math.max(...rows.map((r) => r.race));
  const rowH = 21;
  return (
    <svg width={width} height={rows.length * rowH + 2} role="img" aria-label="Risk-adjusted cash per rupee of resources by initiative">
      {rows.map((r, i) => {
        const y = i * rowH + 3;
        const w = Math.max(2, (r.race / max) * barMax);
        return (
          <g key={r.id}>
            <text x={0} y={y + 10} fontSize="8.8" fontWeight={700} fill={C.ink}>
              {i + 1}. {SHORT[r.id]}
            </text>
            <rect x={labelW} y={y + 1} width={w} height={12} fill={DEC_FILL[r.decision]} />
            <text x={labelW + w + 5} y={y + 11} fontSize="10" fontWeight={700} fill={C.ink}>
              {r.race.toFixed(1)}
            </text>
            <text x={labelW + barMax + 34} y={y + 10.5} fontSize="8.4" fill={C.muted}>
              {r.formula}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

interface Road {
  id: StrategyId;
  from: number;
  to: number;
  peak?: [number, number];
  decision: Decision;
  gates: { w: number; t: string }[];
}

function Roadmap({ rows, width = 456 }: { rows: Road[]; width?: number }) {
  const labelW = 96;
  const pr = 10;
  const rowH = 26;
  const top = 6;
  const x = (w: number) => labelW + ((w + 12) / 12) * (width - labelW - pr);
  const h = top + rows.length * rowH + 22;
  const ticks = [-12, -10, -8, -6, -4, -2, 0];
  return (
    <svg width={width} height={h} role="img" aria-label="Execution roadmap in weeks before opening">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={top} y2={h - 16} stroke={t === 0 ? C.ink : C.grid} strokeWidth={t === 0 ? 1.5 : 1} />
          <text x={x(t)} y={h - 5} textAnchor={t === 0 ? 'end' : 'middle'} fontSize="8.6" fill={t === 0 ? C.ink : C.muted} fontWeight={t === 0 ? 700 : 400}>
            {t === 0 ? 'Opening' : `${-t} wk`}
          </text>
        </g>
      ))}
      {rows.map((r, i) => {
        const cy = top + i * rowH + rowH / 2 + 5;
        return (
          <g key={r.id}>
            <text x={0} y={cy + 3.5} fontSize="8.8" fontWeight={700} fill={C.ink}>
              {SHORT[r.id]}
            </text>
            <rect x={x(r.from)} y={cy - 5} width={x(r.to) - x(r.from)} height={10} fill={r.peak ? C.slate2 : DEC_FILL[r.decision]} />
            {r.peak && <rect x={x(r.peak[0])} y={cy - 5} width={x(r.peak[1]) - x(r.peak[0])} height={10} fill={DEC_FILL[r.decision]} />}
            {r.gates.map((g) => (
              <g key={g.t}>
                <path d={`M${x(g.w)},${cy - 6} L${x(g.w) + 6},${cy} L${x(g.w)},${cy + 6} L${x(g.w) - 6},${cy} Z`} fill="#fff" stroke={C.ink} strokeWidth={1.3} />
                <text x={x(g.w) + 2} y={cy - 8} fontSize="8.3" fill={C.ink}>
                  {g.t}
                </text>
              </g>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function Donut({ parts, size = 104, center }: { parts: { value: number; color: string }[]; size?: number; center: [string, string] }) {
  const c = size / 2;
  const r = c - 9;
  const total = sum(parts.map((p) => p.value));
  let a0 = -Math.PI / 2;
  return (
    <svg width={size} height={size} role="img" aria-label="Budget split by decision">
      {parts.map((p, i) => {
        const a1 = a0 + (p.value / total) * 2 * Math.PI;
        const large = a1 - a0 > Math.PI ? 1 : 0;
        const d = `M${c + r * Math.cos(a0)},${c + r * Math.sin(a0)} A${r},${r} 0 ${large} 1 ${c + r * Math.cos(a1)},${c + r * Math.sin(a1)}`;
        a0 = a1;
        return <path key={i} d={d} fill="none" stroke={p.color} strokeWidth={16} />;
      })}
      {parts.map((_, i) => {
        // white separators between segments
        const a = -Math.PI / 2 + (sum(parts.slice(0, i).map((p) => p.value)) / total) * 2 * Math.PI;
        return <line key={`s${i}`} x1={c + (r - 9) * Math.cos(a)} y1={c + (r - 9) * Math.sin(a)} x2={c + (r + 9) * Math.cos(a)} y2={c + (r + 9) * Math.sin(a)} stroke="#fff" strokeWidth={2} />;
      })}
      <text x={c} y={c + 1} textAnchor="middle" fontSize="14" fontWeight={500} fontFamily="Montserrat, Arial, sans-serif" fill={C.ink}>
        {center[0]}
      </text>
      <text x={c} y={c + 13} textAnchor="middle" fontSize="8.4" fill={C.muted}>
        {center[1]}
      </text>
    </svg>
  );
}

// ---- slide 3 graphics -------------------------------------------------------------------
function Tornado({ items, base, width = 372 }: { items: { label: string; lo: number; hi: number }[]; base: number; width?: number }) {
  const labelW = 132;
  const pr = 34;
  const rowH = 21;
  const top = 16;
  const span = Math.max(...items.map((i) => Math.max(base - i.lo, i.hi - base))) * 1.05;
  const mid = labelW + 34 + (width - labelW - 34 - pr) / 2;
  const half = (width - labelW - 34 - pr) / 2;
  const x = (v: number) => mid + ((v - base) / span) * half;
  const h = top + items.length * rowH + 2;
  return (
    <svg width={width} height={h} role="img" aria-label="Change in base-case cash when one input moves">
      <text x={mid} y={9} textAnchor="middle" fontSize="8.6" fontWeight={700} fill={C.ink}>
        Base {L(base)}
      </text>
      {items.map((it, i) => {
        const y = top + i * rowH;
        return (
          <g key={it.label}>
            <text x={0} y={y + 11} fontSize="8.6" fill={C.ink}>
              {it.label}
            </text>
            <rect x={x(it.lo)} y={y + 2} width={mid - x(it.lo)} height={12} fill={C.slate3} />
            <rect x={mid} y={y + 2} width={x(it.hi) - mid} height={12} fill={C.slate} />
            <text x={x(it.lo) - 4} y={y + 11.5} textAnchor="end" fontSize="8.6" fill={C.ink2}>
              {L(it.lo)}
            </text>
            <text x={x(it.hi) + 4} y={y + 11.5} fontSize="8.6" fill={C.ink2}>
              {L(it.hi)}
            </text>
          </g>
        );
      })}
      <line x1={mid} x2={mid} y1={top - 3} y2={h} stroke={C.ink} strokeWidth={1.2} />
    </svg>
  );
}

interface Lane {
  name: string;
  start: string;
  stop: string;
  end: string;
  after: number;
}

function Replay({ lanes, fest, width = 412 }: { lanes: Lane[]; fest: string; width?: number }) {
  const pad = { l: 108, r: 8, t: 24, b: 20 };
  const rowH = 36;
  const height = pad.t + lanes.length * rowH + pad.b;
  const t0 = ms('2025-01-15');
  const t1 = ms(fest);
  const x = (d: string) => pad.l + ((ms(d) - t0) / (t1 - t0)) * (width - pad.l - pad.r);
  const months = ['2025-02-01', '2025-03-01', '2025-04-01'];
  return (
    <svg width={width} height={height} role="img" aria-label="When the stop rule would have fired for each cold campaign in 2025">
      {months.map((m) => (
        <g key={m}>
          <line x1={x(m)} x2={x(m)} y1={pad.t - 4} y2={height - pad.b} stroke={C.grid} />
          <text x={x(m)} y={height - 6} textAnchor="middle" fontSize="8.6" fill={C.muted}>
            {fmtDate(m)}
          </text>
        </g>
      ))}
      <line x1={x(fest)} x2={x(fest)} y1={pad.t - 14} y2={height - pad.b} stroke={C.ink} strokeWidth={1.5} />
      <text x={x(fest) - 4} y={pad.t - 15} textAnchor="end" fontSize="8.6" fontWeight={700} fill={C.ink}>
        Festival opens {fmtDate(fest)}
      </text>
      {lanes.map((l, i) => {
        const cy = pad.t + rowH * i + rowH / 2 + 4;
        return (
          <g key={l.name}>
            <text x={pad.l - 8} y={cy + 3.5} textAnchor="end" fontSize="8.8" fontWeight={700} fill={C.ink}>
              {l.name}
            </text>
            <rect x={x(l.start)} y={cy - 6} width={Math.max(0, x(l.stop) - x(l.start))} height={12} fill={C.slate3} />
            <rect x={x(l.stop)} y={cy - 6} width={Math.max(0, x(l.end) - x(l.stop))} height={12} fill={C.russet} />
            <path d={`M${x(l.stop)},${cy - 10} L${x(l.stop) + 4},${cy - 14} L${x(l.stop) - 4},${cy - 14} Z`} fill={C.russet} />
            <text x={x(l.stop) - 6} y={cy - 9} textAnchor="end" fontSize="8.4" fill={C.ink}>
              Stop signal {fmtDate(l.stop)}
            </text>
            <text x={x(l.end) - 4} y={cy + 3.5} textAnchor="end" fontSize="8.8" fill="#fff" fontWeight={700}>
              {K(l.after)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ---- deck ------------------------------------------------------------------------------
export default function Strategy({ print = false }: { print?: boolean }) {
  const st = useAppState();
  const name = st.settings.candidateName;
  const strategies = st.plan.strategies;
  const a = st.plan.assumptions;
  const th = st.plan.thresholds;
  const base: ModelResult = useMemo(() => runModel(strategies, scenarioFrom(strategies, 'base'), a), [strategies, a]);
  const stretch: ModelResult = useMemo(() => runModel(strategies, scenarioFrom(strategies, 'stretch'), a), [strategies, a]);

  // 2025 evidence, computed from the dataset as of the festival eve
  const ev = useMemo(() => {
    const s = buildSnapshot(store.baseline, '2025-04-11');
    const f = funnel(s);
    const k = kpis(s);
    const col = collections(s);
    const cms = campaignMetrics(s);
    const acq = new Set(s.campaigns.filter((c) => c.plan && c.plan.strategyId !== 'S3').map((c) => c.id));
    const brands = s.brands.filter((b) => b.campaignId && acq.has(b.campaignId));
    const opps = s.opps.filter((o) => acq.has(o.campaignId));
    const conv = brands.filter((b) => b.conversation).length;
    const props = opps.filter((o) => o.everProposal).length;
    const signedCash = opps.filter((o) => o.isWon && o.supportType === 'cash');
    const signedVal = sum(signedCash.map((o) => o.confirmedValue));
    const counts = { prospects: brands.length, conv, props, signed: signedCash.length };
    const factors = {
      prospects: brands.length,
      conv: conv / brands.length,
      prop: props / conv,
      close: signedCash.length / props,
      deal: signedVal / signedCash.length,
      collect: k.cashPreFest / signedVal,
    };
    const by = (id: string) => cms.filter((c) => c.strategyId === id);
    const agg = (id: string) => ({ proposals: sum(by(id).map((c) => c.proposals)), signed: sum(by(id).map((c) => c.signed)) });
    // industries: brands worked, cash deals signed, average deal, days from proposal to signature
    const ind: Record<string, { brands: number; won: number; value: number; days: number[] }> = {};
    const slot = (k2: string) => (ind[k2] = ind[k2] ?? { brands: 0, won: 0, value: 0, days: [] });
    for (const b of s.brands) slot(b.industry).brands++;
    for (const o of s.opps.filter((x) => x.isWon && x.supportType === 'cash')) {
      const r = slot(o.industry);
      r.won++;
      r.value += o.confirmedValue;
      const p = o.reached.proposal_sent ?? o.reached.negotiating;
      if (p && o.confirmedAt) r.days.push((ms(o.confirmedAt) - ms(p)) / 86_400_000);
    }
    const maxDeal = Math.max(...s.opps.filter((o) => o.isWon).map((o) => o.confirmedValue));
    // replay: first date each cold campaign crossed its stop line, and spend after that date
    const firstStop: Record<string, string> = {};
    for (let d = '2025-01-21'; d <= '2025-04-11'; d = addDays(d, 2)) {
      for (const c of campaignMetrics(buildSnapshot(store.baseline, d))) if (c.verdict === 'stop' && !firstStop[c.id] && c.strategyId === 'S5') firstStop[c.id] = d;
    }
    const short: Record<string, string> = { 'Past Conversation Revival': 'Dormant revival', 'Brand Discovery Email': 'Cold email', 'Brand Leader LinkedIn': 'LinkedIn outreach' };
    const lanes: Lane[] = Object.entries(firstStop)
      .sort((x, y) => x[1].localeCompare(y[1]))
      .map(([id, d]) => {
        const c = s.campaignById.get(id)!;
        return {
          name: short[c.name] ?? c.name,
          start: c.plannedStart.slice(0, 10),
          stop: d,
          end: c.plannedEnd.slice(0, 10),
          after: spendToDate(c, endOfDayMs('2025-04-11')) - spendToDate(c, endOfDayMs(d)),
        };
      });
    return { k, col, f, counts, factors, S1: agg('S1'), S2: agg('S2'), S5: agg('S5'), ind, maxDeal, lanes, propToSign: f[3].avgDays ?? 0 };
  }, []);

  const B = base.totals;
  const S = stretch.totals;
  const row = (m: ModelResult, id: string) => m.rows.find((r) => r.id === id)!;
  const sOf = (id: string) => strategies.find((x) => x.id === id)!;

  // bridge: 2025 -> base by funnel factor (sequential substitution), base -> stretch by initiative
  const bridge: Step[] = useMemo(() => {
    const planF = {
      prospects: B.prospects,
      conv: B.conversations / B.prospects,
      prop: B.proposals / B.conversations,
      close: B.signed / B.proposals,
      deal: B.contracted / B.signed,
      collect: B.blendedCollectRate ?? 0,
    };
    const order: [keyof typeof planF, string][] = [
      ['prospects', 'Prospects'],
      ['conv', 'Reply rate'],
      ['prop', 'Proposal rate'],
      ['close', 'Close rate'],
      ['deal', 'Deal size'],
      ['collect', 'Collection'],
    ];
    const prod = (o: typeof planF) => o.prospects * o.conv * o.prop * o.close * o.deal * o.collect;
    const cur = { ...ev.factors };
    let prev = prod(cur);
    const steps: Step[] = [{ label: '2025 actual', value: prev, kind: 'total' }];
    for (const [key, lab] of order) {
      cur[key] = planF[key];
      const next = prod(cur);
      steps.push({ label: lab, value: next - prev, kind: 'base' });
      prev = next;
    }
    steps.push({ label: 'Base case', value: B.cash, kind: 'total' });
    const d = (id: string) => row(stretch, id).contribution - row(base, id).contribution;
    steps.push({ label: 'Warm network', value: d('S1'), kind: 'stretch' });
    steps.push({ label: 'Inbound', value: d('S2'), kind: 'stretch' });
    steps.push({ label: 'Collection desk', value: d('S3') + d('S5'), kind: 'stretch' });
    steps.push({ label: 'Anchors', value: d('S4'), kind: 'stretch' });
    steps.push({ label: 'Stretch target', value: S.cash, kind: 'total' });
    return steps;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, stretch, ev]);

  // sensitivity: base-case cash when one input moves, everything else held
  const sens = useMemo(() => {
    const sc0 = scenarioFrom(strategies, 'base');
    const cash = (sc: Scenario) => runModel(strategies, sc, a).totals.cash;
    const run = (label: string, name2: string, fn: (sc: Scenario, sign: number) => void) => {
      const lo = structuredClone(sc0);
      fn(lo, -1);
      const hi = structuredClone(sc0);
      fn(hi, 1);
      return { label, name: name2, lo: cash(lo), hi: cash(hi) };
    };
    const items = [
      run('Collection rate, all deals', 'the collection rate', (sc, g) => {
        for (const id of ['S1', 'S2', 'S4', 'S5'] as StrategyId[]) sc[id].collectRate = Math.min(1, sc[id].collectRate + 0.1 * g);
      }),
      run(`Warm close rate (${pct(sc0.S1.closeRate)})`, 'the warm close rate', (sc, g) => void (sc.S1.closeRate += 0.1 * g)),
      run(`Warm deal size (${K(sc0.S1.avgDeal)})`, 'the warm deal size', (sc, g) => void (sc.S1.avgDeal *= 1 + 0.1 * g)),
      run(`Warm reply rate (${pct(sc0.S1.convRate)})`, 'the warm reply rate', (sc, g) => void (sc.S1.convRate = Math.min(1, sc.S1.convRate + 0.1 * g))),
      run(`Inbound close rate (${pct(sc0.S2.closeRate)})`, 'the inbound close rate', (sc, g) => void (sc.S2.closeRate = Math.min(1, sc.S2.closeRate + 0.1 * g))),
      run(`Anchor close rate (${pct(sc0.S4.closeRate)})`, 'the anchor close rate', (sc, g) => void (sc.S4.closeRate += 0.1 * g)),
      run(`Anchor deal size (${lakh(sc0.S4.avgDeal, 0)})`, 'the anchor deal size', (sc, g) => void (sc.S4.avgDeal *= 1 + 0.1 * g)),
    ];
    return { base: cash(sc0), items: items.sort((x, y) => y.hi - y.lo - (x.hi - x.lo)).slice(0, 6) };
  }, [strategies, a]);

  const decision: Record<string, Decision> = { S1: 'fund', S2: 'fund', S3: 'fund', S4: 'test', S5: 'cut' };
  const DECISION_TXT: Record<string, string> = { double_down: 'Double down', scale: 'Scale', must_do: 'Fund', gated_test: 'Test with gate', deprioritize: 'Cut to one sprint' };
  const ranked = [...base.rows].sort((x, y) => x.rank - y.rank);
  const fundBudget = sum(['S1', 'S2', 'S3'].map((id) => row(base, id).budget));
  const maxBudget = Math.max(...base.rows.map((r) => r.budget));
  const maxHours = Math.max(...base.rows.map((r) => r.hours));
  const coldAfter = sum(ev.lanes.map((l) => l.after));
  const weeks = ev.lanes.map((l) => Math.round((ms('2025-04-12') - ms(l.stop)) / (7 * 86_400_000)));
  const days = (i: number) => ev.f[i]?.avgDays ?? null;
  const avg = (xs: number[]) => (xs.length ? sum(xs) / xs.length : NaN);

  const SEGMENTS: { key: string; label: string; why: string; fit: number; pri: [string, string] }[] = [
    { key: 'Food and beverage', label: 'Food and beverage', why: 'They want sampling and app orders from students who eat out daily.', fit: 4, pri: ['p1', 'Primary'] },
    { key: 'Mobility', label: 'Mobility and EV', why: 'They want ride, rental and EV sign-ups from students who commute.', fit: 4, pri: ['p1', 'Primary'] },
    { key: 'Consumer products', label: 'D2C consumer brands', why: 'They want product trials and creator content that sells online.', fit: 3, pri: ['p1', 'Primary'] },
    { key: 'Education', label: 'Edtech and careers', why: 'They want course leads and hiring pipelines from final-year students.', fit: 3, pri: ['p2', 'Secondary'] },
    { key: 'Media', label: 'Media and streaming', why: 'They want new subscribers, but their 2025 deals were the smallest.', fit: 2, pri: ['p2', 'Secondary'] },
    { key: 'Fintech', label: 'Fintech and payments', why: 'They want first-time card and UPI users at the point of sign-up.', fit: 3, pri: ['p3', 'Anchor test'] },
  ];

  const CARD: Record<StrategyId, { why: string; test: string; kpis: string }> = {
    S1: {
      why: 'Alumni, partners and creators introduce us to brands, so the first meeting starts from trust. Every intro gets a meeting within 48 hours.',
      test: 'Pass if the first 15 intros produce 8 meetings by week 2.',
      kpis: 'Intro-to-meeting rate and proposal-to-signed rate.',
    },
    S2: {
      why: 'A public menu of four fixed-price packages, from ₹50K to ₹3 lakh, replaces custom proposals and rewards brands that pay in full upfront.',
      test: 'Pass if 10 qualified forms arrive within 14 days of launch.',
      kpis: 'Qualified forms per week and the share paying in full upfront.',
    },
    S3: {
      why: `One owner turns signatures into cash: vendor codes are set up at proposal, invoices go out within 24 hours, and ${pct(a.advancePct)} is due in ${a.advanceDueDays} days.`,
      test: `Pass if ${pct(th.advanceClearanceScale)} of the first 10 advances clear within ${a.advanceDueDays} days.`,
      kpis: 'Advances paid on time and days from invoice to cash.',
    },
    S4: {
      why: 'Brands bid for exclusivity in one category or for the title slot, with a ₹4 lakh floor and 50% paid at the letter of intent.',
      test: 'Continue only if 3 brands bid by 8 weeks out and 1 signs by 6 weeks out.',
      kpis: 'Brands in the bid and letters of intent signed.',
    },
    S5: {
      why: 'We stop bulk email and run one two-week LinkedIn sprint to 40 decision makers, routing every reply to the package menu.',
      test: 'Continue only if 1 deal signs for every 15 proposals.',
      kpis: 'Positive reply rate and opt-outs.',
    },
  };
  const EVID: Record<StrategyId, { q: number; t: string }> = {
    S1: { q: 4, t: `${ev.S1.signed} of ${ev.S1.proposals} warm proposals signed in 2025.` },
    S2: { q: 3, t: `${ev.S2.signed} of ${ev.S2.proposals} inbound proposals signed in 2025.` },
    S3: { q: 2, t: `${lakh(ev.col.overdue)} of signed cash was unpaid on the 2025 festival eve.` },
    S4: { q: 1, t: `No 2025 deal exceeded ${lakh(ev.maxDeal)}, so anchor deal sizes are unproven.` },
    S5: { q: 1, t: `${ev.S5.signed} of ${ev.S5.proposals} cold proposals signed in 2025.` },
  };

  const RULE: Record<StrategyId, { risk: string; signal: string; scale: string; change: string; stop: string }> = {
    S1: {
      risk: 'The warm pool runs out at about 100 brands.',
      signal: 'Intro-to-meeting rate, checked weekly from week 2.',
      scale: `If ${pct(th.scaleMinSignedRate)} of proposals sign, with ${th.scaleMinSigned} or more deals and cash at ${th.scaleMinCashRoi}× spend, we move cold-outbound budget here and raise referral fees.`,
      change: `If ${pct(th.stopMaxSignedRate)} to ${pct(th.scaleMinSignedRate)} sign or over ${pct(th.iterateMaxStalledShare)} of deals stall, we narrow referrers to food and mobility and send priced packages first.`,
      stop: `If under ${pct(th.stopMaxSignedRate)} of ${th.stopMinProposals} or more proposals sign, we return owner hours to inbound and collection.`,
    },
    S2: {
      risk: 'Fixed prices undercharge large brands.',
      signal: 'Qualified form submissions per week.',
      scale: `If ${pct(th.scaleMinSignedRate)} of proposals sign, we add ₹20K of promotion and a ₹30K starter package.`,
      change: 'If fewer than 5 forms arrive a week, we test package names and a 5% versus 8% discount for paying upfront.',
      stop: `If under ${pct(th.stopMaxSignedRate)} of ${th.stopMinProposals} or more proposals sign, we keep the form passive and move promotion budget to warm intros.`,
    },
    S3: {
      risk: 'Strict terms slow brands with fixed procurement cycles.',
      signal: 'Share of advances paid by the due date, checked daily.',
      scale: `If ${pct(th.advanceClearanceScale)} or more pay on time, we offer the early-payment discount on every balance invoice.`,
      change: `If ${pct(th.advanceClearanceEscalate)} to ${pct(th.advanceClearanceScale)} pay on time or an invoice is 7 days late, we run a daily overdue call list.`,
      stop: `The desk never stops; below ${pct(th.advanceClearanceEscalate)}, we escalate to the brand’s sponsor and hold deliverables until the advance clears.`,
    },
    S4: {
      risk: 'Corporate procurement pushes payment past the festival.',
      signal: 'Brands in the sealed bid by 8 weeks out.',
      scale: 'If a letter of intent with an advance is signed by 6 weeks out, we open a second exclusive category.',
      change: 'If 3 brands bid but none signs by 6 weeks out, we lower the floor to ₹3 lakh or split exclusivity by day.',
      stop: 'If fewer than 3 brands bid by 8 weeks out, we release the categories to packages and move the budget to warm intros.',
    },
    S5: {
      risk: 'Opt-outs damage our sender reputation.',
      signal: 'Proposal-to-signed rate at the end of the sprint.',
      scale: `We do not expect to scale; a second sprint needs ${th.scaleMinSigned} signed deals first.`,
      change: 'If deals sign at under 1 per 10 proposals, we drop email and message partnership managers only.',
      stop: `If under ${pct(th.stopMaxSignedRate)} of ${th.stopMinProposals} or more proposals sign, or under ${pct(th.stopMaxConvRate)} of ${th.stopMinTouches} touches reply, we stop and pass replies to the package menu.`,
    },
  };

  const roadmap: Road[] = [
    { id: 'S1', from: -12, to: -4, decision: 'fund', gates: [{ w: -10, t: 'Test: 8 meetings' }] },
    { id: 'S2', from: -11, to: -2, decision: 'fund', gates: [{ w: -9, t: 'Test: 10 forms' }] },
    { id: 'S3', from: -12, to: 0, peak: [-4, 0], decision: 'fund', gates: [{ w: -8, t: `Test: ${pct(th.advanceClearanceScale)} paid on time` }] },
    {
      id: 'S4',
      from: -12,
      to: -6,
      decision: 'test',
      gates: [
        { w: -8, t: '3 bidders' },
        { w: -6, t: '1 LOI or stop' },
      ],
    },
    { id: 'S5', from: -10, to: -8, decision: 'cut', gates: [{ w: -8, t: 'Stop unless 1 in 15 signs' }] },
  ];

  const content = (
    <div className="slides">
      {/* ================================================================== 1 */}
      <Scaled print={print}>
        <Slide
          n={1}
          name={name}
          title={`Sponsorship cash collected before the festival can rise from ${lakh(ev.k.cashPreFest)} in 2025 to ${lakh(B.cash)} in the base case and ${lakh(S.cash)} at stretch, because warm channels already convert and collection can start at signature.`}
          notes={[
            '2025 cash is simulated from payment terms because the dataset records confirmed value, not bank receipts; all cash is net of 2% TDS.',
            'Each bridge step changes one funnel factor from its 2025 value to its base-case value, so the steps add up exactly; stretch steps are upgrades to individual initiatives.',
            'Fit is a team assessment of student reach, Bengaluru presence and willingness to pay upfront; the 2025 data has no fintech brands.',
            'Bengaluru Innovation Report 2026 (KDEM and 3one4 Capital); AISHE 2021-22.',
          ]}
          source="CampusFest 2025 sponsor dataset (180 brands, 58 opportunities, 15 January to 20 April 2025); strategy funnel model; team analysis."
        >
          <div className="cc-tiles">
            {[
              { c: C.slate3, l: '2025 result', v: lakh(ev.k.cashPreFest), em: '', p: `It came from ${ev.k.signedCashCount} signed cash deals.¹` },
              { c: C.slate, l: 'Base case', v: lakh(B.cash), em: `${(B.cash / ev.k.cashPreFest).toFixed(1)}×`, p: `It needs ${Math.round(B.signed)} deals, with ${pct(B.blendedCollectRate ?? 0)} paid before opening.` },
              { c: C.sienna, l: 'Stretch target', v: lakh(S.cash), em: `${(S.cash / ev.k.cashPreFest).toFixed(1)}×`, p: `It needs ${Math.round(S.signed)} deals from the same five initiatives.` },
              { c: C.olive, l: 'Return on budget', v: `₹${(B.cash / B.budget).toFixed(1)}`, em: 'per ₹1', p: `It spends ${lakh(B.budget, 2)} of the ${lakh(a.totalBudget, 2)} budget.` },
            ].map((t) => (
              <div key={t.l} className="cc-tile" style={{ '--c': t.c } as React.CSSProperties}>
                <div className="l">{t.l}</div>
                <div className="v">
                  {t.v}
                  {t.em && <em>{t.em}</em>}
                </div>
                <p>{t.p}</p>
              </div>
            ))}
          </div>

          <div className="cc-row" style={{ gridTemplateColumns: '612px 566px' }}>
            <Mod title="Sponsorship funnel model" unit="Base case; 2025 and stretch beneath each stage">
              <Funnel
                stages={[
                  { label: 'Prospect brands', value: `${Math.round(B.prospects)}`, h: B.prospects, y25: `${ev.counts.prospects}`, str: `${Math.round(S.prospects)}` },
                  { label: 'Conversations', value: `${Math.round(B.conversations)}`, h: B.conversations, y25: `${ev.counts.conv}`, str: `${Math.round(S.conversations)}` },
                  { label: 'Proposals', value: `${Math.round(B.proposals)}`, h: B.proposals, y25: `${ev.counts.props}`, str: `${Math.round(S.proposals)}` },
                  {
                    label: 'Signed cash deals',
                    value: `${Math.round(B.signed)}`,
                    h: B.signed,
                    y25: `${ev.counts.signed}`,
                    str: `${Math.round(S.signed)}`,
                    extra: `Average deal ₹${L(B.contracted / B.signed, 2)}L`,
                  },
                  { label: 'Cash before opening', value: `₹${L(B.cash)}L`, h: B.signed * (B.blendedCollectRate ?? 0), y25: `₹${L(ev.k.cashPreFest)}L`, str: `₹${L(S.cash)}L`, cash: true },
                ]}
                links={[
                  { rate: B.conversations / B.prospects, rate25: ev.factors.conv, days: days(1) },
                  { rate: B.proposals / B.conversations, rate25: ev.factors.prop, days: days(2) },
                  { rate: B.signed / B.proposals, rate25: ev.factors.close, days: days(3) },
                  { rate: B.blendedCollectRate ?? 0, rate25: ev.factors.collect, days: days(4) },
                ]}
              />
              <div className="cc-note">Each percentage is the base-case rate from the previous stage; the 2025 rate and the average days between stages sit beneath it.</div>
            </Mod>
            <Mod title="Bridge from the 2025 result to the targets" unit="Cash received before opening, ₹ lakh²">
              <Bridge steps={bridge} />
            </Mod>
          </div>

          <div className="cc-row" style={{ gridTemplateColumns: '612px 566px' }}>
            <Mod title="Who we will sell to, and why they pay" unit="2025 results by industry; fit is our assessment³">
              <table className="cc-table tight" style={{ tableLayout: 'fixed' }}>
                <thead>
                  <tr>
                    <th style={{ width: 318 }}>Segment and what they want</th>
                    <th className="n" style={{ width: 50 }}>Brands</th>
                    <th className="n" style={{ width: 46 }}>Signed</th>
                    <th className="n" style={{ width: 54 }}>Avg deal</th>
                    <th className="n" style={{ width: 54, whiteSpace: 'normal' }}>Days to sign</th>
                    <th className="c" style={{ width: 30 }}>Fit</th>
                    <th>Priority</th>
                  </tr>
                </thead>
                <tbody>
                  {SEGMENTS.map((g) => {
                    const r = ev.ind[g.key];
                    const has = !!r && r.brands > 0;
                    const d = r ? avg(r.days) : NaN;
                    return (
                      <tr key={g.key}>
                        <td className="segcell">
                          <b>{g.label}</b>
                          <span className="sub">{g.why}</span>
                        </td>
                        <td className="n">{has ? r.brands : 'None'}</td>
                        <td className="n">{has ? r.won : '–'}</td>
                        <td className="n">{has && r.won ? K(r.value / r.won) : '–'}</td>
                        <td className="n">{Number.isFinite(d) ? Math.round(d) : '–'}</td>
                        <td className="c">
                          <Harvey q={g.fit} />
                        </td>
                        <td>
                          <span className={`pri ${g.pri[0]}`}>{g.pri[1]}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Mod>
            <Mod title="Why the number is credible" unit="2025 evidence">
              <div className="cc-stats">
                <div className="cc-stat">
                  <div className="v">
                    {ev.S1.signed + ev.S2.signed} of {ev.S1.proposals + ev.S2.proposals}
                  </div>
                  <p>
                    Warm and inbound proposals signed in 2025; cold channels signed {ev.S5.signed} of {ev.S5.proposals}.
                  </p>
                </div>
                <div className="cc-stat">
                  <div className="v">{lakh(ev.col.overdue)}</div>
                  <p>Signed cash was still unpaid on the eve of the 2025 festival.</p>
                </div>
                <div className="cc-stat">
                  <div className="v">{Math.round(ev.propToSign)} days</div>
                  <p>Brands took this long to sign after a proposal, so late deals can still pay.</p>
                </div>
              </div>
              <div className="cc-sub">How a signed deal turns into cash before opening</div>
              <PayTimeline
                nodes={[
                  { t: 'Proposal', lines: ['Vendor code is', 'set up early.'] },
                  { t: 'Signature', lines: ['Terms are in', 'the contract.'] },
                  { t: 'Invoice', lines: ['It goes out', 'within 24 hours.'] },
                  { t: `${pct(a.advancePct)} advance`, lines: ['It is due by', `day ${a.advanceDueDays}.`] },
                  { t: 'Balance', lines: [`It is due ${a.balanceDueDaysBeforeFest} days`, 'before opening.'] },
                  { t: 'Festival opens', lines: ['Only cash paid', 'by now counts.'], hot: true },
                ]}
              />
              <div className="cc-take">
                <b>Selection criteria.</b> We pick brands that sell to students aged 18 to 24, can sign within two weeks and will pay half upfront; Bengaluru, with 57 unicorns and 1,106 colleges, has more of them than any other city.⁴
              </div>
            </Mod>
          </div>
        </Slide>
      </Scaled>

      {/* ================================================================== 2 */}
      <Scaled print={print}>
        <Slide
          n={2}
          name={name}
          title={`We will put ${pct(fundBudget / B.budget)} of the ${lakh(B.budget, 2)} budget behind warm introductions, inbound packages and collection, test anchor sponsors behind a hard gate, and cut cold outbound to a single sprint.`}
          notes={[
            `RACE = (base-case cash contribution × confidence) ÷ (budget + team hours × ₹${a.hourCostInr}). Confidence is 0.85 where 2025 data shows the mechanism working and 0.30 to 0.35 where it shows failure or has no evidence.`,
            'The collection desk adds percentage points to every other initiative, and its cash is counted once.',
          ]}
          source="CampusFest 2025 sponsor dataset; strategy funnel model; team analysis."
        >
          <div className="cc-cards">
            {ranked.map((r) => {
              const s = sOf(r.id);
              const id = r.id as StrategyId;
              const dec = decision[id];
              return (
                <div key={id} className="cc-card">
                  <div className={`band ${dec === 'cut' ? 'cut' : ''}`} style={{ background: DEC_FILL[dec] }}>
                    <b>{r.rank}</b>
                    <span>{DECISION_TXT[s.bet]}</span>
                  </div>
                  <div className="in">
                    <h3>{s.name}</h3>
                    <p className="why">{CARD[id].why}</p>
                    <div className="cash">
                      <span className="big">
                        {id === 'S3' ? '+' : ''}
                        {lakh(r.contribution)}
                      </span>
                      <span className="sm">
                        {id === 'S3' ? 'added by faster payment' : 'base-case cash²'}
                        <br />
                        {lakh(row(stretch, id).contribution)} at stretch
                      </span>
                    </div>
                    <div className="res" style={{ '--c': DEC_FILL[dec] } as React.CSSProperties}>
                      <span>{K(r.budget)}</span>
                      <i>
                        <s style={{ width: `${(r.budget / maxBudget) * 100}%` }} />
                      </i>
                      <span>{Math.round(r.hours)} hours</span>
                      <i>
                        <s style={{ width: `${(r.hours / maxHours) * 100}%` }} />
                      </i>
                    </div>
                    <dl>
                      <div>
                        <dt>Evidence</dt>
                        <dd style={{ display: 'flex', gap: 5, alignItems: 'flex-start' }}>
                          <Harvey q={EVID[id].q} size={11} />
                          <span>{EVID[id].t}</span>
                        </dd>
                      </div>
                      <div>
                        <dt>First test</dt>
                        <dd>{CARD[id].test}</dd>
                      </div>
                      <div>
                        <dt>KPIs we watch</dt>
                        <dd>{CARD[id].kpis}</dd>
                      </div>
                    </dl>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="cc-row" style={{ gridTemplateColumns: '372px 456px 328px' }}>
            <Mod title="Ranking rule: risk-adjusted cash per rupee" unit="RACE score¹">
              <div className="cc-note" style={{ margin: '0 0 6px', color: C.ink }}>
                Score = (base-case cash × evidence confidence) ÷ (budget + team hours × ₹{a.hourCostInr})
              </div>
              <RaceBars
                rows={ranked.map((r) => ({
                  id: r.id as StrategyId,
                  race: r.race ?? 0,
                  decision: decision[r.id],
                  formula: `₹${L(r.contribution)}L × ${sOf(r.id).confidence.toFixed(2)} ÷ ${K(r.cost)}`,
                }))}
              />
              <div className="cc-take">
                <b>Result.</b> Warm introductions return ₹{(ranked[0].race ?? 0).toFixed(1)} of risk-adjusted cash for every rupee of resources, while cold outbound returns ₹{(ranked[ranked.length - 1].race ?? 0).toFixed(1)}, so money follows the score.
              </div>
            </Mod>
            <Mod title="Execution roadmap" unit="Bars show when each initiative runs; diamonds are go or stop gates">
              <Roadmap rows={roadmap} />
              <div className="cc-take">
                <b>Dependencies.</b> Every initiative uses the collection desk’s payment terms from day one, and large inbound brands move to the anchor track, so the two never bid for the same brand.
              </div>
            </Mod>
            <Mod title="Budget, and what we reject" unit={`${lakh(a.totalBudget, 2)} available`}>
              <div className="cc-split">
                <Donut
                  center={[`₹${L(B.budget, 2)}L`, 'allocated']}
                  parts={[
                    { value: fundBudget, color: DEC_FILL.fund },
                    { value: row(base, 'S4').budget, color: DEC_FILL.test },
                    { value: row(base, 'S5').budget, color: DEC_FILL.cut },
                    { value: a.totalBudget - B.budget, color: '#efe6d3' },
                  ]}
                />
                <div className="cc-dl">
                  <i style={{ background: DEC_FILL.fund }} />
                  <span>Fund 1–3</span>
                  <span>{K(fundBudget)}</span>
                  <i style={{ background: DEC_FILL.test }} />
                  <span>Test 4</span>
                  <span>{K(row(base, 'S4').budget)}</span>
                  <i style={{ background: DEC_FILL.cut }} />
                  <span>Cut 5</span>
                  <span>{K(row(base, 'S5').budget)}</span>
                  <i style={{ background: '#efe6d3' }} />
                  <span>Reserve</span>
                  <span>{K(a.totalBudget - B.budget)}</span>
                </div>
              </div>
              <div className="cc-note" style={{ color: C.ink2 }}>
                The plan uses {Math.round(B.hours)} of {a.teamHoursAvailable} team hours, which leaves {a.teamHoursAvailable - Math.round(B.hours)} hours for live deals.
              </div>
              <div className="cc-sub">Ideas we reject</div>
              <ul className="cc-list x">
                <li>Barter brought {lakh(ev.k.contractedInKind)} of goods in 2025 but no cash.</li>
                <li>Performance retainers and ticket revenue share pay after opening.</li>
                <li>Bulk cold email signed nothing in 2025 and harms our reputation.</li>
              </ul>
            </Mod>
          </div>
        </Slide>
      </Scaled>

      {/* ================================================================== 3 */}
      <Scaled print={print}>
        <Slide
          n={3}
          name={name}
          title={`Pre-set stop rules would have cut all three cold channels ${Math.min(...weeks)} to ${Math.max(...weeks)} weeks before the 2025 festival and saved ₹${Math.round(coldAfter / 1000)}K; the command center now checks the same rules every day.`}
          notes={[
            'Thresholds are set before launch and can be edited in the command center; “weeks out” counts back from opening day.',
            'The replay re-runs the 2025 data every two days against the stop rule; spend after the signal assumes committed spend accrues evenly over each campaign window.',
            'Each rate moves by 10 percentage points and each deal size by 10%, with every other input held at the base case.',
          ]}
          source="CampusFest 2025 sponsor dataset; command-center replay; strategy funnel model."
        >
          <Mod title="Early signals and decision rules for each initiative" unit="Thresholds are agreed before launch¹">
            <table className="cc-table ctl">
              <thead>
                <tr>
                  <th style={{ width: 196 }}>Initiative and biggest risk</th>
                  <th style={{ width: 150 }}>Early signal</th>
                  <th className="sc">
                    <Glyph kind="scale" />
                    Scale
                  </th>
                  <th className="ch">
                    <Glyph kind="change" />
                    Change
                  </th>
                  <th className="st">
                    <Glyph kind="stop" />
                    Stop
                  </th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((r) => {
                  const id = r.id as StrategyId;
                  return (
                    <tr key={id}>
                      <td>
                        <b>
                          {r.rank}. {sOf(id).name}
                        </b>
                        <span className="sub">Risk: {RULE[id].risk}</span>
                      </td>
                      <td>{RULE[id].signal}</td>
                      <td>{RULE[id].scale}</td>
                      <td>{RULE[id].change}</td>
                      <td>{RULE[id].stop}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Mod>

          <div className="cc-gauge">
            <div className="lab">Whole programme, 3 weeks before opening: projected cash against the base target</div>
            <div className="z1">
              <b>Below {pct(th.coverageStop)}</b>
              We freeze new prospecting and move every owner to closing and collection.
            </div>
            <div className="z2">
              <b>
                {pct(th.coverageStop)} to 100%
              </b>
              We move owners from prospecting to collection and offer early-payment discounts.
            </div>
            <div className="z3">
              <b>100% or more</b>
              We open the stretch levers: higher referral fees and a second anchor category.
            </div>
          </div>

          <div className="cc-row" style={{ gridTemplateColumns: '372px 412px 372px' }}>
            <Mod title="Critical variables" unit="Base-case cash, ₹ lakh, if one input moves³">
              <Tornado items={sens.items} base={sens.base} />
              <div className="cc-take">
                <b>Result.</b> {sens.items[0].name[0].toUpperCase() + sens.items[0].name.slice(1)} and {sens.items[1].name} move base-case cash the most, so both sit on the daily view.
              </div>
            </Mod>
            <Mod title="2025 replay of the stop rule" unit="Cold campaigns; red marks spend after the signal²">
              <Replay lanes={ev.lanes} fest="2025-04-12" />
              <div className="cc-take">
                {ev.S5.signed === 0 ? (
                  <>
                    <b>Result.</b> None of the three campaigns signed a deal after its signal fired, so stopping on the signal would have cost no revenue.
                  </>
                ) : (
                  <>
                    <b>Result.</b> The cold campaigns signed {ev.S5.signed} deals in total, far fewer than the spend after each signal would justify.
                  </>
                )}
              </div>
            </Mod>
            <Mod title="How the command center acts on signals" unit="Dashboard and AI analyst">
              <div className="cc-steps">
                <div className="cc-step">
                  <span className="k">1</span>
                  <p>
                    <b>Measure.</b> Every indicator is recomputed from live records after each change, for any past date.
                  </p>
                </div>
                <div className="cc-step">
                  <span className="k">2</span>
                  <p>
                    <b>Diagnose.</b> The gap to target is split into funnel drivers, and deals stalled for over {a.stallDays} days are flagged.
                  </p>
                </div>
                <div className="cc-step">
                  <span className="k">3</span>
                  <p>
                    <b>Decide.</b> Each threshold crossing joins the decision queue with its evidence, and one click applies the stop, budget move or task.
                  </p>
                </div>
                <div className="cc-step">
                  <span className="k">4</span>
                  <p>
                    <b>Execute.</b> Deals, invoices, tasks and campaigns are edited in place, and every change is logged.
                  </p>
                </div>
                <div className="cc-step ai">
                  <span className="k">AI</span>
                  <p>
                    <b>Analyst.</b> It answers questions from the same data, cites its sources, and drafts changes that run only after approval.
                  </p>
                </div>
              </div>
            </Mod>
          </div>
        </Slide>
      </Scaled>
    </div>
  );

  if (print) return content;
  return (
    <>
      <div className="row-wrap no-print" style={{ marginBottom: 16 }}>
        <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <span>Name on slide 1</span>
          <input className="input" value={name} onChange={(e) => store.setCandidate(e.target.value)} style={{ width: 220 }} />
        </label>
        <span className="spacer" />
        <button className="btn primary" onClick={() => window.print()}>
          Print or save as PDF
        </button>
      </div>
      {content}
    </>
  );
}
