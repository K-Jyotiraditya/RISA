import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { store, useAppState } from '../store/store';
import { buildSnapshot } from '../engine/snapshot';
import { campaignMetrics, collections, funnel, kpis } from '../engine/metrics';
import { runModel, scenarioFrom, type ModelResult } from '../engine/model';
import { inrC, pct, sum } from '../engine/format';
import { addDays, fmtDate } from '../engine/time';

const BET: Record<string, [string, string]> = {
  double_down: ['Double down', 'var(--good)'],
  scale: ['Scale', 'var(--good)'],
  must_do: ['Must-do', 'var(--accent)'],
  gated_test: ['Gated test', 'var(--warn)'],
  deprioritize: ['Deprioritize', 'var(--bad)'],
};

// Slide copy: plan statements (what we will do). Every number on the slides is
// computed from the strategy model, the thresholds in force, or the dataset.
const COPY: Record<string, { idea: string; timeline: string; test: string; kpis: string; risk: string; variable: string; signal: string; action: string }> = {
  S1: {
    idea: 'Alumni in brand roles, referrals from signed partners and paid creator intros (₹2.5K each); 48-hour meeting SLA and a pre-priced package with cash terms.',
    timeline: 'T-12w → T-4w, intros front-loaded',
    test: '15 intros in weeks 1–2 → ≥ 8 meetings and ≥ 4 proposals within 10 days',
    kpis: 'intro → meeting · proposal → signed',
    risk: 'Warm pool saturates near 100 brands; two owners carry it. Overlap with S2: one brand, one owner, one offer.',
    variable: 'Intro → meeting rate',
    signal: '≥ 8 meetings from the first 15 intros (week 2)',
    action: 'Scale: move S5 budget here, second alumni mixer. Stop: owners to S2 and the cash desk.',
  },
  S2: {
    idea: 'Public sponsor menu of four fixed packages (₹50K–₹3L), proposal within 48 hours of the form, 5% off for 100% advance.',
    timeline: 'Menu live T-11w → T-2w',
    test: '≥ 10 qualified submissions in 14 days; ≥ 40% pick a listed package',
    kpis: 'submissions/week · % paying full advance',
    risk: 'Fixed prices undersell big brands, so those route to S4. Volume depends on fest awareness.',
    variable: 'Qualified submissions per week',
    signal: '≥ 10 in the first 14 days',
    action: 'Scale: +₹20K promotion, ₹30K starter package. Change: A/B test the advance discount.',
  },
  S3: {
    idea: 'Vendor code and PO started at proposal stage; invoice within 24h of signing; 50% advance due in 15 days, balance due T-3; reminders D+7/D+12.',
    timeline: 'Day 1 → fest eve',
    test: 'First 10 signed deals: ≥ 70% of advances clear within 15 days',
    kpis: 'advance clearance · days invoice → cash',
    risk: 'Strict terms can slow signatures; the early-pay discount costs ~2% of advances. Multiplies every other idea.',
    variable: 'Advances cleared by due date',
    signal: '≥ 70% of the first 10 advances in 15 days',
    action: 'Escalate to the brand sponsor; hold stall placement until the advance clears; early-pay discount.',
  },
  S4: {
    idea: 'Sealed-bid exclusivity in four categories plus one title slot; floor ₹4L; 50% advance at LOI.',
    timeline: 'Pitch T-12w → T-8w; LOI gate T-6w',
    test: '≥ 3 brands bidding by T-8w and 1 signed LOI by T-6w, else stop',
    kpis: 'brands bidding · LOIs · advance by T-14',
    risk: 'Procurement pushes cash past the fest; exclusivity blocks 2–3 smaller deals in that category.',
    variable: 'LOI signed by T-6w',
    signal: '≥ 3 brands in the bid by T-8w',
    action: 'Stop: release categories to S1/S2 packages and move the budget to S1.',
  },
  S5: {
    idea: 'Stop bulk email. One 2-week LinkedIn sprint to 40 partnership decision makers; positive replies get the S2 menu.',
    timeline: 'Single sprint at T-10w',
    test: 'Continue only if ≥ 1 signed deal per 15 proposals',
    kpis: 'positive replies · proposal → signed · opt-outs',
    risk: 'Burns owner hours and sender reputation for little cash.',
    variable: 'Proposal → signed',
    signal: 'Positive replies in sprint week 1',
    action: 'Stop: pause sequences, move budget to S1/S2, hand replies to S2.',
  },
};

function Slide({ n, children, name }: { n: number; children: ReactNode; name: string }) {
  return (
    <div className="slide">
      {children}
      <div className="slide-foot">
        <span>CampusFest Bengaluru · Sponsorship growth strategy (Challenge B) · {name}</span>
        <span>Data: provided sponsor dataset (synthetic, 15 Jan–20 Apr 2025) · simulated layers and assumptions labelled · {n} / 3</span>
      </div>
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

const Tag = ({ k }: { k: 'data' | 'sim' | 'assump' | 'src' }) => <span className={`tag ${k === 'sim' ? 'sim' : k === 'assump' ? 'asm' : ''}`}>{k === 'src' ? 'sourced' : k}</span>;

export default function Strategy({ print = false }: { print?: boolean }) {
  const st = useAppState();
  const name = st.settings.candidateName;
  const strategies = st.plan.strategies;
  const a = st.plan.assumptions;
  const th = st.plan.thresholds;
  const base: ModelResult = useMemo(() => runModel(strategies, scenarioFrom(strategies, 'base'), a), [strategies, a]);
  const stretch: ModelResult = useMemo(() => runModel(strategies, scenarioFrom(strategies, 'stretch'), a), [strategies, a]);

  // evidence from the immutable baseline (provided dataset + simulated ledger) on fest eve
  const ev = useMemo(() => {
    const s = buildSnapshot(store.baseline, '2025-04-11');
    const f = funnel(s);
    const k = kpis(s);
    const col = collections(s);
    const cms = campaignMetrics(s);
    const by = (id: string) => cms.filter((c) => c.strategyId === id);
    const agg = (id: string) => ({ proposals: sum(by(id).map((c) => c.proposals)), signed: sum(by(id).map((c) => c.signed)), prospects: sum(by(id).map((c) => c.prospects)), touches: sum(by(id).map((c) => c.touches)), opps: sum(by(id).map((c) => c.opps)), optOuts: sum(by(id).map((c) => c.optOuts)) });
    const won = s.opps.filter((o) => o.isWon);
    const byInd: Record<string, { n: number; v: number }> = {};
    for (const o of won) {
      byInd[o.industry] = byInd[o.industry] ?? { n: 0, v: 0 };
      byInd[o.industry].n++;
      byInd[o.industry].v += o.confirmedValue;
    }
    const cashOpps = won.filter((o) => o.supportType === 'cash');
    // replay: first date each cold campaign crossed its Stop line (checked every 2 days)
    const firstStop: Record<string, string> = {};
    for (let d = '2025-01-21'; d <= '2025-04-11'; d = addDays(d, 2)) {
      const sn = buildSnapshot(store.baseline, d);
      for (const c of campaignMetrics(sn)) if (c.verdict === 'stop' && !firstStop[c.id] && c.strategyId === 'S5') firstStop[c.id] = d;
    }
    return {
      f,
      k,
      col,
      S1: agg('S1'),
      S2: agg('S2'),
      S5: agg('S5'),
      maxDeal: Math.max(...s.opps.map((o) => o.proposedValue)),
      byInd,
      avgCash: cashOpps.length ? sum(cashOpps.map((o) => o.confirmedValue)) / cashOpps.length : 0,
      emailTouches: cms.find((c) => c.id === 'SC01')?.touches ?? 0,
      firstStop,
      names: Object.fromEntries(s.campaigns.map((c) => [c.id, c.name])),
    };
  }, []);

  const B = base.totals;
  const S = stretch.totals;
  const row = (m: ModelResult, id: string) => m.rows.find((r) => r.id === id)!;
  const ranked = [...base.rows].sort((x, y) => x.rank - y.rank);
  const sOf = (id: string) => strategies.find((x) => x.id === id)!;
  const tg = st.plan.targets;
  const lc = ev.f;
  const cyc = [lc[1].avgDays, lc[2].avgDays, lc[3].avgDays, lc[4].avgDays].map((x) => x ?? 0);
  const cycTotal = sum(cyc);
  const lastRealization = ev.k.cashPreFest / ev.k.contractedCash;
  const evidence: Record<string, string> = {
    S1: `Data: ${ev.S1.signed} of ${ev.S1.proposals} warm proposals signed.`,
    S2: `Data: ${ev.S2.signed} of ${ev.S2.proposals} inbound proposals signed.`,
    S3: `Simulated 2025: ${pct(lastRealization)} of signed cash arrived before opening.`,
    S4: `Unproven: no deal above ${inrC(ev.maxDeal)} in the data.`,
    S5: `Data: ${ev.S5.signed} of ${ev.S5.proposals} cold proposals signed and held.`,
  };
  const scaleLine = `≥ ${pct(th.scaleMinSignedRate)} of proposals signed, ≥ ${th.scaleMinSigned} deals, cash ≥ ${th.scaleMinCashRoi}× spend`;
  const stopLine = `≥ ${th.stopMinProposals} proposals with < ${pct(th.stopMaxSignedRate)} signed`;
  const lines: Record<string, { scale: string; change: string; stop: string }> = {
    S1: { scale: scaleLine, change: `${pct(th.stopMaxSignedRate)}–${pct(th.scaleMinSignedRate)} signed, or > ${pct(th.iterateMaxStalledShare)} of open deals stalled ${a.stallDays}d`, stop: stopLine },
    S2: { scale: scaleLine, change: `< 5 qualified submissions/week, or ${pct(th.stopMaxSignedRate)}–${pct(th.scaleMinSignedRate)} signed`, stop: stopLine },
    S3: { scale: `Advance clearance ≥ ${pct(th.advanceClearanceScale)}`, change: `${pct(th.advanceClearanceEscalate)}–${pct(th.advanceClearanceScale)}, or any invoice > 7 days overdue`, stop: `Never stopped: < ${pct(th.advanceClearanceEscalate)} escalates` },
    S4: { scale: '1 LOI with advance by T-6w', change: '≥ 3 bidding but no LOI at T-6w', stop: '< 3 bidding at T-8w, or no LOI by T-6w' },
    S5: { scale: `${scaleLine} (not expected)`, change: 'Some signed, but < 1 per 10 proposals', stop: `${stopLine}, or ≥ ${th.stopMinTouches} touches with < ${pct(th.stopMaxConvRate)} conversation` },
  };
  const firstStops = Object.entries(ev.firstStop).sort((x, y) => x[1].localeCompare(y[1]));
  const daysBefore = (d: string) => Math.round((Date.parse('2025-04-12') - Date.parse(d)) / 86_400_000);

  const content = (
    <div className="slides">
      {/* ------------------------------------------------------------- SLIDE 1 */}
      <Scaled print={print}>
        <Slide n={1} name={name}>
          <h2>Slide 1 · How high can we aim?</h2>
          <h1>
            {inrC(tg.cashBase)} of sponsorship cash in the bank before the fest opens · {inrC(tg.cashStretch)} stretch
          </h1>
          <div className="kicker">
            <b>{name}</b> · CampusFest, Bengaluru · Challenge B. Only money received before opening (12 Apr, 10:00 IST), net of 2% TDS, counts. Signed is not collected.
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr 292px', gap: 22, marginTop: 14, flex: 1, minHeight: 0 }}>
            <div>
              <div className="box-label">Why Bengaluru</div>
              <ul style={{ margin: 0, paddingLeft: 15, fontSize: 11, lineHeight: 1.42 }}>
                <li>
                  <b>Sponsors:</b> ~57 of India's 131 unicorns (44%) are Bengaluru-based: D2C, fintech, mobility and edtech marketers within one metro <Tag k="src" />
                </li>
                <li>
                  <b>Audience:</b> Bengaluru Urban has more colleges than any Indian district (1,106, AISHE 2021-22) <Tag k="src" />
                </li>
                <li>
                  <b>Cash velocity:</b> founder/CMO-led brands sign in days; proposal → signed averages {cyc[2].toFixed(1)} days <Tag k="data" />. Mumbai's FMCG/BFSI budgets are bigger, but procurement lands cash after fest day <Tag k="assump" />
                </li>
              </ul>
              <div className="box-label" style={{ marginTop: 10 }}>
                Who pays, and why
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Archetype</th>
                    <th>Motivation</th>
                    <th className="n">
                      Avg signed <Tag k="data" />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Mobility', 'Mobility & EV', 'Student CAC: installs, rides'],
                    ['Food and beverage', 'F&B, quick commerce', 'Sampling to 2 days of footfall'],
                    ['Consumer products', 'D2C lifestyle', 'Trial + creator content'],
                    ['Education', 'Edtech, careers', 'Leads, employer brand'],
                    ['Media', 'Media, OTT', 'Subscriptions, recall'],
                  ].map(([ind, label, why]) => (
                    <tr key={ind}>
                      <td>{label}</td>
                      <td className="ink2">{why}</td>
                      <td className="n">{ev.byInd[ind] ? `${inrC(ev.byInd[ind].v / ev.byInd[ind].n)} ×${ev.byInd[ind].n}` : '—'}</td>
                    </tr>
                  ))}
                  <tr>
                    <td>Fintech, payments</td>
                    <td className="ink2">Student accounts, UPI</td>
                    <td className="n">
                      new <Tag k="assump" />
                    </td>
                  </tr>
                </tbody>
              </table>
              <div style={{ fontSize: 10.5, marginTop: 7, color: 'var(--ink-2)', lineHeight: 1.4 }}>
                <b>Selection criteria:</b> pays a 50% advance within 15 days · ticket ≥ ₹50K · reachable through a warm path · activation needs no new infrastructure.
              </div>
            </div>

            <div>
              <div className="box-label">Funnel model: prospects → conversations → proposals → signed → cash</div>
              <table>
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th className="n">2025 cycle (data)</th>
                    <th className="n">Base</th>
                    <th className="n">Stretch</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Prospects (brands)</td>
                    <td className="n">{lc[0].count}</td>
                    <td className="n">{B.prospects.toFixed(0)}</td>
                    <td className="n">{S.prospects.toFixed(0)}</td>
                  </tr>
                  <tr>
                    <td>→ Conversations</td>
                    <td className="n">
                      {lc[1].count} · {pct(lc[1].conv)}
                    </td>
                    <td className="n">
                      {B.conversations.toFixed(0)} · {pct(B.conversations / B.prospects)}
                    </td>
                    <td className="n">
                      {S.conversations.toFixed(0)} · {pct(S.conversations / S.prospects)}
                    </td>
                  </tr>
                  <tr>
                    <td>→ Proposals</td>
                    <td className="n">
                      {lc[2].count} · {pct(lc[2].conv)}
                    </td>
                    <td className="n">
                      {B.proposals.toFixed(0)} · {pct(B.proposals / B.conversations)}
                    </td>
                    <td className="n">
                      {S.proposals.toFixed(0)} · {pct(S.proposals / S.conversations)}
                    </td>
                  </tr>
                  <tr>
                    <td>→ Signed cash deals</td>
                    <td className="n">
                      {ev.k.signedCashCount} · {pct(ev.k.signedCashCount / lc[2].count)}
                    </td>
                    <td className="n">
                      {B.signed.toFixed(1)} · {pct(B.signed / B.proposals)}
                    </td>
                    <td className="n">
                      {S.signed.toFixed(1)} · {pct(S.signed / S.proposals)}
                    </td>
                  </tr>
                  <tr>
                    <td>× Avg cash deal</td>
                    <td className="n">{inrC(ev.avgCash)}</td>
                    <td className="n">{inrC(B.contracted / B.signed)}</td>
                    <td className="n">{inrC(S.contracted / S.signed)}</td>
                  </tr>
                  <tr>
                    <td>= Contracted cash</td>
                    <td className="n">{inrC(ev.k.contractedCash)}</td>
                    <td className="n">{inrC(B.contracted)}</td>
                    <td className="n">{inrC(S.contracted)}</td>
                  </tr>
                  <tr style={{ fontWeight: 700 }}>
                    <td>× Realization = cash pre-fest</td>
                    <td className="n">
                      {inrC(ev.k.cashPreFest)} · {pct(lastRealization)} <Tag k="sim" />
                    </td>
                    <td className="n">
                      {inrC(B.cash)} · {pct(B.blendedCollectRate)}
                    </td>
                    <td className="n">
                      {inrC(S.cash)} · {pct(S.blendedCollectRate)}
                    </td>
                  </tr>
                </tbody>
              </table>
              <div className="box-label" style={{ marginTop: 10 }}>
                Built bottom-up from the five strategies <Tag k="assump" />
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Strategy</th>
                    <th className="n">Budget</th>
                    <th className="n">Prospects</th>
                    <th className="n">Close</th>
                    <th className="n">Deal</th>
                    <th className="n">Base</th>
                    <th className="n">Stretch</th>
                  </tr>
                </thead>
                <tbody>
                  {strategies.map((s) => {
                    const b = row(base, s.id);
                    const x = row(stretch, s.id);
                    return (
                      <tr key={s.id}>
                        <td className="nowrap">
                          <span className="swatch" style={{ background: `var(--strat-${s.id})`, marginRight: 5 }} />
                          {s.id} {s.short}
                        </td>
                        <td className="n">{inrC(b.budget)}</td>
                        <td className="n">{s.id === 'S3' ? '—' : b.prospects.toFixed(0)}</td>
                        <td className="n">{s.id === 'S3' ? `+${pct(s.base.collectRate)} real.` : pct(s.base.closeRate)}</td>
                        <td className="n">{s.id === 'S3' ? '—' : inrC(s.base.avgDeal)}</td>
                        <td className="n">{inrC(b.contribution)}</td>
                        <td className="n">{inrC(x.contribution)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div style={{ fontSize: 10.5, marginTop: 7, color: 'var(--ink-2)', lineHeight: 1.4 }}>
                <b>Timeline (data):</b> prospect → conversation {cyc[0].toFixed(0)}d → proposal {cyc[1].toFixed(0)}d → signed {cyc[2].toFixed(0)}d → first cash {cyc[3].toFixed(0)}d ≈ {Math.round(cycTotal)} days. Prospecting closes at T-6w; no new anchor talks after T-5w.
              </div>
            </div>

            <div>
              <div className="box-label">Why believe the number</div>
              <ol style={{ margin: 0, paddingLeft: 16, fontSize: 11, lineHeight: 1.45 }}>
                <li>
                  <b>A mix shift, not a volume bet.</b> Warm and inbound proposals closed {ev.S1.signed + ev.S2.signed} of {ev.S1.proposals + ev.S2.proposals}; cold closed {ev.S5.signed} of {ev.S5.proposals} <Tag k="data" />. Base haircuts warm close to {pct(sOf('S1').base.closeRate)}–{pct(sOf('S2').base.closeRate)}.
                </li>
                <li>
                  <b>Riskiest assumption:</b> {Math.round(row(base, 'S1').prospects + row(base, 'S2').prospects)} warm/inbound prospects vs {ev.S1.prospects + ev.S2.prospects} in 2025. The week-2 S1 test checks it before money moves.
                </li>
                <li>
                  <b>Realization {pct(lastRealization)} → {pct(B.blendedCollectRate)}</b> because terms are set before signature. In 2025, {inrC(ev.col.overdue)} was still overdue on fest eve <Tag k="sim" />.
                </li>
                <li>
                  <b>Stretch</b> needs better close rates and ~{row(stretch, 'S4').signed.toFixed(1)} exclusivity deals at {inrC(sOf('S4').stretch.avgDeal)}: it only counts if the S4 gate passes.
                </li>
                <li>
                  <b>Executable:</b> {inrC(B.budget)} of {inrC(a.totalBudget)} and {Math.round(B.hours)} of {a.teamHoursAvailable} team hours (4 owners × 15 h/week × 12 weeks).
                </li>
              </ol>
              <div className="callout" style={{ marginTop: 10 }}>
                Base = {(tg.cashBase / ev.k.cashPreFest).toFixed(1)}× 2025's pre-fest cash and {(B.contracted / ev.k.contractedCash).toFixed(1)}× its contracted cash, using {pct(B.budget / a.totalBudget)} of the budget.
              </div>
              <div style={{ fontSize: 9, color: 'var(--ink-3)', marginTop: 8, lineHeight: 1.35 }}>
                Sources: Bengaluru Innovation Report 2026 (KDEM, 3one4 Capital); AISHE 2021-22 (Deccan Herald / PTI); TDS on sponsorship, Sec. 194C at 2%. All other figures are computed from the provided dataset or labelled assumptions.
              </div>
            </div>
          </div>
        </Slide>
      </Scaled>

      {/* ------------------------------------------------------------- SLIDE 2 */}
      <Scaled print={print}>
        <Slide n={2} name={name}>
          <h2>Slide 2 · Where will we place our bets?</h2>
          <h1>Double down on trusted paths, make collection a strategy, gate the big bet, starve cold outbound</h1>
          <div className="kicker">Ranked by RACE: risk-adjusted pre-fest cash per rupee of budget and team time. One budget of {inrC(a.totalBudget)}, {a.teamHoursAvailable} team hours.</div>
          <table style={{ marginTop: 12 }}>
            <thead>
              <tr>
                <th style={{ width: 18 }}>#</th>
                <th style={{ width: 330 }}>Idea and why it works</th>
                <th className="n" style={{ width: 96 }}>
                  Pre-fest cash
                </th>
                <th style={{ width: 150 }}>Budget · hours · timeline</th>
                <th style={{ width: 230 }}>How we test it · KPIs</th>
                <th>Risks · overlap</th>
                <th style={{ width: 84 }}>Bet</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((r) => {
                const s = sOf(r.id);
                const c = COPY[s.id];
                const [label, color] = BET[s.bet];
                return (
                  <tr key={s.id}>
                    <td className="n" style={{ fontWeight: 700 }}>
                      {r.rank}
                    </td>
                    <td>
                      <div style={{ fontWeight: 650 }}>
                        <span className="swatch" style={{ background: `var(--strat-${s.id})`, marginRight: 5 }} />
                        {s.name}
                      </div>
                      <div className="ink2">{c.idea}</div>
                      <div style={{ color: 'var(--accent)', fontSize: 10.5 }}>{evidence[s.id]}</div>
                    </td>
                    <td className="n">
                      <div style={{ fontWeight: 650 }}>
                        {s.id === 'S3' ? '+' : ''}
                        {inrC(r.contribution)}
                      </div>
                      <div className="muted">stretch {inrC(row(stretch, s.id).contribution)}</div>
                      <div className="muted">RACE {r.race?.toFixed(2)}</div>
                    </td>
                    <td>
                      <div className="mono">
                        {inrC(r.budget)} · {Math.round(r.hours)}h
                      </div>
                      <div className="ink2">{c.timeline}</div>
                    </td>
                    <td>
                      <div>{c.test}</div>
                      <div className="muted">{c.kpis}</div>
                    </td>
                    <td className="ink2">{c.risk}</td>
                    <td>
                      <b style={{ color }}>{label}</b>
                      <div className="muted" style={{ fontSize: 10 }}>
                        confidence {pct(s.confidence)}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 18, marginTop: 12, fontSize: 11, lineHeight: 1.45 }}>
            <div className="callout">
              <b>RACE</b> = (pre-fest cash contribution × confidence) ÷ (budget + team hours × ₹{a.hourCostInr}). Confidence is high where the dataset shows the mechanism working, low where it shows it failing or is silent. The desk's uplift is counted once.
            </div>
            <div>
              <b>Double down:</b> S1 and S2 get {inrC(row(base, 'S1').budget + row(base, 'S2').budget)} and first claim on the {inrC(a.totalBudget - B.budget)} reserve. <b>Deprioritize:</b> bulk email stops ({ev.emailTouches} sends, no deal in 2025); cold outbound shrinks to one LinkedIn sprint.
            </div>
            <div>
              <b>Rejected:</b> in-kind barter ({inrC(ev.k.contractedInKind)} in 2025, zero cash), pay-per-performance retainers and ticket revenue share (cash arrives after the fest), a second anchor before the first LOI.
            </div>
          </div>
        </Slide>
      </Scaled>

      {/* ------------------------------------------------------------- SLIDE 3 */}
      <Scaled print={print}>
        <Slide n={3} name={name}>
          <h2>Slide 3 · How will we know what's working?</h2>
          <h1>Every bet has a leading indicator, a number that scales it and a number that stops it</h1>
          <div className="kicker">The command center re-checks these lines on every data change; the analyst explains a crossing and drafts the follow-up for one-click confirmation.</div>
          <table style={{ marginTop: 12 }}>
            <thead>
              <tr>
                <th style={{ width: 150 }}>Idea</th>
                <th style={{ width: 200 }}>Critical variable · early signal</th>
                <th style={{ width: 175, color: 'var(--good)' }}>Scale when</th>
                <th style={{ width: 175, color: 'var(--warn)' }}>Change when</th>
                <th style={{ width: 175, color: 'var(--bad)' }}>Stop when</th>
                <th>Action on trigger</th>
              </tr>
            </thead>
            <tbody>
              {strategies.map((s) => (
                <tr key={s.id}>
                  <td style={{ fontWeight: 650 }}>
                    <span className="swatch" style={{ background: `var(--strat-${s.id})`, marginRight: 5 }} />
                    {s.short}
                  </td>
                  <td>
                    <div>{COPY[s.id].variable}</div>
                    <div className="muted">{COPY[s.id].signal}</div>
                  </td>
                  <td>{lines[s.id].scale}</td>
                  <td>{lines[s.id].change}</td>
                  <td>{lines[s.id].stop}</td>
                  <td className="ink2">{COPY[s.id].action}</td>
                </tr>
              ))}
              <tr>
                <td style={{ fontWeight: 650 }}>Whole program</td>
                <td>
                  <div>Projected pre-fest cash ÷ base target</div>
                  <div className="muted">Coverage every Monday</div>
                </td>
                <td>≥ 100% at T-21: open stretch levers</td>
                <td>{pct(th.coverageStop)}–100%: owners shift to collections</td>
                <td>&lt; {pct(th.coverageStop)} at T-21: freeze new prospecting</td>
                <td className="ink2">Early-pay discount on every open invoice; daily overdue calls.</td>
              </tr>
            </tbody>
          </table>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14, marginTop: 12, fontSize: 10.8, lineHeight: 1.4 }}>
            {[
              ['Measure', 'Cash collected vs base and stretch with projected coverage; funnel conversion and days per stage; campaign verdicts.'],
              ['Diagnose', 'A driver bridge splits any shortfall into volume, conversion, close rate, deal size and cash realization.'],
              ['Decide', 'The queue fires on a threshold crossing and applies the stop, budget move or tasks in one click.'],
              ['AI analyst', 'Answers from live data, labels data vs simulated vs assumption, says when it cannot answer, drafts changes for confirmation.'],
            ].map(([t, d]) => (
              <div key={t} style={{ borderTop: '2px solid var(--accent)', paddingTop: 5 }}>
                <b>{t}</b>
                <div className="ink2" style={{ marginTop: 2 }}>
                  {d}
                </div>
              </div>
            ))}
          </div>
          <div className="callout" style={{ marginTop: 10, fontSize: 11 }}>
            <b>Replay on the dataset:</b>{' '}
            {firstStops.length
              ? `${firstStops.map(([id, d]) => `${ev.names[id]} crossed its stop line on ${fmtDate(d)} (T-${daysBefore(d)}d)`).join('; ')}. Acting then would have freed owner hours and budget for warm channels ${Math.floor(daysBefore(firstStops[0][1]) / 7)} weeks before the fest.`
              : 'no campaign crossed a stop line under the current thresholds.'}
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
          <span>Candidate name on slide 1</span>
          <input className="input" value={name} onChange={(e) => store.setCandidate(e.target.value)} style={{ width: 220 }} />
        </label>
        <span className="small muted">The slide figures come from the strategy model, the thresholds in Decide and the provided dataset, so changes made there appear here.</span>
        <span className="spacer" />
        <button className="btn primary" onClick={() => window.print()}>
          Print or save as PDF
        </button>
      </div>
      {content}
    </>
  );
}
