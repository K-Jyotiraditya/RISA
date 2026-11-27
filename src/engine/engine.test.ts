import { describe, expect, it } from 'vitest';
import raw from '../data/source.json';
import type { SourceData } from './types';
import { buildBaseline } from './enrichment';
import { buildSnapshot } from './snapshot';
import { campaignMetrics, collections, decisionQueue, funnel, kpis, stageLeakage, strategyMetrics, varianceDrivers } from './metrics';
import { runModel, scenarioFrom } from './model';
import { applyAction } from '../store/mutations';

const base = () => buildBaseline(raw as unknown as SourceData, 'Test');

describe('source handling (cross-checked against pandas profiling)', () => {
  it('dedupes import retries by stable ID', () => {
    const s = buildSnapshot(base(), '2025-04-20');
    expect(s.quality.duplicates).toEqual({ interactions: 3, qualification: 1, opportunity_history: 2 });
    expect(s.interactions.length).toBe(950);
  });

  it('latest qualification per brand at history end', () => {
    const s = buildSnapshot(base(), '2025-04-20');
    const counts: Record<string, number> = {};
    for (const b of s.brands) counts[b.qualStatus ?? 'none'] = (counts[b.qualStatus ?? 'none'] ?? 0) + 1;
    expect(counts).toEqual({ dormant: 63, qualified: 60, engaged: 28, unqualified: 21, unreviewed: 8 });
  });

  it('as-of snapshots do not leak later records', () => {
    const counts = (d: string) => {
      const s = buildSnapshot(base(), d);
      const c: Record<string, number> = {};
      for (const b of s.brands) c[b.qualStatus ?? 'none'] = (c[b.qualStatus ?? 'none'] ?? 0) + 1;
      return c;
    };
    expect(counts('2025-03-15')).toMatchObject({ qualified: 55, unreviewed: 37, dormant: 25, engaged: 23, unqualified: 16 });
    expect(counts('2025-04-11')).toMatchObject({ qualified: 60, dormant: 53, unreviewed: 18 });
  });

  it('opportunity stages at history end', () => {
    const s = buildSnapshot(base(), '2025-04-20');
    const c: Record<string, number> = {};
    for (const o of s.opps) c[o.stage] = (c[o.stage] ?? 0) + 1;
    expect(c).toEqual({ partner_confirmed: 24, negotiating: 8, lost: 7, prospecting: 6, contacted: 6, proposal_sent: 6, withdrawn: 1 });
    const k = kpis(s);
    expect(k.contractedCash).toBe(2_000_000);
    expect(k.contractedInKind).toBe(240_000);
    expect(k.datasetTarget?.confirmedGoal).toBe(28);
    expect(k.datasetTarget?.qualifiedGoal).toBe(55);
  });

  it('tranche receipts after the cutoff are not visible in the snapshot', () => {
    const st = base();
    const s = buildSnapshot(st, '2025-04-11');
    for (const t of s.tranches) {
      if (t.receivedAt) expect(t.receivedAt <= '2025-04-11T23:59:59+05:30').toBe(true);
      if (t.status !== 'received') expect(t.receivedAt).toBeNull();
    }
    // the plan does hold later receipts, so this is a real check
    expect(st.plan.tranches.some((t) => t.receivedAt && t.receivedAt > '2025-04-12')).toBe(true);
  });

  it('target version switches on 15 Mar', () => {
    expect(kpis(buildSnapshot(base(), '2025-03-14')).datasetTarget?.confirmedGoal).toBe(20);
    expect(kpis(buildSnapshot(base(), '2025-03-15')).datasetTarget?.confirmedGoal).toBe(28);
  });

  it('funnel', () => {
    const s = buildSnapshot(base(), '2025-04-11');
    const f = funnel(s);
    console.log(f.map((x) => `${x.label}: ${x.count} ${x.value ?? ''} conv=${x.conv?.toFixed(3)} days=${x.avgDays?.toFixed(1)}`).join('\n'));
    expect(f[0].count).toBe(180);
    expect(f[2].count).toBe(46);
    expect(f[3].count).toBe(24);
  });
});

describe('plan layer', () => {
  it('model + targets', () => {
    const st = base();
    const b = runModel(st.plan.strategies, scenarioFrom(st.plan.strategies, 'base'), st.plan.assumptions);
    const x = runModel(st.plan.strategies, scenarioFrom(st.plan.strategies, 'stretch'), st.plan.assumptions);
    console.log('targets', st.plan.targets, 'base', Math.round(b.totals.cash), 'stretch', Math.round(x.totals.cash));
    console.log(b.rows.map((r) => `${r.id} cash=${Math.round(r.cash)} race=${r.race?.toFixed(2)} rank=${r.rank} hrs=${Math.round(r.hours)}`).join('\n'));
    console.log('base totals', JSON.stringify(b.totals));
  });

  it('collections + campaigns + queue at fest eve', () => {
    const s = buildSnapshot(base(), '2025-04-11');
    const k = kpis(s);
    console.log('kpis', JSON.stringify(k, null, 1));
    console.log('collections', JSON.stringify({ ...collections(s), tranches: undefined }));
    for (const c of campaignMetrics(s))
      console.log(c.id, c.name, c.verdict, c.reasons.join(' | '), 'prop', c.proposals, 'signed', c.signed, 'cash', c.cashPreFest, 'tgt', c.cashTarget, 'roi', c.cashRoi?.toFixed(1));
    for (const m of strategyMetrics(s)) console.log(m.strategy.id, m.verdict, 'plan', Math.round(m.planCash), 'cash', m.cashPreFest, JSON.stringify(m.observed));
    console.log(stageLeakage(s));
    console.log(JSON.stringify(varianceDrivers(s), null, 1));
    for (const q of decisionQueue(s)) console.log('Q', q.severity, q.title, '|', q.recommendation);
  });

  it('mutations recompute analytics', () => {
    let st = base();
    const before = kpis(buildSnapshot(st));
    // move a negotiating deal to confirmed on the operating date
    const s0 = buildSnapshot(st);
    const neg = s0.opps.find((o) => o.stage === 'negotiating' && o.supportType === 'cash')!;
    st = applyAction(st, { type: 'update_opportunity', oppId: neg.id, changes: { stage: 'partner_confirmed' } }, 'user').state;
    const after = kpis(buildSnapshot(st));
    expect(after.signed).toBe(before.signed + 1);
    expect(after.contractedCash).toBe(before.contractedCash + neg.proposedValue);
    // record the advance as received -> cash collected moves
    const tr = st.plan.tranches.find((t) => t.oppId === neg.id && t.label === 'Advance')!;
    st = applyAction(st, { type: 'record_payment', trancheId: tr.id, receivedDate: '2025-04-11' }, 'user').state;
    const after2 = kpis(buildSnapshot(st));
    expect(after2.cashPreFest).toBe(after.cashPreFest + Math.round(tr.amount * 0.98));
  });
});
