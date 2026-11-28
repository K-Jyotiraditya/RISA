import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import raw from '../src/data/source.json';
import { buildBaseline } from '../src/engine/enrichment';
import { buildSnapshot } from '../src/engine/snapshot';
import { campaignMetrics, collections, funnel, kpis, spendToDate } from '../src/engine/metrics';
import { runModel, scenarioFrom, type ModelResult, type Scenario } from '../src/engine/model';
import { sum } from '../src/engine/format';
import { addDays, endOfDayMs, fmtDate, ms } from '../src/engine/time';
import type { SourceData, StrategyId } from '../src/engine/types';
import logo from './assets/risa-logo.png';

// Three-slide strategy deck. It is a standalone page, separate from the command center:
// it reads only the 2025 dataset and the baseline plan, and shares the calculation
// engine with the app so both report the same numbers.
// Design: slate, sienna and sand only; black or white text; rounded shapes; every chart
// carries its own labels so panel titles need no captions.

const BASELINE = buildBaseline(raw as unknown as SourceData);

const L = (n: number, d = 1) => (n / 1e5).toFixed(d).replace(/\.0$/, '');
const lakh = (n: number, d = 1) => `₹${L(n, d)} lakh`;
const RL = (n: number, d = 1) => `₹${L(n, d)}L`;
const K = (n: number) => `₹${Math.round(n / 1000)}K`;
const pct = (n: number) => `${Math.round(n * 100)}%`;

const C = {
  slate: '#34454c',
  slateT: '#b7c1c4',
  sienna: '#bb7125',
  siennaT: '#e8cca9',
  sand: '#f3eee6',
  line: '#d9d0c1',
  black: '#000000',
  white: '#ffffff',
};

type Decision = 'fund' | 'test' | 'cut';
const DEC_FILL: Record<Decision, string> = { fund: C.slate, test: C.sienna, cut: C.slateT };
const SECTIONS = ['How high can we aim?', 'Where will we place our bets?', 'How will we know it is working?'];
const SHORT: Record<StrategyId, string> = { S1: 'Warm network', S2: 'Inbound packages', S3: 'Cash desk', S4: 'Anchor sponsors', S5: 'Cold outbound' };

// ---- frame ------------------------------------------------------------------------------
function Slide({ n, title, sub, rows, children }: { n: number; title: string; sub: string; rows: string; children: ReactNode }) {
  return (
    <div className="slide">
      <div className="hd">
        <div>
          <h1>{title}</h1>
          <h2>{sub}</h2>
        </div>
        <div className="brand">
          {n === 1 && (
            <div className="who">
              <b>Shachi Agarwal</b>
              <span>Roll No. 23HS10061</span>
              <a href="https://risa-drab.vercel.app">risa-drab.vercel.app</a>
            </div>
          )}
          <img src={logo} alt="RISA" />
        </div>
      </div>
      <div className="bd" style={{ gridTemplateRows: rows }}>
        {children}
      </div>
      <div className="prog" aria-label={`Page ${n} of ${SECTIONS.length}`}>
        {SECTIONS.map((s, i) => (
          <div key={s} className={i + 1 < n ? 'done' : i + 1 === n ? 'on' : ''}>
            <span>{i + 1}</span>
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

function Panel({ title, children, style }: { title: string; children: ReactNode; style?: CSSProperties }) {
  return (
    <section className="pnl" style={style}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Key({ points }: { points: ReactNode[] }) {
  return (
    <div className="key">
      <ul className="pts">
        {points.map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ul>
    </div>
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
function Harvey({ q, size = 13 }: { q: number; size?: number }) {
  const c = size / 2;
  const r = c - 1;
  const a = (q / 4) * 2 * Math.PI;
  const x = c + r * Math.sin(a);
  const y = c - r * Math.cos(a);
  return (
    <svg width={size} height={size} style={{ flex: 'none', marginTop: 1 }} aria-label={`${q} of 4`}>
      <circle cx={c} cy={c} r={r} fill={C.white} stroke={C.slate} strokeWidth={1.2} />
      {q >= 4 ? <circle cx={c} cy={c} r={r} fill={C.slate} /> : q > 0 && <path d={`M${c},${c} L${c},${c - r} A${r},${r} 0 ${q > 2 ? 1 : 0} 1 ${x},${y} Z`} fill={C.slate} />}
    </svg>
  );
}

function Glyph({ kind, size = 8 }: { kind: 'scale' | 'change' | 'stop'; size?: number }) {
  const s = size;
  return (
    <svg width={s} height={s} style={{ flex: 'none' }}>
      {kind === 'scale' ? <path d={`M${s / 2},0 L${s},${s} L0,${s} Z`} fill="currentColor" /> : kind === 'change' ? <path d={`M${s / 2},0 L${s},${s / 2} L${s / 2},${s} L0,${s / 2} Z`} fill="currentColor" /> : <rect width={s} height={s} rx={1.5} fill="currentColor" />}
    </svg>
  );
}

function Clock({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x},${y})`}>
      <circle cx={4} cy={4} r={3.6} fill="none" stroke={C.black} strokeWidth={1} />
      <path d="M4,2 V4 H5.8" fill="none" stroke={C.black} strokeWidth={1} strokeLinecap="round" />
    </g>
  );
}

// ---- slide 1 graphics -------------------------------------------------------------------
interface FStage {
  label: string;
  base: string;
  y25: string;
  str: string;
  h: number;
  cash?: boolean;
}
interface FLink {
  rate: number;
  rate25: number;
  days: number | null;
}

function Funnel({ stages, links, width = 622, height = 152 }: { stages: FStage[]; links: FLink[]; width?: number; height?: number }) {
  const labelW = 66;
  const col = (width - labelW) / stages.length;
  const bw = 46;
  const top = 26;
  const maxH = 66;
  const mid = top + maxH / 2;
  const maxV = Math.max(...stages.map((s) => s.h));
  const geo = stages.map((s, i) => {
    const h = Math.max(5, (s.h / maxV) * maxH);
    return { x: labelW + i * col + (col - bw) / 2, y: mid - h / 2, h };
  });
  const yName = top + maxH + 18;
  const y25 = yName + 18;
  const yStr = y25 + 16;
  return (
    <svg width={width} height={height} role="img" aria-label="Sponsorship funnel from prospects to cash before opening">
      <text x={0} y={18} fontSize="10.5" fontWeight={700} fill={C.black}>
        Base case
      </text>
      <text x={0} y={y25} fontSize="10.5" fontWeight={600} fill={C.black}>
        2025
      </text>
      <text x={0} y={yStr} fontSize="10.5" fontWeight={600} fill={C.black}>
        Stretch
      </text>
      <line x1={0} x2={width} y1={yName + 6} y2={yName + 6} stroke={C.line} />
      {links.map((l, i) => {
        const a = geo[i];
        const b = geo[i + 1];
        const cx = (a.x + bw + b.x) / 2;
        return (
          <g key={i}>
            <polygon points={`${a.x + bw},${a.y} ${b.x},${b.y} ${b.x},${b.y + b.h} ${a.x + bw},${a.y + a.h}`} fill={C.siennaT} />
            <text x={cx} y={mid - 6} textAnchor="middle" fontSize="12.5" fontWeight={800} fill={C.black}>
              {pct(l.rate)}
            </text>
            <text x={cx} y={mid + 7} textAnchor="middle" fontSize="9.5" fill={C.black}>
              2025: {pct(l.rate25)}
            </text>
            {l.days != null && (
              <>
                <Clock x={cx - 22} y={mid + 12} />
                <text x={cx - 11} y={mid + 19.5} fontSize="9.5" fill={C.black}>
                  {Math.round(l.days)} days
                </text>
              </>
            )}
          </g>
        );
      })}
      {stages.map((s, i) => {
        const g = geo[i];
        const cx = g.x + bw / 2;
        return (
          <g key={s.label}>
            <text x={cx} y={18} textAnchor="middle" fontSize="16" fontWeight={800} fill={C.black}>
              {s.base}
            </text>
            <rect x={g.x} y={g.y} width={bw} height={g.h} fill={s.cash ? C.sienna : C.slate} />
            <text x={cx} y={yName} textAnchor="middle" fontSize="10.5" fontWeight={700} fill={C.black}>
              {s.label}
            </text>
            <text x={cx} y={y25} textAnchor="middle" fontSize="10.5" fill={C.black}>
              {s.y25}
            </text>
            <text x={cx} y={yStr} textAnchor="middle" fontSize="10.5" fill={C.black}>
              {s.str}
            </text>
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

function Bridge({ steps, width = 518, height = 152 }: { steps: Step[]; width?: number; height?: number }) {
  const pad = { l: 2, r: 2, t: 16, b: 46 };
  const max = Math.max(...steps.filter((s) => s.kind === 'total').map((s) => s.value)) * 1.04;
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
    { label: 'Fix the funnel', kind: 'base' as const },
    { label: 'Scale what works', kind: 'stretch' as const },
  ];
  const y0 = y(0);
  return (
    <svg width={width} height={height} role="img" aria-label="Bridge from 2025 pre-festival cash to the base and stretch targets">
      <line x1={pad.l} x2={width - pad.r} y1={y0} y2={y0} stroke={C.line} />
      {bars.map((b, i) => (
        <g key={i}>
          {i < bars.length - 1 && <line x1={b.x + bw} x2={bars[i + 1].x} y1={y(b.level)} y2={y(b.level)} stroke={C.slateT} strokeDasharray="2 2" />}
          <rect x={b.x} y={b.top} width={bw} height={Math.max(2, b.bottom - b.top)} fill={b.kind === 'total' ? C.slate : b.kind === 'base' ? C.sienna : C.siennaT} />
          <text x={b.cx} y={b.top - 4} textAnchor="middle" fontSize={b.kind === 'total' ? 11 : 10} fontWeight={b.kind === 'total' ? 800 : 600} fill={C.black}>
            {b.kind === 'total' ? RL(b.value) : `+${L(b.value)}`}
          </text>
          {wrapWords(b.label, 8).map((ln, k) => (
            <text key={k} x={b.cx} y={y0 + 12 + k * 10.5} textAnchor="middle" fontSize="9" fontWeight={b.kind === 'total' ? 700 : 500} fill={C.black}>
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
        const yb = y0 + 32;
        return (
          <g key={g.label}>
            <path d={`M${x0},${yb - 4} V${yb} H${x1} V${yb - 4}`} fill="none" stroke={C.black} strokeWidth={0.8} />
            <text x={(x0 + x1) / 2} y={yb + 12} textAnchor="middle" fontSize="10" fontWeight={700} fill={C.black}>
              {g.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function PayTimeline({ nodes, width = 518 }: { nodes: { t: string; lines: string[]; hot?: boolean }[]; width?: number }) {
  const x0 = 44;
  const x1 = width - 44;
  const step = (x1 - x0) / (nodes.length - 1);
  const ly = 25;
  return (
    <svg width={width} height={66} role="img" aria-label="How a signed deal becomes cash before opening">
      <line x1={x0} x2={x1} y1={ly} y2={ly} stroke={C.slateT} strokeWidth={3} strokeLinecap="round" />
      {nodes.map((n, i) => {
        const x = x0 + i * step;
        return (
          <g key={n.t}>
            <circle cx={x} cy={ly} r={6} fill={n.hot ? C.sienna : C.slate} stroke={C.white} strokeWidth={2} />
            <text x={x} y={11} textAnchor="middle" fontSize="10.5" fontWeight={700} fill={C.black}>
              {n.t}
            </text>
            {n.lines.map((ln, k) => (
              <text key={k} x={x} y={47 + k * 12} textAnchor="middle" fontSize="10" fill={C.black}>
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
/** One coin per ₹1 of risk-adjusted cash returned for each ₹1 invested; a partial coin shows the fraction. */
function CoinChart({ rows, width = 352 }: { rows: { id: StrategyId; rank: number; race: number; decision: Decision }[]; width?: number }) {
  const labelW = 130;
  const d = 18;
  const step = 21;
  const rowH = 37;
  const r = d / 2;
  return (
    <svg width={width} height={rows.length * rowH} role="img" aria-label="Risk-adjusted cash returned per rupee invested, by initiative">
      {rows.map((row, i) => {
        const cy = i * rowH + rowH / 2;
        const full = Math.floor(row.race + 1e-9);
        const part = row.race - full;
        const coins: number[] = Array.from({ length: full }, () => 1);
        if (part > 0.02) coins.push(part);
        const fill = DEC_FILL[row.decision];
        const ink = row.decision === 'cut' ? C.black : C.white;
        return (
          <g key={row.id}>
            <rect x={0} y={cy - 9} width={18} height={18} fill={fill} />
            <text x={9} y={cy + 4} textAnchor="middle" fontSize="10.5" fontWeight={800} fill={ink}>
              {row.rank}
            </text>
            <text x={25} y={cy + 4} fontSize="10.5" fontWeight={600} fill={C.black}>
              {SHORT[row.id]}
            </text>
            {coins.map((f, k) => {
              const cx = labelW + r + k * step;
              if (f >= 1)
                return (
                  <g key={k}>
                    <circle cx={cx} cy={cy} r={r} fill={fill} />
                    <circle cx={cx} cy={cy} r={r - 3} fill="none" stroke={ink} strokeOpacity={0.45} strokeWidth={0.8} />
                    <text x={cx} y={cy + 3.5} textAnchor="middle" fontSize="9.5" fontWeight={800} fill={ink}>
                      ₹
                    </text>
                  </g>
                );
              const ang = f * 2 * Math.PI;
              return (
                <g key={k}>
                  <circle cx={cx} cy={cy} r={r} fill={C.white} stroke={fill} strokeWidth={1.4} />
                  <path d={`M${cx},${cy} L${cx},${cy - r} A${r},${r} 0 ${f > 0.5 ? 1 : 0} 1 ${cx + r * Math.sin(ang)},${cy - r * Math.cos(ang)} Z`} fill={fill} />
                </g>
              );
            })}
            <text x={labelW + coins.length * step + 4} y={cy + 4} fontSize="12" fontWeight={800} fill={C.black}>
              ₹{row.race.toFixed(1)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

interface Phase {
  from: number;
  to: number;
  kind: 'test' | 'run';
}
interface Road {
  id: StrategyId;
  rank: number;
  phases: Phase[];
  gates: number[];
  stop?: number;
}

/** Weeks before opening: a light test phase, a solid run phase, diamond gates and a cross where a channel stops. */
function Roadmap({ rows, width = 424 }: { rows: Road[]; width?: number }) {
  const labelW = 120;
  const pr = 8;
  const top = 24;
  const rowH = 29;
  const x = (w: number) => labelW + ((w + 12) / 12) * (width - labelW - pr);
  const axisY = top + rows.length * rowH + 14;
  const h = axisY + 3;
  const ticks = [-12, -10, -8, -6, -4, -2, 0];
  const legend: { w: number; node: ReactNode; label: string }[] = [
    { w: 46, node: <rect x={0} y={-5} width={16} height={9} fill={C.siennaT} />, label: 'Test' },
    { w: 46, node: <rect x={0} y={-5} width={16} height={9} fill={C.slate} />, label: 'Run' },
    { w: 46, node: <path d="M6,-6 L12,0 L6,6 L0,0 Z" fill={C.white} stroke={C.black} strokeWidth={1.3} />, label: 'Gate' },
    { w: 50, node: <path d="M1,-4 L9,4 M9,-4 L1,4" stroke={C.black} strokeWidth={2} strokeLinecap="round" />, label: 'Stop' },
  ];
  let lx = labelW;
  return (
    <svg width={width} height={h} role="img" aria-label="Execution roadmap in weeks before opening">
      {legend.map((l) => {
        const gx = lx;
        lx += l.w + 10;
        return (
          <g key={l.label} transform={`translate(${gx},8)`}>
            {l.node}
            <text x={l.label === 'Gate' ? 17 : 21} y={3.5} fontSize="10" fontWeight={600} fill={C.black}>
              {l.label}
            </text>
          </g>
        );
      })}
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={top - 4} y2={axisY - 12} stroke={t === 0 ? C.black : C.line} strokeWidth={t === 0 ? 1.4 : 1} />
          <text x={x(t)} y={axisY} textAnchor={t === 0 ? 'end' : 'middle'} fontSize="9.5" fontWeight={t === 0 ? 700 : 500} fill={C.black}>
            {t === 0 ? 'Open' : `${-t}`}
          </text>
        </g>
      ))}
      <text x={0} y={axisY} fontSize="9.5" fontWeight={600} fill={C.black}>
        Weeks out
      </text>
      {rows.map((r, i) => {
        const cy = top + i * rowH + rowH / 2;
        const start = Math.min(...r.phases.map((p) => p.from));
        const end = Math.max(...r.phases.map((p) => p.to));
        const fill = DEC_FILL[r.id === 'S4' ? 'test' : r.id === 'S5' ? 'cut' : 'fund'];
        return (
          <g key={r.id}>
            <defs>
              <clipPath id={`road-${r.id}`}>
                <rect x={x(start)} y={cy - 6} width={x(end) - x(start)} height={12} rx={6} />
              </clipPath>
            </defs>
            <rect x={0} y={cy - 9} width={18} height={18} fill={fill} />
            <text x={9} y={cy + 4} textAnchor="middle" fontSize="10.5" fontWeight={800} fill={r.id === 'S5' ? C.black : C.white}>
              {r.rank}
            </text>
            <text x={25} y={cy + 4} fontSize="10.5" fontWeight={600} fill={C.black}>
              {SHORT[r.id]}
            </text>
            <g clipPath={`url(#road-${r.id})`}>
              {r.phases.map((p, k) => (
                <rect key={k} x={x(p.from)} y={cy - 6} width={x(p.to) - x(p.from)} height={12} fill={p.kind === 'test' ? C.siennaT : C.slate} />
              ))}
            </g>
            {r.gates.map((g) => (
              <path key={g} d={`M${x(g)},${cy - 7} L${x(g) + 7},${cy} L${x(g)},${cy + 7} L${x(g) - 7},${cy} Z`} fill={C.white} stroke={C.black} strokeWidth={1.3} strokeLinejoin="round" />
            ))}
            {r.stop != null && (
              <path d={`M${x(r.stop) - 4},${cy - 4} L${x(r.stop) + 4},${cy + 4} M${x(r.stop) + 4},${cy - 4} L${x(r.stop) - 4},${cy + 4}`} stroke={C.black} strokeWidth={2.2} strokeLinecap="round" />
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** Budget and team time as 100% bars; each numbered segment is one initiative, coloured by decision. */
function Allocation({ rows, width = 324 }: { rows: { label: string; total: string; parts: { key: string; rank?: number; value: number; text: string; decision: Decision | 'spare' }[] }[]; width?: number }) {
  const barH = 40;
  const gap = 18;
  const head = 16;
  const blockH = head + barH;
  const fillOf = (d: Decision | 'spare') => (d === 'spare' ? C.white : DEC_FILL[d]);
  const inkOf = (d: Decision | 'spare') => (d === 'fund' || d === 'test' ? C.white : C.black);
  return (
    <svg width={width} height={rows.length * blockH + (rows.length - 1) * gap} role="img" aria-label="Budget and team time by initiative">
      {rows.map((row, ri) => {
        const y0 = ri * (blockH + gap);
        const total = sum(row.parts.map((p) => p.value));
        let x0 = 0;
        const n = row.parts.length;
        return (
          <g key={row.label}>
            <text x={0} y={y0 + 10} fontSize="10.5" fontWeight={700} fill={C.black}>
              {row.label}
            </text>
            <text x={width} y={y0 + 10} textAnchor="end" fontSize="10.5" fontWeight={800} fill={C.black}>
              {row.total}
            </text>
            <defs>
              <clipPath id={`alloc-${ri}`}>
                <rect x={0} y={y0 + head} width={width} height={barH} rx={10} />
              </clipPath>
            </defs>
            <g clipPath={`url(#alloc-${ri})`}>
              {row.parts.map((p, k) => {
                const w = (p.value / total) * width;
                const x = x0;
                x0 += w;
                const cx = x + w / 2;
                return (
                  <g key={p.key}>
                    <rect x={x} y={y0 + head} width={w - (k < n - 1 ? 2 : 0)} height={barH} fill={fillOf(p.decision)} />
                    {p.rank != null && (
                      <text x={cx} y={y0 + head + 17} textAnchor="middle" fontSize="11" fontWeight={800} fill={inkOf(p.decision)}>
                        {p.rank}
                      </text>
                    )}
                    <text x={cx} y={y0 + head + (p.rank != null ? 31 : 24)} textAnchor="middle" fontSize="9.5" fontWeight={p.rank != null ? 500 : 700} fill={inkOf(p.decision)}>
                      {p.text}
                    </text>
                  </g>
                );
              })}
            </g>
          </g>
        );
      })}
    </svg>
  );
}

// ---- slide 3 graphics -------------------------------------------------------------------
function Tornado({ items, base, width = 352 }: { items: { label: string; lo: number; hi: number }[]; base: number; width?: number }) {
  const labelW = 150;
  const valW = 34;
  const rowH = 25;
  const top = 18;
  const span = Math.max(...items.map((i) => Math.max(base - i.lo, i.hi - base))) * 1.02;
  const half = (width - labelW - 2 * valW) / 2;
  const mid = labelW + valW + half;
  const x = (v: number) => mid + ((v - base) / span) * half;
  const h = top + items.length * rowH;
  return (
    <svg width={width} height={h} role="img" aria-label="Change in base-case cash when one input moves">
      <text x={mid - 6} y={10} textAnchor="end" fontSize="9.5" fontWeight={600} fill={C.black}>
        Input down
      </text>
      <text x={mid + 6} y={10} fontSize="9.5" fontWeight={600} fill={C.black}>
        Input up
      </text>
      {items.map((it, i) => {
        const y = top + i * rowH;
        return (
          <g key={it.label}>
            <text x={0} y={y + 12} fontSize="10" fill={C.black}>
              {it.label}
            </text>
            <rect x={x(it.lo)} y={y + 2} width={mid - x(it.lo)} height={13} fill={C.slateT} />
            <rect x={mid} y={y + 2} width={x(it.hi) - mid} height={13} fill={C.slate} />
            <text x={x(it.lo) - 4} y={y + 12.5} textAnchor="end" fontSize="9.5" fontWeight={600} fill={C.black}>
              {RL(it.lo)}
            </text>
            <text x={x(it.hi) + 4} y={y + 12.5} fontSize="9.5" fontWeight={600} fill={C.black}>
              {RL(it.hi)}
            </text>
          </g>
        );
      })}
      <line x1={mid} x2={mid} y1={top - 2} y2={h} stroke={C.black} strokeWidth={1.2} />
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

function Replay({ lanes, fest, width = 404 }: { lanes: Lane[]; fest: string; width?: number }) {
  const pad = { l: 104, r: 6, t: 34, b: 17 };
  const rowH = 30;
  const height = pad.t + lanes.length * rowH + pad.b;
  const t0 = ms('2025-01-15');
  const t1 = ms(fest);
  const x = (d: string) => pad.l + ((ms(d) - t0) / (t1 - t0)) * (width - pad.l - pad.r);
  const months = ['2025-02-01', '2025-03-01', '2025-04-01'];
  return (
    <svg width={width} height={height} role="img" aria-label="When the stop rule would have fired for each cold campaign in 2025">
      <rect x={0} y={1} width={14} height={9} fill={C.slateT} />
      <text x={19} y={9.5} fontSize="9.5" fill={C.black}>
        Ran before the signal
      </text>
      <rect x={130} y={1} width={14} height={9} fill={C.sienna} />
      <text x={149} y={9.5} fontSize="9.5" fill={C.black}>
        Spend after the signal
      </text>
      {months.map((m) => (
        <g key={m}>
          <line x1={x(m)} x2={x(m)} y1={pad.t - 8} y2={height - pad.b} stroke={C.line} />
          <text x={x(m)} y={height - 4} textAnchor="middle" fontSize="9.5" fill={C.black}>
            {fmtDate(m)}
          </text>
        </g>
      ))}
      <line x1={x(fest)} x2={x(fest)} y1={pad.t - 14} y2={height - pad.b} stroke={C.black} strokeWidth={1.4} />
      <text x={x(fest) - 4} y={pad.t - 16} textAnchor="end" fontSize="9.5" fontWeight={700} fill={C.black}>
        Festival {fmtDate(fest)}
      </text>
      {lanes.map((l, i) => {
        const cy = pad.t + rowH * i + rowH / 2 + 2;
        return (
          <g key={l.name}>
            <text x={0} y={cy + 3.5} fontSize="10.5" fontWeight={600} fill={C.black}>
              {l.name}
            </text>
            <rect x={x(l.start)} y={cy - 7} width={Math.max(0, x(l.end) - x(l.start))} height={14} fill={C.slateT} />
            <rect x={x(l.stop)} y={cy - 7} width={Math.max(0, x(l.end) - x(l.stop))} height={14} fill={C.sienna} />
            <text x={x(l.stop) - 4} y={cy + 3.5} textAnchor="end" fontSize="9" fontWeight={600} fill={C.black}>
              Stop {fmtDate(l.stop)}
            </text>
            <text x={x(l.end) - 5} y={cy + 3.5} textAnchor="end" fontSize="9.5" fontWeight={800} fill={C.white}>
              {K(l.after)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ---- deck ------------------------------------------------------------------------------
export default function Deck({ print = false }: { print?: boolean }) {
  const st = BASELINE;
  const strategies = st.plan.strategies;
  const a = st.plan.assumptions;
  const th = st.plan.thresholds;
  const base: ModelResult = useMemo(() => runModel(strategies, scenarioFrom(strategies, 'base'), a), [strategies, a]);
  const stretch: ModelResult = useMemo(() => runModel(strategies, scenarioFrom(strategies, 'stretch'), a), [strategies, a]);

  // 2025 evidence, computed from the dataset as of the festival eve
  const ev = useMemo(() => {
    const s = buildSnapshot(BASELINE, '2025-04-11');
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
    const ind: Record<string, { won: number; value: number }> = {};
    for (const o of s.opps.filter((x) => x.isWon && x.supportType === 'cash')) {
      const r = (ind[o.industry] = ind[o.industry] ?? { won: 0, value: 0 });
      r.won++;
      r.value += o.confirmedValue;
    }
    const maxDeal = Math.max(...s.opps.filter((o) => o.isWon).map((o) => o.confirmedValue));
    // replay: first date each cold campaign crossed its stop line, and spend after that date
    const firstStop: Record<string, string> = {};
    for (let d = '2025-01-21'; d <= '2025-04-11'; d = addDays(d, 2)) {
      for (const c of campaignMetrics(buildSnapshot(BASELINE, d))) if (c.verdict === 'stop' && !firstStop[c.id] && c.strategyId === 'S5') firstStop[c.id] = d;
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
    const steps: Step[] = [{ label: '2025', value: prev, kind: 'total' }];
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
    steps.push({ label: 'Cash desk', value: d('S3') + d('S5'), kind: 'stretch' });
    steps.push({ label: 'Anchors', value: d('S4'), kind: 'stretch' });
    steps.push({ label: 'Stretch', value: S.cash, kind: 'total' });
    return steps;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, stretch, ev]);

  // sensitivity: base-case cash when one input moves, everything else held
  const sens = useMemo(() => {
    const sc0 = scenarioFrom(strategies, 'base');
    const cash = (sc: Scenario) => runModel(strategies, sc, a).totals.cash;
    const run = (label: string, name: string, fn: (sc: Scenario, sign: number) => void) => {
      const lo = structuredClone(sc0);
      fn(lo, -1);
      const hi = structuredClone(sc0);
      fn(hi, 1);
      return { label, name, lo: cash(lo), hi: cash(hi) };
    };
    const items = [
      run('Collection rate ±10 pts', 'the collection rate', (sc, g) => {
        for (const id of ['S1', 'S2', 'S4', 'S5'] as StrategyId[]) sc[id].collectRate = Math.min(1, sc[id].collectRate + 0.1 * g);
      }),
      run('Warm close rate ±10 pts', 'the warm close rate', (sc, g) => void (sc.S1.closeRate += 0.1 * g)),
      run('Warm deal size ±10%', 'the warm deal size', (sc, g) => void (sc.S1.avgDeal *= 1 + 0.1 * g)),
      run('Warm reply rate ±10 pts', 'the warm reply rate', (sc, g) => void (sc.S1.convRate = Math.min(1, sc.S1.convRate + 0.1 * g))),
      run('Inbound close rate ±10 pts', 'the inbound close rate', (sc, g) => void (sc.S2.closeRate = Math.min(1, sc.S2.closeRate + 0.1 * g))),
      run('Anchor close rate ±10 pts', 'the anchor close rate', (sc, g) => void (sc.S4.closeRate += 0.1 * g)),
      run('Anchor deal size ±10%', 'the anchor deal size', (sc, g) => void (sc.S4.avgDeal *= 1 + 0.1 * g)),
    ];
    return { base: cash(sc0), items: items.sort((x, y) => y.hi - y.lo - (x.hi - x.lo)).slice(0, 5) };
  }, [strategies, a]);

  const decision: Record<string, Decision> = { S1: 'fund', S2: 'fund', S3: 'fund', S4: 'test', S5: 'cut' };
  const DECISION_TXT: Record<string, string> = { double_down: 'Double down', scale: 'Scale', must_do: 'Fund', gated_test: 'Test with gate', deprioritize: 'Cut to one sprint' };
  const ranked = [...base.rows].sort((x, y) => x.rank - y.rank);
  const days = (i: number) => ev.f[i]?.avgDays ?? null;
  const cap = (t: string) => t[0].toUpperCase() + t.slice(1);

  const SEGMENTS: { key: string; label: string; why: string; fit: number; pri: [string, string] }[] = [
    { key: 'Food and beverage', label: 'Food and beverage', why: 'They want sampling and app orders from students.', fit: 4, pri: ['slate', 'Primary'] },
    { key: 'Mobility', label: 'Mobility and EV', why: 'They want ride and rental sign-ups from commuters.', fit: 4, pri: ['slate', 'Primary'] },
    { key: 'Consumer products', label: 'D2C consumer brands', why: 'They want product trials and creator content.', fit: 3, pri: ['slate', 'Primary'] },
    { key: 'Education', label: 'Edtech and careers', why: 'They want course leads and final-year hires.', fit: 3, pri: ['light', 'Secondary'] },
    { key: 'Media', label: 'Media and streaming', why: 'They want subscribers but sign the smallest deals.', fit: 2, pri: ['light', 'Secondary'] },
    { key: 'Fintech', label: 'Fintech and payments', why: 'They want first-time card and UPI users.', fit: 3, pri: ['sienna', 'Anchor test'] },
  ];

  const CARD: Record<StrategyId, { why: string; test: string; kpis: string }> = {
    S1: {
      why: 'Trusted referrers introduce brands, and we meet each one in 48 hours.',
      test: 'Pass if 15 intros produce 8 meetings by week 2.',
      kpis: 'Intro-to-meeting and close rates.',
    },
    S2: {
      why: 'Fixed-price packages replace custom proposals and reward upfront pay.',
      test: 'Pass if 10 qualified forms arrive in 14 days.',
      kpis: 'Weekly forms and upfront share.',
    },
    S3: {
      why: `We set vendor codes at proposal and collect ${pct(a.advancePct)} within ${a.advanceDueDays} days.`,
      test: `Pass if ${pct(th.advanceClearanceScale)} of the first 10 advances clear on time.`,
      kpis: 'On-time advances and days to cash.',
    },
    S4: {
      why: 'Brands bid for category exclusivity or the title slot, with a ₹4 lakh floor.',
      test: 'Continue only if 3 brands bid by 8 weeks out.',
      kpis: 'Bidders and signed letters of intent.',
    },
    S5: {
      why: 'We stop bulk email and run one LinkedIn sprint to 40 decision makers.',
      test: 'Continue only if 1 in 15 proposals signs.',
      kpis: 'Positive replies and opt-outs.',
    },
  };
  const EVID: Record<StrategyId, { q: number; t: string }> = {
    S1: { q: 4, t: `${ev.S1.signed} of ${ev.S1.proposals} warm proposals signed in 2025.` },
    S2: { q: 3, t: `${ev.S2.signed} of ${ev.S2.proposals} inbound proposals signed in 2025.` },
    S3: { q: 2, t: `${lakh(ev.col.overdue)} was unpaid on the 2025 festival eve.` },
    S4: { q: 1, t: `No 2025 deal exceeded ${lakh(ev.maxDeal)}.` },
    S5: { q: 1, t: `${ev.S5.signed} of ${ev.S5.proposals} cold proposals signed in 2025.` },
  };

  const lo = pct(th.stopMaxSignedRate);
  const hi = pct(th.scaleMinSignedRate);
  const RULE: Record<StrategyId, { risk: string; signal: string; scale: string; change: string; stop: string }> = {
    S1: {
      risk: 'The warm pool runs out at about 100 brands.',
      signal: 'Intro-to-meeting rate, checked weekly.',
      scale: `If ${hi} of proposals sign, move cold budget here and raise referral fees.`,
      change: `If ${lo}–${hi} sign, narrow referrers and send priced packages first.`,
      stop: `If under ${lo} of ${th.stopMinProposals} proposals sign, move the hours to inbound.`,
    },
    S2: {
      risk: 'Fixed prices undercharge large brands.',
      signal: 'Qualified forms per week.',
      scale: `If ${hi} of proposals sign, add ₹20K of promotion and a starter package.`,
      change: 'If under 5 forms arrive a week, test new package names and discounts.',
      stop: `If under ${lo} of ${th.stopMinProposals} proposals sign, keep the form passive.`,
    },
    S3: {
      risk: 'Strict terms slow brands with fixed procurement.',
      signal: 'Advances paid by the due date, checked daily.',
      scale: `If ${pct(th.advanceClearanceScale)} pay on time, offer the early-payment discount on balances.`,
      change: `If ${pct(th.advanceClearanceEscalate)}–${pct(th.advanceClearanceScale)} pay on time, run a daily call list for overdue invoices.`,
      stop: `Below ${pct(th.advanceClearanceEscalate)}, escalate to the brand’s sponsor and hold deliverables.`,
    },
    S4: {
      risk: 'Procurement delays push payment past the festival.',
      signal: 'Brands in the sealed bid by 8 weeks out.',
      scale: 'If one brand signs with an advance by 6 weeks out, open a second category.',
      change: 'If 3 brands bid but none signs by 6 weeks out, lower the floor to ₹3 lakh.',
      stop: 'If under 3 brands bid by 8 weeks out, release the categories to packages.',
    },
    S5: {
      risk: 'Opt-outs damage our sender reputation.',
      signal: 'Proposal-to-signed rate after the sprint.',
      scale: `We do not expect to scale; a second sprint needs ${th.scaleMinSigned} signed deals.`,
      change: 'If under 1 in 10 proposals signs, message partnership managers only.',
      stop: `If under ${lo} of ${th.stopMinProposals} proposals sign, stop and pass replies to the menu.`,
    },
  };

  const roadmap: Road[] = [
    { id: 'S1', rank: 1, phases: [{ from: -12, to: -10, kind: 'test' }, { from: -10, to: -4, kind: 'run' }], gates: [-10] },
    { id: 'S2', rank: 2, phases: [{ from: -11, to: -9, kind: 'test' }, { from: -9, to: -2, kind: 'run' }], gates: [-9] },
    { id: 'S3', rank: 3, phases: [{ from: -12, to: -8, kind: 'test' }, { from: -8, to: 0, kind: 'run' }], gates: [-8] },
    { id: 'S4', rank: 4, phases: [{ from: -12, to: -8, kind: 'test' }, { from: -8, to: -6, kind: 'run' }], gates: [-8, -6] },
    { id: 'S5', rank: 5, phases: [{ from: -10, to: -8, kind: 'test' }], gates: [-8], stop: -7 },
  ];

  const content = (
    <div className="slides">
      {/* ================================================================== 1 */}
      <Scaled print={print}>
        <Slide
          n={1}
          title="Sponsorship Ambition and Funnel Model"
          sub="A bottom-up funnel model sets a realistic base case and an ambitious stretch target for cash collected before the festival."
          rows="84px 199px 1fr"
        >
          <div className="tiles">
            {[
              { c: C.slateT, l: '2025 result', v: lakh(ev.k.cashPreFest), em: '', p: `It came from ${ev.k.signedCashCount} signed cash deals.` },
              { c: C.slate, l: 'Base case', v: lakh(B.cash), em: `${(B.cash / ev.k.cashPreFest).toFixed(1)}×`, p: `It needs ${Math.round(B.signed)} deals at ${lakh(B.contracted / B.signed, 2)} each.` },
              { c: C.sienna, l: 'Stretch target', v: lakh(S.cash), em: `${(S.cash / ev.k.cashPreFest).toFixed(1)}×`, p: `It needs ${Math.round(S.signed)} deals from the same five initiatives.` },
              { c: C.slate, l: 'Return on budget', v: `₹${(B.cash / B.budget).toFixed(1)}`, em: 'per ₹1', p: `It spends ${lakh(B.budget, 2)} of the ${lakh(a.totalBudget, 2)} budget.` },
            ].map((t) => (
              <div key={t.l} className="tile" style={{ '--c': t.c } as CSSProperties}>
                <div className="l">{t.l}</div>
                <div className="v">
                  {t.v}
                  {t.em && <em>{t.em}</em>}
                </div>
                <p>{t.p}</p>
              </div>
            ))}
          </div>

          <div className="row" style={{ gridTemplateColumns: '650px 1fr' }}>
            <Panel title="Sponsorship funnel">
              <Funnel
                stages={[
                  { label: 'Prospects', base: `${Math.round(B.prospects)}`, h: B.prospects, y25: `${ev.counts.prospects}`, str: `${Math.round(S.prospects)}` },
                  { label: 'Conversations', base: `${Math.round(B.conversations)}`, h: B.conversations, y25: `${ev.counts.conv}`, str: `${Math.round(S.conversations)}` },
                  { label: 'Proposals', base: `${Math.round(B.proposals)}`, h: B.proposals, y25: `${ev.counts.props}`, str: `${Math.round(S.proposals)}` },
                  { label: 'Signed deals', base: `${Math.round(B.signed)}`, h: B.signed, y25: `${ev.counts.signed}`, str: `${Math.round(S.signed)}` },
                  { label: 'Cash collected', base: RL(B.cash), h: B.signed * (B.blendedCollectRate ?? 0), y25: RL(ev.k.cashPreFest), str: RL(S.cash), cash: true },
                ]}
                links={[
                  { rate: B.conversations / B.prospects, rate25: ev.factors.conv, days: days(1) },
                  { rate: B.proposals / B.conversations, rate25: ev.factors.prop, days: days(2) },
                  { rate: B.signed / B.proposals, rate25: ev.factors.close, days: days(3) },
                  { rate: B.blendedCollectRate ?? 0, rate25: ev.factors.collect, days: days(4) },
                ]}
              />
            </Panel>
            <Panel title="Path from 2025 to the targets">
              <Bridge steps={bridge} />
            </Panel>
          </div>

          <div className="row" style={{ gridTemplateColumns: '650px 1fr' }}>
            <Panel title="Who we sell to">
              <table className="tb" style={{ tableLayout: 'fixed' }}>
                <thead>
                  <tr>
                    <th style={{ width: 310 }}>Segment and motivation</th>
                    <th className="n" style={{ width: 78 }}>2025 deals</th>
                    <th className="n" style={{ width: 70 }}>Avg deal</th>
                    <th className="c" style={{ width: 40 }}>Fit</th>
                    <th>Priority</th>
                  </tr>
                </thead>
                <tbody>
                  {SEGMENTS.map((g) => {
                    const r = ev.ind[g.key];
                    return (
                      <tr key={g.key}>
                        <td className="seg">
                          <b>{g.label}</b>
                          <span>{g.why}</span>
                        </td>
                        <td className="n">
                          <b>{r ? r.won : 'New'}</b>
                        </td>
                        <td className="n">
                          <b>{r && r.won ? K(r.value / r.won) : '–'}</b>
                        </td>
                        <td className="c">
                          <Harvey q={g.fit} />
                        </td>
                        <td>
                          <span className={`pill ${g.pri[0]}`}>{g.pri[1]}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Panel>
            <Panel title="Why the number holds">
              <div className="stats">
                <div className="stat">
                  <div className="v">
                    {ev.S1.signed + ev.S2.signed} of {ev.S1.proposals + ev.S2.proposals}
                  </div>
                  <p>Warm and inbound proposals signed in 2025.</p>
                </div>
                <div className="stat">
                  <div className="v">{lakh(ev.col.overdue)}</div>
                  <p>Signed cash was still unpaid on the festival eve.</p>
                </div>
                <div className="stat">
                  <div className="v">{Math.round(ev.propToSign)} days</div>
                  <p>Brands took this long to sign after a proposal.</p>
                </div>
              </div>
              <div className="sub">How a signed deal becomes cash</div>
              <PayTimeline
                nodes={[
                  { t: 'Proposal', lines: ['Vendor code', 'set up early'] },
                  { t: 'Signature', lines: ['Payment terms', 'in contract'] },
                  { t: 'Invoice', lines: ['Sent within', '24 hours'] },
                  { t: `${pct(a.advancePct)} advance`, lines: ['Due by', `day ${a.advanceDueDays}`] },
                  { t: 'Balance', lines: [`Due ${a.balanceDueDaysBeforeFest} days`, 'before opening'] },
                  { t: 'Festival', lines: ['Only cash in', 'the bank counts'], hot: true },
                ]}
              />
              <div className="sub">We pick brands that</div>
              <div className="chips">
                <span className="chip">Sell to students</span>
                <span className="chip">Based in Bengaluru</span>
                <span className="chip">Sign in 2 weeks</span>
                <span className="chip">Pay 50% upfront</span>
              </div>
            </Panel>
          </div>
        </Slide>
      </Scaled>

      {/* ================================================================== 2 */}
      <Scaled print={print}>
        <Slide
          n={2}
          title="Strategic Priorities and Resource Allocation"
          sub="Resources are concentrated on the three proven channels, while anchor sponsorships are gated and cold outbound is limited."
          rows="1fr 233px"
        >
          <div className="cards">
            {ranked.map((r) => {
              const s = sOf(r.id);
              const id = r.id as StrategyId;
              const dec = decision[id];
              return (
                <div key={id} className="card">
                  <div className={`top ${dec === 'cut' ? 'grey' : ''}`} style={{ background: DEC_FILL[dec] }}>
                    <span className="rk">{r.rank}</span>
                    <span className="dec">{DECISION_TXT[s.bet]}</span>
                  </div>
                  <h3 className="cx first">{s.name}</h3>
                  <p className="cx why">{CARD[id].why}</p>
                  <div className="cx cash">
                    <b>
                      {id === 'S3' ? '+' : ''}
                      {lakh(r.contribution)}
                    </b>
                    <span>Base case, {lakh(row(stretch, id).contribution)} at stretch</span>
                  </div>
                  <div className="cx res">
                    <span>
                      <b>{K(r.budget)}</b> budget
                    </span>
                    <span>
                      <b>{Math.round(r.hours)} h</b> team time
                    </span>
                  </div>
                  <div className="cx item rule">
                    <div className="lbl">Evidence</div>
                    <div className="txt">
                      <Harvey q={EVID[id].q} size={12} />
                      <span>{EVID[id].t}</span>
                    </div>
                  </div>
                  <div className="cx item">
                    <div className="lbl">First test</div>
                    <div className="txt">{CARD[id].test}</div>
                  </div>
                  <div className="cx item last">
                    <div className="lbl">KPIs</div>
                    <div className="txt">{CARD[id].kpis}</div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="row" style={{ gridTemplateColumns: '380px 452px 1fr' }}>
            <Panel title="Risk-adjusted cash back for every ₹1">
              <CoinChart rows={ranked.map((r) => ({ id: r.id as StrategyId, rank: r.rank, race: r.race ?? 0, decision: decision[r.id] }))} />
            </Panel>
            <Panel title="Execution roadmap">
              <Roadmap rows={roadmap} />
            </Panel>
            <Panel title="Where the budget and time go">
              <Allocation
                rows={[
                  { label: 'Budget', total: lakh(a.totalBudget, 2), parts: [
                          ...ranked.map((r) => ({ key: r.id, rank: r.rank, value: r.budget, text: K(r.budget), decision: decision[r.id] })),
                          { key: 'spare', value: a.totalBudget - B.budget, text: 'Spare', decision: 'spare' as const },
                        ] },
                  { label: 'Team time', total: `${a.teamHoursAvailable} hours`, parts: [
                          ...ranked.map((r) => ({ key: r.id, rank: r.rank, value: r.hours, text: `${Math.round(r.hours)}h`, decision: decision[r.id] })),
                          { key: 'spare', value: a.teamHoursAvailable - B.hours, text: 'Spare', decision: 'spare' as const },
                        ] },
                ]}
              />
              <div className="sub">Rejected</div>
              <div className="chips">
                <span className="chip x">Barter</span>
                <span className="chip x">Retainers</span>
                <span className="chip x">Revenue share</span>
              </div>
            </Panel>
          </div>
        </Slide>
      </Scaled>

      {/* ================================================================== 3 */}
      <Scaled print={print}>
        <Slide
          n={3}
          title="Performance Monitoring and Decision Rules"
          sub="Leading indicators and pre-agreed thresholds decide when to scale, change or stop each initiative, and are monitored daily."
          rows="1fr 58px 226px"
        >
          <Panel title="Early signals and decision rules">
            <table className="tb ctl" style={{ tableLayout: 'fixed' }}>
              <thead>
                <tr>
                  <th style={{ width: 168 }}>Initiative</th>
                  <th style={{ width: 168 }}>Biggest risk</th>
                  <th style={{ width: 150 }}>Early signal</th>
                  <th className="sc">
                    <span className="pill slate">
                      <Glyph kind="scale" />
                      Scale
                    </span>
                  </th>
                  <th className="ch">
                    <span className="pill sienna">
                      <Glyph kind="change" />
                      Change
                    </span>
                  </th>
                  <th className="st">
                    <span className="pill grey">
                      <Glyph kind="stop" />
                      Stop
                    </span>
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
                      </td>
                      <td>{RULE[id].risk}</td>
                      <td>{RULE[id].signal}</td>
                      <td className="sc">{RULE[id].scale}</td>
                      <td className="ch">{RULE[id].change}</td>
                      <td className="st">{RULE[id].stop}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>

          <div className="gauge">
            <div className="lab">Whole programme, 3 weeks before opening: projected cash against the base target</div>
            <div className="z z1">
              <b>Below {pct(th.coverageStop)}</b>
              <span>Freeze new prospecting and move every owner to collection.</span>
            </div>
            <div className="z z2">
              <b>
                {pct(th.coverageStop)}–100%
              </b>
              <span>Move owners from prospecting to collection.</span>
            </div>
            <div className="z z3">
              <b>100%+</b>
              <span>Open the stretch levers and a second anchor category.</span>
            </div>
          </div>

          <div className="row" style={{ gridTemplateColumns: '380px 432px 1fr' }}>
            <Panel title="What moves the result most">
              <Tornado items={sens.items} base={sens.base} />
              <Key points={[`${cap(sens.items[0].name)} and ${sens.items[1].name} matter most.`]} />
            </Panel>
            <Panel title="2025 replay of the stop rule">
              <Replay lanes={ev.lanes} fest="2025-04-12" />
              <Key points={[ev.S5.signed === 0 ? 'No cold campaign signed after its signal, so stopping cost nothing.' : `Cold campaigns signed only ${ev.S5.signed} deals in total.`]} />
            </Panel>
            <Panel title="How the command center acts">
              <div className="steps">
                {[
                  ['1', 'Measure', 'It recomputes every KPI after each edit.'],
                  ['2', 'Diagnose', 'It splits the gap into funnel drivers.'],
                  ['3', 'Decide', 'It queues each threshold crossing.'],
                  ['4', 'Execute', 'It applies stops and moves in one click.'],
                  ['AI', 'Analyst', 'It answers questions and drafts changes.'],
                ].map(([k, h, p]) => (
                  <div key={k} className={`step ${k === 'AI' ? 'ai' : ''}`}>
                    <span className="k">{k}</span>
                    <b>{h}</b>
                    <p>{p}</p>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </Slide>
      </Scaled>
    </div>
  );

  return content;
}
