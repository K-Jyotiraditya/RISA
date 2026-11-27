import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { store, useAppState } from '../store/store';
import { buildSnapshot } from '../engine/snapshot';
import { campaignMetrics, collections, funnel, kpis, spendToDate } from '../engine/metrics';
import { runModel, scenarioFrom, type ModelResult } from '../engine/model';
import { sum } from '../engine/format';
import { addDays, endOfDayMs, fmtDate, ms } from '../engine/time';

// Three-slide strategy deck in management-consulting format: tracker, action
// title, numbered exhibits with units, footnotes and a source line. Every figure
// is computed from the strategy model, the thresholds in force and the dataset.

const L = (n: number, d = 1) => (n / 1e5).toFixed(d).replace(/\.0$/, '');
const lakh = (n: number, d = 1) => `₹${L(n, d)} lakh`;
const pctTxt = (n: number) => `${Math.round(n * 100)}%`;

const C = {
  ink: '#232f34',
  slate: '#34454c',
  slate3: '#a8b5b9',
  sienna: '#bb7125',
  buffDark: '#d6b679',
  olive: '#6b7140',
  russet: '#793327',
  grid: '#e7e1d4',
  muted: '#6f7c80',
};

const SECTIONS = ['Ambition', 'Bets', 'Tracking'];

function Frame({ n, title, children, notes, source, name }: { n: number; title: string; children: ReactNode; notes: string[]; source: string; name?: string }) {
  return (
    <div className="slide mbb">
      <div className="mbb-top">
        <div className="mbb-tracker">
          {SECTIONS.map((s, i) => (
            <span key={s} className={i === n - 1 ? 'on' : ''}>
              {i + 1} {s}
            </span>
          ))}
        </div>
        {name && <div className="mbb-byline">CampusFest Bengaluru · Sponsorship strategy · {name}</div>}
      </div>
      <h1 className="mbb-title">{title}</h1>
      <div className="mbb-rule" />
      <div className="mbb-body">{children}</div>
      <div className="mbb-foot">
        <div>
          {notes.map((t, i) => (
            <div key={i}>
              {i + 1}. {t}
            </div>
          ))}
          <div>Source: {source}</div>
        </div>
        <div className="mbb-page">{n}</div>
      </div>
    </div>
  );
}

/** Keeps countdown tokens such as T-6w or T-21 from breaking at the hyphen. */
function keep(text: string): ReactNode {
  const parts = text.split(/(T-\d+w?)/);
  return parts.map((part, i) => (i % 2 ? <span key={i} style={{ whiteSpace: 'nowrap' }}>{part}</span> : part));
}

function Exhibit({ no, title, unit, children }: { no: number; title: string; unit?: string; children: ReactNode }) {
  return (
    <div className="mbb-exhibit">
      <div className="mbb-ex-title">
        <span className="mbb-ex-no">Exhibit {no}</span> {title}
      </div>
      {unit && <div className="mbb-unit">{unit}</div>}
      {children}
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

// ---- exhibits ---------------------------------------------------------------------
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

function Bridge({ steps, width = 700, height = 445 }: { steps: Step[]; width?: number; height?: number }) {
  const pad = { l: 8, r: 8, t: 22, b: 92 };
  const max = Math.max(...steps.filter((s) => s.kind === 'total').map((s) => s.value)) * 1.08;
  const slot = (width - pad.l - pad.r) / steps.length;
  const bw = Math.min(34, slot * 0.62);
  const y = (v: number) => pad.t + (1 - v / max) * (height - pad.t - pad.b);
  let run = 0;
  const bars = steps.map((s, i) => {
    const x = pad.l + i * slot + (slot - bw) / 2;
    const lo = s.kind === 'total' ? 0 : run;
    const hi = s.kind === 'total' ? s.value : run + s.value;
    run = hi;
    return { ...s, x, top: y(hi), bottom: y(lo), cx: x + bw / 2, level: hi };
  });
  const groups: { label: string; kind: Step['kind']; color: string }[] = [
    { label: 'Base case: fix the funnel', kind: 'base', color: C.sienna },
    { label: 'Stretch levers', kind: 'stretch', color: '#9a7a3a' },
  ];
  return (
    <svg width={width} height={height} role="img" aria-label="Bridge from 2025 pre-festival cash to the base and stretch targets">
      <line x1={pad.l} x2={width - pad.r} y1={y(0)} y2={y(0)} stroke={C.slate3} />
      {bars.map((b, i) => (
        <g key={i}>
          {i < bars.length - 1 && <line x1={b.x + bw} x2={bars[i + 1].x} y1={y(b.level)} y2={y(b.level)} stroke={C.slate3} strokeDasharray="2 2" />}
          <rect x={b.x} y={b.top} width={bw} height={Math.max(1, b.bottom - b.top)} fill={b.kind === 'total' ? C.slate : b.kind === 'base' ? C.sienna : C.buffDark} />
          <text x={b.cx} y={b.top - 6} textAnchor="middle" fontSize="11" fontWeight={b.kind === 'total' ? 700 : 400} fill={C.ink}>
            {b.kind === 'total' ? L(b.value) : `+${L(b.value)}`}
          </text>
          {wrapWords(b.label).map((ln, k) => (
            <text key={k} x={b.cx} y={y(0) + 14 + k * 11} textAnchor="middle" fontSize="9.5" fontWeight={b.kind === 'total' ? 700 : 400} fill={b.kind === 'total' ? C.ink : C.muted}>
              {ln}
            </text>
          ))}
        </g>
      ))}
      {groups.map((g) => {
        const idx = bars.map((b, i) => (b.kind === g.kind ? i : -1)).filter((i) => i >= 0);
        if (!idx.length) return null;
        const x0 = bars[idx[0]].x - 4;
        const x1 = bars[idx[idx.length - 1]].x + bw + 4;
        const yb = y(0) + 52;
        return (
          <g key={g.label}>
            <path d={`M${x0},${yb - 5} V${yb} H${x1} V${yb - 5}`} fill="none" stroke={C.slate3} />
            <text x={(x0 + x1) / 2} y={yb + 14} textAnchor="middle" fontSize="10" fontWeight={700} fill={g.color}>
              {g.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

interface Bubble {
  id: string;
  name: string;
  x: number;
  y: number;
  cost: number;
  decision: 'fund' | 'test' | 'cut';
}

function Matrix({ items, width = 440, height = 330 }: { items: Bubble[]; width?: number; height?: number }) {
  const pad = { l: 40, r: 16, t: 18, b: 40 };
  const ymax = Math.ceil(Math.max(...items.map((i) => i.y)) / 4e5) * 4e5 + 2e5;
  const x = (v: number) => pad.l + ((v - 0.2) / 0.75) * (width - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / ymax) * (height - pad.t - pad.b);
  const maxCost = Math.max(...items.map((i) => i.cost));
  const r = (c: number) => 6 + 16 * Math.sqrt(c / maxCost);
  const fill = { fund: C.slate, test: C.sienna, cut: C.slate3 } as const;
  const step = ymax > 12e5 ? 4e5 : 2e5;
  const ticks: number[] = [];
  for (let t = 0; t < ymax; t += step) ticks.push(t);
  return (
    <svg width={width} height={height} role="img" aria-label="Initiatives by strength of evidence and pre-festival cash contribution">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke={C.grid} />
          <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize="9.5" fill={C.muted}>
            {L(t, 0)}
          </text>
        </g>
      ))}
      <line x1={x(0.5)} x2={x(0.5)} y1={pad.t} y2={y(0)} stroke={C.slate3} strokeDasharray="3 3" />
      <line x1={pad.l} x2={width - pad.r} y1={y(0)} y2={y(0)} stroke={C.slate3} />
      {[0.25, 0.5, 0.75].map((t) => (
        <text key={t} x={x(t)} y={y(0) + 13} textAnchor="middle" fontSize="9.5" fill={C.muted}>
          {t.toFixed(2)}
        </text>
      ))}
      <text x={(pad.l + width - pad.r) / 2} y={height - 6} textAnchor="middle" fontSize="10" fill={C.ink}>
        Strength of evidence in 2025 data (confidence weight)
      </text>
      <text x={x(0.22)} y={pad.t - 6} fontSize="9.5" fill={C.muted}>
        Weak evidence
      </text>
      <text x={x(0.93)} y={pad.t - 6} textAnchor="end" fontSize="9.5" fill={C.muted}>
        Strong evidence
      </text>
      {items.map((b) => {
        const rr = r(b.cost);
        const left = x(b.x) > width - 150;
        const tx = left ? x(b.x) - rr - 5 : x(b.x) + rr + 5;
        return (
          <g key={b.id}>
            <circle cx={x(b.x)} cy={y(b.y)} r={rr} fill={fill[b.decision]} fillOpacity={0.9} stroke="#fff" strokeWidth={1.5} />
            <text x={tx} y={y(b.y) + 1} textAnchor={left ? 'end' : 'start'} fontSize="10.5" fontWeight={700} fill={C.ink}>
              {b.name}
            </text>
            <text x={tx} y={y(b.y) + 13} textAnchor={left ? 'end' : 'start'} fontSize="9.5" fill={C.muted}>
              {lakh(b.y)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

interface Part {
  id: string;
  name: string;
  value: number;
  decision: 'fund' | 'test' | 'cut' | 'spare';
}

function Allocation({ rows, width = 440 }: { rows: { label: string; total: number; unit: (n: number) => string; parts: Part[] }[]; width?: number }) {
  const labelW = 86;
  const barW = width - labelW;
  const fill = { fund: C.slate, test: C.sienna, cut: C.slate3, spare: '#efe6d3' } as const;
  return (
    <svg width={width} height={rows.length * 36 + 2} role="img" aria-label="Budget and team hours by initiative">
      {rows.map((r, ri) => {
        let x0 = labelW;
        const y0 = ri * 36 + 2;
        return (
          <g key={r.label}>
            <text x={0} y={y0 + 12} fontSize="10.5" fontWeight={700} fill={C.ink}>
              {r.label}
            </text>
            <text x={0} y={y0 + 25} fontSize="9.5" fill={C.muted}>
              of {r.unit(r.total)}
            </text>
            {r.parts.map((part) => {
              const w = (part.value / r.total) * barW;
              const x = x0;
              x0 += w;
              const dark = part.decision === 'fund' || part.decision === 'test';
              return (
                <g key={part.id}>
                  <rect x={x} y={y0} width={Math.max(0, w - 2)} height={26} fill={fill[part.decision]} />
                  {w > 30 && (
                    <>
                      <text x={x + 4} y={y0 + 12} fontSize="9" fontWeight={700} fill={dark ? '#fff' : C.ink}>
                        {part.name}
                      </text>
                      <text x={x + 4} y={y0 + 23} fontSize="9" fill={dark ? '#fff' : C.ink}>
                        {r.unit(part.value)}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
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

function Timeline({ lanes, fest, width = 440, height = 168 }: { lanes: Lane[]; fest: string; width?: number; height?: number }) {
  const pad = { l: 104, r: 12, t: 28, b: 22 };
  const t0 = ms('2025-01-15');
  const t1 = ms(fest);
  const x = (d: string) => pad.l + ((ms(d) - t0) / (t1 - t0)) * (width - pad.l - pad.r);
  const rowH = (height - pad.t - pad.b) / Math.max(1, lanes.length);
  const months = ['2025-02-01', '2025-03-01', '2025-04-01'];
  return (
    <svg width={width} height={height} role="img" aria-label="When the stop rule would have fired for each cold channel">
      {months.map((m) => (
        <g key={m}>
          <line x1={x(m)} x2={x(m)} y1={pad.t - 6} y2={height - pad.b} stroke={C.grid} />
          <text x={x(m)} y={height - 6} textAnchor="middle" fontSize="9.5" fill={C.muted}>
            {fmtDate(m)}
          </text>
        </g>
      ))}
      <line x1={x(fest)} x2={x(fest)} y1={pad.t - 14} y2={height - pad.b} stroke={C.ink} strokeWidth={1.5} />
      <text x={x(fest) - 4} y={pad.t - 16} textAnchor="end" fontSize="9.5" fontWeight={700} fill={C.ink}>
        Festival opens 12 Apr
      </text>
      {lanes.map((l, i) => {
        const cy = pad.t + rowH * i + rowH / 2 + 4;
        return (
          <g key={l.name}>
            <text x={pad.l - 8} y={cy + 3.5} textAnchor="end" fontSize="10.5" fill={C.ink}>
              {l.name}
            </text>
            <rect x={x(l.start)} y={cy - 5} width={Math.max(0, x(l.stop) - x(l.start))} height={10} fill={C.slate3} />
            <rect x={x(l.stop)} y={cy - 5} width={Math.max(0, x(l.end) - x(l.stop))} height={10} fill={C.russet} fillOpacity={0.85} />
            <text x={x(l.stop) - 3} y={cy - 9} textAnchor="end" fontSize="9.5" fill={C.ink}>
              Stop signal {fmtDate(l.stop)}
            </text>
            <text x={x(l.end) - 4} y={cy + 3.5} textAnchor="end" fontSize="9.5" fill="#fff" fontWeight={700}>
              ₹{Math.round(l.after / 1000)}K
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
    const byInd: Record<string, { n: number; v: number }> = {};
    for (const o of s.opps.filter((x) => x.isWon)) {
      byInd[o.industry] = byInd[o.industry] ?? { n: 0, v: 0 };
      byInd[o.industry].n++;
      byInd[o.industry].v += o.confirmedValue;
    }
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
    return { k, col, f, factors, S1: agg('S1'), S2: agg('S2'), S5: agg('S5'), byInd, lanes, propToSign: f[3].avgDays ?? 0 };
  }, []);

  const B = base.totals;
  const S = stretch.totals;
  const row = (m: ModelResult, id: string) => m.rows.find((r) => r.id === id)!;
  const sOf = (id: string) => strategies.find((x) => x.id === id)!;
  const tg = st.plan.targets;

  // Exhibit 1: 2025 -> base by funnel factor (sequential substitution), base -> stretch by initiative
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
      ['prospects', 'Volume'],
      ['conv', 'Conversion'],
      ['prop', 'Proposals'],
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
    steps.push({ label: 'Base target', value: B.cash, kind: 'total' });
    const d = (id: string) => row(stretch, id).contribution - row(base, id).contribution;
    steps.push({ label: 'Warm network', value: d('S1'), kind: 'stretch' });
    steps.push({ label: 'Inbound', value: d('S2'), kind: 'stretch' });
    steps.push({ label: 'Collection desk', value: d('S3') + d('S5'), kind: 'stretch' });
    steps.push({ label: 'Anchors', value: d('S4'), kind: 'stretch' });
    steps.push({ label: 'Stretch target', value: S.cash, kind: 'total' });
    return steps;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, stretch, ev]);

  const fundBudget = sum(['S1', 'S2', 'S3'].map((id) => row(base, id).budget));
  const coldAfter = sum(ev.lanes.map((l) => l.after));
  const weeks = ev.lanes.map((l) => Math.round((ms('2025-04-12') - ms(l.stop)) / (7 * 86_400_000)));
  const decision: Record<string, Bubble['decision']> = { S1: 'fund', S2: 'fund', S3: 'fund', S4: 'test', S5: 'cut' };
  const DECISION_TXT: Record<string, string> = { double_down: 'Double down', scale: 'Scale', must_do: 'Fund', gated_test: 'Test with gate', deprioritize: 'Cut to one sprint' };
  const ranked = [...base.rows].sort((x, y) => x.rank - y.rank);
  const SHORT: Record<string, string> = { S1: 'Warm', S2: 'Inbound', S3: 'Desk', S4: 'Anchor', S5: 'Cold' };

  const WHAT: Record<string, { what: string; test: string }> = {
    S1: { what: 'Alumni, partner referrals and paid creator intros with a 48-hour meeting rule', test: '≥ 8 meetings from the first 15 intros by week 2' },
    S2: { what: 'Fixed-price sponsor menu (₹50K–₹3L), proposal in 48 hours, discount for full advance', test: '≥ 10 qualified form submissions in 14 days' },
    S3: { what: 'Vendor code at proposal, invoice in 24 hours, 50% advance in 15 days, balance at T-3', test: '≥ 70% of the first 10 advances paid in 15 days' },
    S4: { what: 'Sealed-bid category exclusivity and one title slot, floor ₹4L, 50% at LOI', test: '≥ 3 bidders by T-8w and 1 signed LOI by T-6w' },
    S5: { what: 'Stop bulk email; one 2-week LinkedIn sprint to 40 decision makers', test: '≥ 1 signed deal per 15 proposals' },
  };
  const RULE: Record<string, { lead: string; scale: string; change: string; stop: string }> = {
    S1: {
      lead: 'Intro-to-meeting rate',
      scale: `Proposal-to-signed ≥ ${pctTxt(th.scaleMinSignedRate)}, ≥ ${th.scaleMinSigned} deals, cash ≥ ${th.scaleMinCashRoi}× spend`,
      change: `${pctTxt(th.stopMaxSignedRate)}–${pctTxt(th.scaleMinSignedRate)} signed, or > ${pctTxt(th.iterateMaxStalledShare)} of deals stalled`,
      stop: `≥ ${th.stopMinProposals} proposals with < ${pctTxt(th.stopMaxSignedRate)} signed`,
    },
    S2: { lead: 'Qualified submissions per week', scale: 'Same rule as warm network', change: 'Fewer than 5 submissions a week', stop: `≥ ${th.stopMinProposals} proposals with < ${pctTxt(th.stopMaxSignedRate)} signed` },
    S3: { lead: 'Advances paid by the due date', scale: `${pctTxt(th.advanceClearanceScale)} or more paid on time`, change: `${pctTxt(th.advanceClearanceEscalate)}–${pctTxt(th.advanceClearanceScale)}, or any invoice > 7 days late`, stop: `Escalate to the sponsor below ${pctTxt(th.advanceClearanceEscalate)}` },
    S4: { lead: 'Brands in the sealed bid', scale: '1 LOI with advance by T-6w', change: '3 or more bidders, no LOI at T-6w', stop: 'Fewer than 3 bidders at T-8w' },
    S5: { lead: 'Proposal-to-signed rate', scale: 'Not expected', change: '< 1 signed per 10 proposals', stop: `≥ ${th.stopMinProposals} proposals with < ${pctTxt(th.stopMaxSignedRate)} signed, or ≥ ${th.stopMinTouches} touches with < ${pctTxt(th.stopMaxConvRate)} replying` },
  };

  const content = (
    <div className="slides">
      {/* ------------------------------------------------------------------ 1 */}
      <Scaled print={print}>
        <Frame
          n={1}
          name={name}
          title={`Moving effort to warm channels and fixing collection can raise pre-festival sponsorship cash from ${lakh(ev.k.cashPreFest)} to ${lakh(tg.cashBase, 0)}, with ${lakh(tg.cashStretch)} as the stretch target`}
          notes={[
            '2025 cash is simulated from payment terms because the dataset records confirmed value, not bank receipts; all cash is net of 2% TDS (Sec. 194C).',
            'Base and stretch come from a bottom-up funnel model of five initiatives; bridge steps are sequential substitutions and add up to the totals.',
            '~57 of India’s 131 unicorns are Bengaluru-based (Bengaluru Innovation Report 2026, KDEM and 3one4 Capital); Bengaluru Urban has 1,106 colleges (AISHE 2021-22).',
          ]}
          source="CampusFest 2025 sponsor dataset (synthetic; 180 brands, 58 opportunities, 15 Jan–20 Apr 2025); team analysis"
        >
          <div style={{ display: 'grid', gridTemplateColumns: '708px 1fr', gap: 28 }}>
            <Exhibit no={1} title="From the 2025 result to the base and stretch targets¹ ²" unit="Sponsorship cash received before festival opening, ₹ lakh">
              <Bridge steps={bridge} />
            </Exhibit>
            <div>
              <Exhibit no={2} title="Funnel behind the targets">
                <table className="mbb-table">
                  <thead>
                    <tr>
                      <th />
                      <th className="n">2025</th>
                      <th className="n">Base</th>
                      <th className="n">Stretch</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Prospect brands</td>
                      <td className="n">{ev.f[0].count}</td>
                      <td className="n">{B.prospects.toFixed(0)}</td>
                      <td className="n">{S.prospects.toFixed(0)}</td>
                    </tr>
                    <tr>
                      <td>Conversation rate</td>
                      <td className="n">{pctTxt(ev.factors.conv)}</td>
                      <td className="n">{pctTxt(B.conversations / B.prospects)}</td>
                      <td className="n">{pctTxt(S.conversations / S.prospects)}</td>
                    </tr>
                    <tr>
                      <td>Proposal rate</td>
                      <td className="n">{pctTxt(ev.factors.prop)}</td>
                      <td className="n">{pctTxt(B.proposals / B.conversations)}</td>
                      <td className="n">{pctTxt(S.proposals / S.conversations)}</td>
                    </tr>
                    <tr>
                      <td>Close rate, cash deals</td>
                      <td className="n">{pctTxt(ev.factors.close)}</td>
                      <td className="n">{pctTxt(B.signed / B.proposals)}</td>
                      <td className="n">{pctTxt(S.signed / S.proposals)}</td>
                    </tr>
                    <tr>
                      <td>Signed cash deals</td>
                      <td className="n">{ev.k.signedCashCount}</td>
                      <td className="n">{B.signed.toFixed(0)}</td>
                      <td className="n">{S.signed.toFixed(0)}</td>
                    </tr>
                    <tr>
                      <td>Average deal, ₹ lakh</td>
                      <td className="n">{L(ev.factors.deal, 2)}</td>
                      <td className="n">{L(B.contracted / B.signed, 2)}</td>
                      <td className="n">{L(S.contracted / S.signed, 2)}</td>
                    </tr>
                    <tr>
                      <td>Collected before festival</td>
                      <td className="n">{pctTxt(ev.factors.collect)}</td>
                      <td className="n">{pctTxt(B.blendedCollectRate ?? 0)}</td>
                      <td className="n">{pctTxt(S.blendedCollectRate ?? 0)}</td>
                    </tr>
                    <tr className="total">
                      <td>Cash before festival, ₹ lakh</td>
                      <td className="n">{L(ev.k.cashPreFest)}</td>
                      <td className="n">{L(B.cash)}</td>
                      <td className="n">{L(S.cash)}</td>
                    </tr>
                  </tbody>
                </table>
              </Exhibit>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18, marginTop: 14 }}>
                <div>
                  <div className="mbb-box-title">Why Bengaluru³</div>
                  <ul className="mbb-list">
                    <li>Densest base of D2C, fintech, mobility and edtech brands that pay for student reach</li>
                    <li>More colleges than any other Indian district</li>
                    <li>Founder-led brands sign about {Math.round(ev.propToSign)} days after the proposal</li>
                  </ul>
                </div>
                <div>
                  <div className="mbb-box-title">Sponsors we target</div>
                  <table className="mbb-table compact">
                    <tbody>
                      {[
                        ['Mobility', 'Mobility, EV'],
                        ['Food and beverage', 'Food, quick commerce'],
                        ['Consumer products', 'D2C lifestyle'],
                        ['Education', 'Edtech, careers'],
                      ].map(([key, lab]) => (
                        <tr key={key}>
                          <td>{lab}</td>
                          <td className="n">{ev.byInd[key] ? `₹${Math.round(ev.byInd[key].v / ev.byInd[key].n / 1000)}K` : '—'}</td>
                        </tr>
                      ))}
                      <tr>
                        <td>Fintech, payments</td>
                        <td className="n">New</td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="mbb-small">Average 2025 deal; each sponsor pays 50% within 15 days.</div>
                </div>
              </div>
            </div>
          </div>
        </Frame>
      </Scaled>

      {/* ------------------------------------------------------------------ 2 */}
      <Scaled print={print}>
        <Frame
          n={2}
          title={`Put ${pctTxt(fundBudget / B.budget)} of the ${lakh(B.budget, 2)} budget behind warm introductions, inbound packages and collection, test anchor sponsors against a hard gate, and cut cold outbound to one sprint`}
          notes={[
            `Risk-adjusted return = (cash contribution × confidence) ÷ (budget + team hours × ₹${a.hourCostInr}). Confidence is 0.85 where 2025 data shows the mechanism working and 0.30–0.35 where it shows failure or has no evidence.`,
            'Collection adds percentage points to every other initiative and is counted once; bubble area is proportional to budget plus team time.',
          ]}
          source="CampusFest 2025 sponsor dataset (synthetic); strategy funnel model; team analysis"
        >
          <div style={{ display: 'grid', gridTemplateColumns: '452px 1fr', gap: 28 }}>
            <Exhibit no={3} title="Initiatives by evidence and cash contribution²" unit="Pre-festival cash contribution in the base case, ₹ lakh">
              <Matrix
                height={440}
                items={strategies.map((s) => ({
                  id: s.id,
                  name: ({ S1: 'Warm network', S2: 'Inbound packages', S3: 'Collection desk', S4: 'Anchor sponsors', S5: 'Cold outbound' } as Record<string, string>)[s.id],
                  x: s.confidence,
                  y: row(base, s.id).contribution,
                  cost: row(base, s.id).cost,
                  decision: decision[s.id],
                }))}
              />
              <div className="mbb-legend">
                <span>
                  <i style={{ background: C.slate }} />
                  Fund
                </span>
                <span>
                  <i style={{ background: C.sienna }} />
                  Test with gate
                </span>
                <span>
                  <i style={{ background: C.slate3 }} />
                  Cut
                </span>
              </div>
            </Exhibit>
            <Exhibit no={4} title="Five initiatives, ranked by risk-adjusted return¹">
              <table className="mbb-table">
                <thead>
                  <tr>
                    <th style={{ width: 18 }}>#</th>
                    <th style={{ width: 236 }}>Initiative</th>
                    <th className="n" style={{ width: 76 }}>
                      Cash, ₹ lakh
                      <br />
                      base / stretch
                    </th>
                    <th className="n" style={{ width: 70 }}>
                      Budget ₹K,
                      <br />
                      hours
                    </th>
                    <th style={{ width: 150 }}>First test</th>
                    <th>Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.map((r) => {
                    const s = sOf(r.id);
                    return (
                      <tr key={s.id}>
                        <td className="n">{r.rank}</td>
                        <td>
                          <b>{s.name}</b>
                          <div className="mbb-sub">{WHAT[s.id].what}</div>
                        </td>
                        <td className="n">
                          {s.id === 'S3' ? '+' : ''}
                          {L(r.contribution)} / {L(row(stretch, s.id).contribution)}
                        </td>
                        <td className="n">
                          {Math.round(r.budget / 1000)}, {Math.round(r.hours)}
                        </td>
                        <td className="mbb-sub2">{keep(WHAT[s.id].test)}</td>
                        <td>
                          <b style={{ color: decision[s.id] === 'test' ? C.sienna : decision[s.id] === 'cut' ? C.russet : C.slate }}>{DECISION_TXT[s.bet]}</b>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="mbb-callout">
                <b>Evidence.</b> In 2025, warm and inbound proposals closed {ev.S1.signed + ev.S2.signed} of {ev.S1.proposals + ev.S2.proposals}, cold channels closed {ev.S5.signed} of {ev.S5.proposals}, and {lakh(ev.col.overdue)} of signed cash was still unpaid on the eve of the festival.
              </div>
              <div className="mbb-small" style={{ marginTop: 6 }}>
                <b>Not pursued:</b> in-kind barter ({lakh(ev.k.contractedInKind)} in 2025, no cash), pay-per-performance retainers and ticket revenue share (cash arrives after the festival).
              </div>
              <div style={{ marginTop: 10 }}>
                <Exhibit no={5} title="Budget and team time by initiative" unit="Base case against what is available, ₹ thousand and team hours">
                  <Allocation
                    width={706}
                    rows={[
                      {
                        label: 'Budget',
                        total: a.totalBudget,
                        unit: (n) => `₹${Math.round(n / 1000)}K`,
                        parts: [
                          ...ranked.map((r) => ({ id: r.id, name: SHORT[r.id], value: r.budget, decision: decision[r.id] })),
                          { id: 'spare', name: 'Reserve', value: a.totalBudget - B.budget, decision: 'spare' as const },
                        ],
                      },
                      {
                        label: 'Team hours',
                        total: a.teamHoursAvailable,
                        unit: (n) => `${Math.round(n)}h`,
                        parts: [
                          ...ranked.map((r) => ({ id: r.id, name: SHORT[r.id], value: r.hours, decision: decision[r.id] })),
                          { id: 'spare', name: 'Spare', value: a.teamHoursAvailable - B.hours, decision: 'spare' as const },
                        ],
                      },
                    ]}
                  />
                </Exhibit>
              </div>
            </Exhibit>
          </div>
        </Frame>
      </Scaled>

      {/* ------------------------------------------------------------------ 3 */}
      <Scaled print={print}>
        <Frame
          n={3}
          title={`Pre-set stop rules would have cut all three cold channels ${Math.min(...weeks)} to ${Math.max(...weeks)} weeks before the festival and saved ₹${Math.round(coldAfter / 1000)}K of spend; the same rules now run daily in the command center`}
          notes={[
            'Thresholds are set before launch and can be edited in the command center; T-8w and T-6w mean eight and six weeks before opening.',
            'Stop dates replay the 2025 data every two days against the rules in Exhibit 6; spend after the signal assumes committed spend accrues evenly across each campaign window.',
          ]}
          source="CampusFest 2025 sponsor dataset (synthetic); command-center replay; team analysis"
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 452px', gap: 28 }}>
            <Exhibit no={6} title="Leading indicator and decision rule for each initiative¹">
              <table className="mbb-table rules">
                <thead>
                  <tr>
                    <th style={{ width: 142 }}>Initiative</th>
                    <th style={{ width: 118 }}>Leading indicator</th>
                    <th style={{ color: C.olive }}>Scale if</th>
                    <th style={{ color: C.sienna }}>Change if</th>
                    <th style={{ color: C.russet }}>Stop if</th>
                  </tr>
                </thead>
                <tbody>
                  {strategies.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <b>{s.name}</b>
                      </td>
                      <td>{RULE[s.id].lead}</td>
                      <td>{keep(RULE[s.id].scale)}</td>
                      <td>{keep(RULE[s.id].change)}</td>
                      <td>{keep(RULE[s.id].stop)}</td>
                    </tr>
                  ))}
                  <tr className="total">
                    <td>Whole programme</td>
                    <td>Projected cash vs base target</td>
                    <td>100% or more at {keep('T-21')}: open the stretch levers</td>
                    <td>
                      {pctTxt(th.coverageStop)}–100%: move owners to collection
                    </td>
                    <td>Below {pctTxt(th.coverageStop)} at {keep('T-21')}: freeze new prospecting</td>
                  </tr>
                </tbody>
              </table>
            </Exhibit>
            <div>
              <Exhibit no={7} title="2025 replay: when the stop rule fires²" unit="Campaign window before (grey) and after (red) the signal; spend after the signal, ₹K">
                <Timeline lanes={ev.lanes} fest="2025-04-12" />
              </Exhibit>
              <div className="mbb-box-title" style={{ marginTop: 12 }}>
                How the command center applies the rules
              </div>
              <ol className="mbb-list numbered">
                <li>Recomputes every indicator from live data after each change, and for any past date</li>
                <li>Queues each threshold crossing with its evidence; one click applies the stop, budget move or tasks</li>
                <li>Analyst answers questions from the same data, cites its sources and drafts changes for approval</li>
              </ol>
            </div>
          </div>
          <div style={{ marginTop: 16 }}>
            <Exhibit no={8} title="Operating rhythm">
              <table className="mbb-table">
                <thead>
                  <tr>
                    <th style={{ width: 150 }}>Cadence</th>
                    <th style={{ width: 330 }}>What is reviewed</th>
                    <th style={{ width: 240 }}>Command-center view</th>
                    <th style={{ width: 200 }}>Owner</th>
                    <th>Typical decision</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <b>Daily</b>
                    </td>
                    <td>Overdue invoices and deals stalled more than {a.stallDays} days</td>
                    <td>Decision queue, collections</td>
                    <td>Deal desk and collections lead</td>
                    <td>Collection calls, final offers</td>
                  </tr>
                  <tr>
                    <td>
                      <b>Weekly, Monday</b>
                    </td>
                    <td>Projected cash against the base target, campaign verdicts</td>
                    <td>Measure, diagnosis, simulator</td>
                    <td>Partnerships lead</td>
                    <td>Move budget, scale or stop a campaign</td>
                  </tr>
                  <tr>
                    <td>
                      <b>Week 2 of each initiative</b>
                    </td>
                    <td>First-test result against its pass mark (Exhibit 4)</td>
                    <td>Campaign table, funnel by campaign</td>
                    <td>Initiative owner</td>
                    <td>Continue, change or stop the initiative</td>
                  </tr>
                  <tr>
                    <td>
                      <b>On demand</b>
                    </td>
                    <td>Ad-hoc questions and what-if scenarios</td>
                    <td>AI analyst over live data</td>
                    <td>Any team member</td>
                    <td>Drafted tasks and changes, applied after approval</td>
                  </tr>
                </tbody>
              </table>
            </Exhibit>
          </div>
        </Frame>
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
