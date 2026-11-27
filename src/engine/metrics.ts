import type { AppState, ExecStatus, Stage, Strategy, StrategyId } from './types';
import { OPEN_STAGES } from './types';
import type { BrandSnap, CampaignSnap, OppSnap, Snapshot, TrancheSnap } from './snapshot';
import { DAY_MS, addDays, endOfDayMs, istDate, ms } from './time';
import { inrC, mean, median, pct, ratio, sum } from './format';
import { runModel, scenarioFrom } from './model';

// ---------------------------------------------------------------------------
// Funnel definitions (also documented in README):
//  Prospects     brands in sponsorship research (created on/before the cutoff)
//  Conversations brands with a two-way signal: positive/neutral reply, meeting
//                booked/held, or web inbound submission
//  Proposals     opportunities whose history reached proposal_sent or later
//  Signed        opportunities whose latest stage is partner_confirmed
//  Cash          simulated receipts (net of TDS) received before fest opening
// Brand-level stages attribute a brand to the source campaign on its latest
// qualification version; opportunity stages use the originating campaign.
// ---------------------------------------------------------------------------

export interface Filter {
  campaignId?: string;
  strategyId?: string;
  ownerId?: string;
  industry?: string;
}

const brandMatch = (b: BrandSnap, f: Filter, s: Snapshot) => {
  if (f.campaignId && b.campaignId !== f.campaignId) return false;
  if (f.strategyId && s.campaignById.get(b.campaignId ?? '')?.plan?.strategyId !== f.strategyId) return false;
  if (f.ownerId && b.ownerId !== f.ownerId) return false;
  if (f.industry && b.industry.toLowerCase() !== f.industry.toLowerCase()) return false;
  return true;
};
const oppMatch = (o: OppSnap, f: Filter) => {
  if (f.campaignId && o.campaignId !== f.campaignId) return false;
  if (f.strategyId && o.strategyId !== f.strategyId) return false;
  if (f.ownerId && o.ownerId !== f.ownerId) return false;
  if (f.industry && o.industry.toLowerCase() !== f.industry.toLowerCase()) return false;
  return true;
};

export function filterOpps(s: Snapshot, f: Filter = {}) {
  return s.opps.filter((o) => oppMatch(o, f));
}
export function filterBrands(s: Snapshot, f: Filter = {}) {
  return s.brands.filter((b) => brandMatch(b, f, s));
}

export interface FunnelStage {
  key: 'prospects' | 'conversations' | 'proposals' | 'signed' | 'cash';
  label: string;
  count: number;
  value: number | null;
  conv: number | null; // from previous stage
  avgDays: number | null; // mean days from previous stage
  unit: 'brands' | 'opportunities' | 'deals';
  note: string;
}

export function funnel(s: Snapshot, f: Filter = {}): FunnelStage[] {
  const brands = filterBrands(s, f);
  const opps = filterOpps(s, f);
  const conv = brands.filter((b) => b.conversation);
  const proposals = opps.filter((o) => o.everProposal);
  const signed = opps.filter((o) => o.isWon);
  const signedCash = signed.filter((o) => o.supportType === 'cash');
  const oppIds = new Set(opps.map((o) => o.id));
  const recv = s.tranches.filter((t) => oppIds.has(t.oppId) && t.status === 'received' && t.preFest);
  const cash = sum(recv.map((t) => t.receivedAmount ?? 0));
  const cashDeals = new Set(recv.map((t) => t.oppId));

  const dP2C = conv.map((b) => (ms(b.conversationAt!) - ms(b.createdAt)) / DAY_MS);
  const dC2P = proposals
    .map((o) => {
      const b = s.brandById.get(o.brandId);
      const p = o.reached.proposal_sent ?? o.reached.negotiating;
      if (!b?.conversationAt || !p) return NaN;
      const d = (ms(p) - ms(b.conversationAt)) / DAY_MS;
      return d >= 0 ? d : NaN;
    })
    .filter((x) => Number.isFinite(x));
  const dP2S = signed
    .map((o) => {
      const p = o.reached.proposal_sent ?? o.reached.negotiating;
      return p && o.confirmedAt ? (ms(o.confirmedAt) - ms(p)) / DAY_MS : NaN;
    })
    .filter((x) => Number.isFinite(x));
  const firstRecv = new Map<string, number>();
  for (const t of recv) {
    const v = ms(t.receivedAt!);
    if (!firstRecv.has(t.oppId) || v < firstRecv.get(t.oppId)!) firstRecv.set(t.oppId, v);
  }
  const dS2C = [...firstRecv.entries()].map(([id, v]) => {
    const o = s.oppById.get(id);
    return o?.confirmedAt ? (v - ms(o.confirmedAt)) / DAY_MS : NaN;
  });

  const signedCashValue = sum(signedCash.map((o) => o.confirmedValue));
  return [
    { key: 'prospects', label: 'Prospects', count: brands.length, value: null, conv: null, avgDays: null, unit: 'brands', note: 'Brands in sponsorship research' },
    { key: 'conversations', label: 'Conversations', count: conv.length, value: null, conv: ratio(conv.length, brands.length), avgDays: mean(dP2C), unit: 'brands', note: 'Positive/neutral reply, meeting, or inbound submission' },
    { key: 'proposals', label: 'Proposals sent', count: proposals.length, value: sum(proposals.map((o) => o.proposedValue)), conv: ratio(proposals.length, conv.length), avgDays: mean(dC2P), unit: 'opportunities', note: 'Opportunities that reached proposal_sent or later' },
    { key: 'signed', label: 'Signed deals', count: signed.length, value: sum(signed.map((o) => o.confirmedValue)), conv: ratio(signed.length, proposals.length), avgDays: mean(dP2S), unit: 'opportunities', note: `Latest stage partner_confirmed · ${signedCash.length} cash (${inrC(signedCashValue)}), ${signed.length - signedCash.length} in-kind` },
    { key: 'cash', label: 'Cash collected before festival', count: cashDeals.size, value: cash, conv: ratio(cash, signedCashValue), avgDays: mean(dS2C), unit: 'deals', note: 'Simulated receipts net of 2% TDS, received before fest opening · conv. = ₹ collected / ₹ signed cash' },
  ];
}

// ---- spend --------------------------------------------------------------------
export function spendToDate(c: CampaignSnap, cutoff: number): number {
  if (!c.plan) return 0;
  const a = ms(c.plannedStart);
  const b = ms(c.plannedEnd);
  const frac = b > a ? Math.min(1, Math.max(0, (cutoff - a) / (b - a))) : cutoff >= a ? 1 : 0;
  return Math.round(c.plan.committedSpend * frac);
}

// ---- projection -------------------------------------------------------------------
export function trancheExpectation(t: TrancheSnap, s: Snapshot): number {
  if (s.isPostFest) return 0;
  const a = s.state.plan.assumptions;
  if (t.status === 'received' || t.status === 'void') return 0;
  if (!t.dueBeforeFest) return 0;
  const p = t.status === 'overdue' ? 0.5 : a.onTimeCollectProb;
  return t.amount * (1 - a.tdsRate) * p;
}

export function oppExpectation(o: OppSnap, s: Snapshot): { weighted: number; preFestCash: number } {
  const a = s.state.plan.assumptions;
  if (!o.isOpen) return { weighted: 0, preFestCash: 0 };
  const st = o.stage as keyof typeof a.stageProbability;
  const p = a.stageProbability[st] ?? 0;
  const weighted = o.proposedValue * p;
  if (o.supportType !== 'cash' || s.isPostFest) return { weighted, preFestCash: 0 };
  // stalled deals decay: halve probability once dwell exceeds 2x the stall limit
  const decay = o.daysInStage > a.stallDays * 2 ? 0.5 : 1;
  const timeFactor = Math.min(1, Math.max(0, (s.daysToFest - a.daysToCloseFrom[st]) / a.daysInvoiceToCash));
  return { weighted, preFestCash: o.proposedValue * p * decay * timeFactor * a.onTimeCollectProb * (1 - a.tdsRate) };
}

export interface Kpis {
  asOf: string;
  daysToFest: number;
  isPostFest: boolean;
  cashPreFest: number;
  cashToDate: number;
  targetBase: number;
  targetStretch: number;
  progressBase: number;
  progressStretch: number;
  contractedCash: number;
  contractedInKind: number;
  signedCashCount: number;
  signedInKindCount: number;
  receivablePreFest: number; // open invoices due before fest (gross)
  overdueAmount: number;
  overdueCount: number;
  openPipeline: number;
  weightedPipeline: number;
  prospects: number;
  signed: number;
  funnelConversion: number | null;
  proposalToSigned: number | null;
  totalBudget: number;
  allocatedBudget: number;
  spendToDate: number;
  remainingBudget: number;
  projected: { collected: number; receivables: number; pipeline: number; total: number };
  gapToBase: number;
  qualifiedBrands: number;
  confirmedPartnerships: number;
  datasetTarget: { version: string; qualifiedGoal: number; confirmedGoal: number; effectiveAt: string } | null;
}

export function kpis(s: Snapshot): Kpis {
  const st = s.state;
  const won = s.opps.filter((o) => o.isWon);
  const wonCash = won.filter((o) => o.supportType === 'cash');
  const wonKind = won.filter((o) => o.supportType !== 'cash');
  const received = s.tranches.filter((t) => t.status === 'received');
  const cashPreFest = sum(received.filter((t) => t.preFest).map((t) => t.receivedAmount ?? 0));
  const cashToDate = sum(received.map((t) => t.receivedAmount ?? 0));
  const open = s.tranches.filter((t) => t.status === 'invoiced' || t.status === 'overdue' || t.status === 'scheduled');
  const overdue = s.tranches.filter((t) => t.status === 'overdue');
  const openOpps = s.opps.filter((o) => o.isOpen);
  const exp = openOpps.map((o) => oppExpectation(o, s));
  const receivables = sum(s.tranches.map((t) => trancheExpectation(t, s)));
  const pipeline = sum(exp.map((e) => e.preFestCash));
  const projectedTotal = s.isPostFest ? cashPreFest : cashPreFest + receivables + pipeline;
  const allocated = sum(st.plan.campaignPlans.map((p) => p.budget));
  const spent = sum(s.campaigns.map((c) => spendToDate(c, s.cutoff)));
  const fun = funnel(s);
  const t = st.plan.targets;
  return {
    asOf: s.asOf,
    daysToFest: s.daysToFest,
    isPostFest: s.isPostFest,
    cashPreFest,
    cashToDate,
    targetBase: t.cashBase,
    targetStretch: t.cashStretch,
    progressBase: t.cashBase ? cashPreFest / t.cashBase : 0,
    progressStretch: t.cashStretch ? cashPreFest / t.cashStretch : 0,
    contractedCash: sum(wonCash.map((o) => o.confirmedValue)),
    contractedInKind: sum(wonKind.map((o) => o.confirmedValue)),
    signedCashCount: wonCash.length,
    signedInKindCount: wonKind.length,
    receivablePreFest: sum(open.filter((x) => x.dueBeforeFest).map((x) => x.amount)),
    overdueAmount: sum(overdue.map((x) => x.amount)),
    overdueCount: overdue.length,
    openPipeline: sum(openOpps.map((o) => o.proposedValue)),
    weightedPipeline: sum(exp.map((e) => e.weighted)),
    prospects: fun[0].count,
    signed: fun[3].count,
    funnelConversion: ratio(fun[3].count, fun[0].count),
    proposalToSigned: fun[3].conv,
    totalBudget: st.plan.assumptions.totalBudget,
    allocatedBudget: allocated,
    spendToDate: spent,
    remainingBudget: st.plan.assumptions.totalBudget - spent,
    projected: { collected: cashPreFest, receivables, pipeline, total: projectedTotal },
    gapToBase: projectedTotal - t.cashBase,
    qualifiedBrands: s.brands.filter((b) => b.qualStatus === 'qualified').length,
    confirmedPartnerships: won.length,
    datasetTarget: s.target
      ? {
          version: s.target.target_version,
          qualifiedGoal: s.target.qualified_brands_goal,
          confirmedGoal: s.target.confirmed_partnerships_goal,
          effectiveAt: s.target.effective_at,
        }
      : null,
  };
}

// ---- campaign performance + thresholds ----------------------------------------------
export type Verdict = 'scale' | 'iterate' | 'stop' | 'hold' | 'escalate' | 'on_track';

export interface CampaignMetrics {
  id: string;
  name: string;
  channel: string;
  origin: string;
  strategyId: StrategyId | null;
  strategyName: string;
  ownerId: string;
  ownerName: string;
  status: ExecStatus | null;
  priority: string;
  budget: number;
  committedSpend: number;
  spendToDate: number;
  spendShare: number;
  hours: number;
  touches: number;
  brandsTouched: number;
  replies: number;
  positiveReplies: number;
  meetings: number;
  optOuts: number;
  prospects: number;
  conversations: number;
  convRate: number | null;
  qualified: number;
  opps: number;
  proposals: number;
  signed: number;
  signedRate: number | null;
  signedValue: number;
  signedCash: number;
  signedInKind: number;
  lost: number;
  openCount: number;
  openValue: number;
  weightedPipeline: number;
  stalledCount: number;
  stalledShare: number | null;
  cashPreFest: number;
  receivable: number;
  expectedPipelineCash: number;
  projectedCash: number;
  cashTarget: number;
  variance: number;
  cashRoi: number | null;
  advanceClearance: number | null;
  verdict: Verdict;
  reasons: string[];
}

function advanceClearance(trs: TrancheSnap[], cutoff: number): number | null {
  const due = trs.filter((t) => t.label === 'Advance' && t.status !== 'void' && endOfDayMs(t.dueAt.slice(0, 10)) <= cutoff);
  if (!due.length) return null;
  const onTime = due.filter((t) => t.receivedAt && ms(t.receivedAt) <= endOfDayMs(t.dueAt.slice(0, 10)));
  return onTime.length / due.length;
}

export function campaignMetrics(s: Snapshot): CampaignMetrics[] {
  const th = s.state.plan.thresholds;
  const a = s.state.plan.assumptions;
  return s.campaigns.map((c) => {
    const ints = s.interactions.filter((i) => i.sponsor_campaign_id === c.id);
    const brands = s.brands.filter((b) => b.campaignId === c.id);
    const opps = s.opps.filter((o) => o.campaignId === c.id);
    const oppIds = new Set(opps.map((o) => o.id));
    const trs = c.plan?.strategyId === 'S3' ? s.tranches : s.tranches.filter((t) => oppIds.has(t.oppId));
    const proposals = opps.filter((o) => o.everProposal);
    const signed = opps.filter((o) => o.isWon);
    const open = opps.filter((o) => o.isOpen);
    const stalled = open.filter((o) => o.daysInStage > a.stallDays);
    const signedCash = sum(signed.filter((o) => o.supportType === 'cash').map((o) => o.confirmedValue));
    // The cash desk manages every invoice but owns no deals: its cash is not attributed to it (no double count).
    const isDesk = c.plan?.strategyId === 'S3';
    const cashPreFest = isDesk ? 0 : sum(trs.filter((t) => t.status === 'received' && t.preFest).map((t) => t.receivedAmount ?? 0));
    const receivable = sum(trs.filter((t) => t.status === 'invoiced' || t.status === 'overdue' || t.status === 'scheduled').map((t) => t.amount));
    const expRecv = sum(trs.map((t) => trancheExpectation(t, s)));
    const expPipe = sum(open.map((o) => oppExpectation(o, s).preFestCash));
    const spend = spendToDate(c, s.cutoff);
    const budget = c.plan?.budget ?? 0;
    const touches = new Set(ints.filter((i) => ['outreach_sent', 'introduction_received', 'web_inbound'].includes(i.event_type)).map((i) => i.attempt_id)).size;
    const convs = brands.filter((b) => b.conversation).length;
    const m: CampaignMetrics = {
      id: c.id,
      name: c.name,
      channel: c.channel,
      origin: c.origin,
      strategyId: (c.plan?.strategyId ?? null) as StrategyId | null,
      strategyName: c.strategy?.name ?? 'Unassigned',
      ownerId: c.ownerId,
      ownerName: c.ownerName,
      status: c.plan?.status ?? null,
      priority: c.plan?.priority ?? '—',
      budget,
      committedSpend: c.plan?.committedSpend ?? 0,
      spendToDate: spend,
      spendShare: budget ? spend / budget : 0,
      hours: c.plan?.hours ?? 0,
      touches,
      brandsTouched: new Set(ints.map((i) => i.brand_id)).size,
      replies: ints.filter((i) => i.event_type === 'replied').length,
      positiveReplies: ints.filter((i) => i.event_type === 'replied' && i.outcome === 'positive').length,
      meetings: ints.filter((i) => i.event_type === 'meeting_held').length,
      optOuts: ints.filter((i) => i.event_type === 'opt_out').length,
      prospects: brands.length,
      conversations: convs,
      convRate: ratio(convs, brands.length),
      qualified: brands.filter((b) => b.qualStatus === 'qualified').length,
      opps: opps.length,
      proposals: proposals.length,
      signed: signed.length,
      signedRate: ratio(signed.length, proposals.length),
      signedValue: sum(signed.map((o) => o.confirmedValue)),
      signedCash,
      signedInKind: sum(signed.filter((o) => o.supportType !== 'cash').map((o) => o.confirmedValue)),
      lost: opps.filter((o) => o.isClosedLost).length,
      openCount: open.length,
      openValue: sum(open.map((o) => o.proposedValue)),
      weightedPipeline: sum(open.map((o) => oppExpectation(o, s).weighted)),
      stalledCount: stalled.length,
      stalledShare: ratio(stalled.length, open.length),
      cashPreFest,
      receivable,
      expectedPipelineCash: expPipe,
      projectedCash: isDesk ? 0 : s.isPostFest ? cashPreFest : cashPreFest + expRecv + expPipe,
      cashTarget: c.plan?.cashTarget ?? 0,
      variance: 0,
      cashRoi: spend > 0 ? signedCash / spend : null,
      advanceClearance: c.plan?.strategyId === 'S3' ? advanceClearance(s.tranches, s.cutoff) : advanceClearance(trs, s.cutoff),
      verdict: 'hold',
      reasons: [],
    };
    m.variance = m.projectedCash - m.cashTarget;
    evaluate(m, s, th);
    return m;
  });
}

function evaluate(m: CampaignMetrics, s: Snapshot, th: AppState['plan']['thresholds']) {
  const r: string[] = [];
  if (m.status === 'stop' || m.status === 'paused') {
    m.verdict = 'stop';
    m.reasons = [`Already ${m.status} by the team`];
    return;
  }
  if (m.strategyId === 'S3') {
    const overdue = s.tranches.filter((t) => t.status === 'overdue');
    const late7 = overdue.filter((t) => t.daysOverdue > 7);
    const ac = m.advanceClearance;
    if (ac !== null && ac < th.advanceClearanceEscalate) {
      m.verdict = 'escalate';
      r.push(`Advance clearance ${pct(ac)} < ${pct(th.advanceClearanceEscalate)} escalation line`);
    } else if (late7.length || (ac !== null && ac < th.advanceClearanceScale)) {
      m.verdict = 'iterate';
      if (ac !== null) r.push(`Advance clearance ${pct(ac)} (scale line ${pct(th.advanceClearanceScale)})`);
      if (late7.length) r.push(`${late7.length} tranche(s) > 7 days overdue (${inrC(sum(late7.map((t) => t.amount)))})`);
    } else if (ac !== null) {
      m.verdict = 'scale';
      r.push(`Advance clearance ${pct(ac)} ≥ ${pct(th.advanceClearanceScale)}`);
    } else {
      m.verdict = 'hold';
      r.push('No advance invoices due yet');
    }
    if (overdue.length) r.push(`${overdue.length} overdue tranche(s) worth ${inrC(sum(overdue.map((t) => t.amount)))}`);
    m.reasons = r;
    return;
  }
  if (m.strategyId === 'S4') {
    const gate = s.festStart - 42 * DAY_MS; // T-6w LOI gate
    if (m.opps === 0 && s.cutoff >= gate) {
      m.verdict = 'stop';
      r.push(`No bid or LOI recorded; T-6w gate (${istDate(gate)}) has passed`);
    } else if (m.signed > 0) {
      m.verdict = 'scale';
      r.push(`${m.signed} anchor/exclusive signed`);
    } else {
      m.verdict = 'hold';
      r.push(m.opps ? `${m.opps} in bid process, no LOI yet` : 'Gated test not started; gate is T-6w');
    }
    m.reasons = r;
    return;
  }
  // acquisition campaigns
  let verdict: Verdict = 'hold';
  if (m.proposals >= th.stopMinProposals && (m.signedRate ?? 0) < th.stopMaxSignedRate) {
    verdict = 'stop';
    r.push(`${m.proposals} proposals → ${m.signed} signed (${pct(m.signedRate)}) < ${pct(th.stopMaxSignedRate)} stop line`);
  }
  if (m.touches >= th.stopMinTouches && (m.convRate ?? 0) < th.stopMaxConvRate) {
    verdict = 'stop';
    r.push(`${m.touches} touches with ${pct(m.convRate)} conversation rate < ${pct(th.stopMaxConvRate)}`);
  }
  if (m.spendShare >= th.stopMinSpendShare && m.cashRoi !== null && m.cashRoi < th.stopMaxCashRoi && m.proposals >= 3) {
    verdict = 'stop';
    r.push(`${pct(m.spendShare)} of budget spent, contracted cash only ${m.cashRoi.toFixed(1)}× spend`);
  }
  if (verdict !== 'stop') {
    if (m.signed >= th.scaleMinSigned && (m.signedRate ?? 0) >= th.scaleMinSignedRate && (m.cashRoi ?? 0) >= th.scaleMinCashRoi) {
      verdict = 'scale';
      r.push(`${m.signed} signed, ${pct(m.signedRate)} proposal → signed, ${(m.cashRoi ?? 0).toFixed(0)}× cash ROI`);
    } else if (m.openCount >= 3 && (m.stalledShare ?? 0) > th.iterateMaxStalledShare) {
      verdict = 'iterate';
      r.push(`${m.stalledCount} of ${m.openCount} open deals stalled > ${s.state.plan.assumptions.stallDays} days`);
    } else if (m.signed > 0 && (m.signedRate ?? 0) < th.scaleMinSignedRate) {
      verdict = 'iterate';
      r.push(`Proposal → signed ${pct(m.signedRate)} below ${pct(th.scaleMinSignedRate)} scale line`);
    } else if (m.proposals < th.stopMinProposals) {
      verdict = 'hold';
      r.push(`Only ${m.proposals} proposals; not enough evidence (need ${th.stopMinProposals})`);
    } else {
      verdict = 'on_track';
      r.push('Within thresholds');
    }
  }
  m.verdict = verdict;
  m.reasons = r;
}

// ---- strategies: plan vs actual -----------------------------------------------------------
export interface StrategyMetrics {
  strategy: Strategy;
  campaigns: CampaignMetrics[];
  budget: number;
  spendToDate: number;
  prospects: number;
  conversations: number;
  proposals: number;
  signed: number;
  signedCash: number;
  signedCashCount: number;
  cashPreFest: number;
  projectedCash: number;
  planCash: number; // model base (assumption)
  planBudget: number;
  observed: { convRate: number | null; proposalRate: number | null; closeRate: number | null; avgDeal: number | null; collectRate: number | null };
  verdict: Verdict;
  reasons: string[];
}

const VERDICT_RANK: Record<Verdict, number> = { stop: 5, escalate: 4, iterate: 3, scale: 2, on_track: 1, hold: 0 };

export function strategyMetrics(s: Snapshot, cms = campaignMetrics(s)): StrategyMetrics[] {
  const st = s.state.plan.strategies;
  const model = runModel(st, scenarioFrom(st, 'base'), s.state.plan.assumptions);
  return st.map((strategy) => {
    const cs = cms.filter((c) => c.strategyId === strategy.id);
    const opps = s.opps.filter((o) => o.strategyId === strategy.id);
    const signedCashOpps = opps.filter((o) => o.isWon && o.supportType === 'cash');
    const prospects = sum(cs.map((c) => c.prospects));
    const conversations = sum(cs.map((c) => c.conversations));
    const proposals = sum(cs.map((c) => c.proposals));
    const signedCash = sum(signedCashOpps.map((o) => o.confirmedValue));
    const cashPreFest = strategy.id === 'S3' ? 0 : sum(cs.map((c) => c.cashPreFest));
    // a strategy's verdict is driven by its most severe campaign signal; scale only if every campaign scales
    let verdict: Verdict = 'hold';
    const reasons: string[] = [];
    for (const c of cs) {
      if (VERDICT_RANK[c.verdict] > VERDICT_RANK[verdict]) verdict = c.verdict;
      reasons.push(`${c.name}: ${c.reasons.join('; ')}`);
    }
    if (cs.length > 1 && cs.every((c) => c.verdict === 'scale')) verdict = 'scale';
    return {
      strategy,
      campaigns: cs,
      budget: sum(cs.map((c) => c.budget)),
      spendToDate: sum(cs.map((c) => c.spendToDate)),
      prospects,
      conversations,
      proposals,
      signed: sum(cs.map((c) => c.signed)),
      signedCash,
      signedCashCount: signedCashOpps.length,
      cashPreFest,
      projectedCash: strategy.id === 'S3' ? 0 : sum(cs.map((c) => c.projectedCash)),
      planCash: model.rows.find((r) => r.id === strategy.id)?.cash ?? 0,
      planBudget: strategy.base.budget,
      observed: {
        convRate: ratio(conversations, prospects),
        proposalRate: ratio(proposals, conversations),
        closeRate: ratio(signedCashOpps.length, proposals),
        avgDeal: signedCashOpps.length ? signedCash / signedCashOpps.length : null,
        collectRate: ratio(cashPreFest, signedCash),
      },
      verdict,
      reasons,
    };
  });
}

// ---- collections --------------------------------------------------------------------------
export function collections(s: Snapshot) {
  const trs = s.tranches;
  const by = (st: string) => trs.filter((t) => t.status === st);
  const received = by('received');
  const days = received.map((t) => (ms(t.receivedAt!) - ms(t.invoicedAt)) / DAY_MS);
  const signedCash = sum(s.opps.filter((o) => o.isWon && o.supportType === 'cash').map((o) => o.confirmedValue));
  const recvPre = sum(received.filter((t) => t.preFest).map((t) => t.receivedAmount ?? 0));
  const grossPre = sum(received.filter((t) => t.preFest).map((t) => t.amount));
  return {
    tranches: trs,
    receivedPreFest: recvPre,
    receivedTotal: sum(received.map((t) => t.receivedAmount ?? 0)),
    tdsWithheld: sum(received.map((t) => t.amount - (t.receivedAmount ?? 0))),
    invoicedOpen: sum(by('invoiced').map((t) => t.amount)),
    overdue: sum(by('overdue').map((t) => t.amount)),
    overdueCount: by('overdue').length,
    scheduled: sum(by('scheduled').map((t) => t.amount)),
    voided: sum(by('void').map((t) => t.amount)),
    dueAfterFest: sum(trs.filter((t) => !t.dueBeforeFest && t.status !== 'received' && t.status !== 'void').map((t) => t.amount)),
    meanDaysToCash: mean(days),
    medianDaysToCash: median(days),
    advanceClearance: advanceClearance(trs, s.cutoff),
    realization: ratio(grossPre, signedCash),
    signedCash,
  };
}

// ---- bottlenecks -------------------------------------------------------------------------
export interface StageLeak {
  stage: Stage;
  entered: number;
  advanced: number;
  lost: number;
  stillOpen: number;
  stalled: number;
  stalledValue: number;
  advanceRate: number | null;
  meanDwell: number | null; // historical: days spent in stage before moving on
  medianOpenDwell: number | null; // current open deals in this stage
}

const NEXT: Record<string, Stage> = {
  prospecting: 'contacted',
  contacted: 'proposal_sent',
  proposal_sent: 'negotiating',
  negotiating: 'partner_confirmed',
};

export function stageLeakage(s: Snapshot, f: Filter = {}): StageLeak[] {
  const a = s.state.plan.assumptions;
  const opps = filterOpps(s, f);
  return OPEN_STAGES.map((stage) => {
    const entered = opps.filter((o) => o.reached[stage]);
    const order = ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed'];
    const advanced = entered.filter((o) => order.slice(order.indexOf(stage) + 1).some((x) => o.reached[x as Stage]));
    const lost = entered.filter((o) => o.stage === 'lost' || o.stage === 'withdrawn').filter((o) => !advanced.includes(o) || o.stage === 'withdrawn');
    const lostHere = entered.filter((o) => (o.stage === 'lost' || o.stage === 'withdrawn') && !order.slice(order.indexOf(stage) + 1).some((x) => o.reached[x as Stage]));
    const stillOpen = entered.filter((o) => o.stage === stage);
    const stalled = stillOpen.filter((o) => o.daysInStage > a.stallDays);
    const dwell: number[] = [];
    for (const o of entered) {
      const vs = o.versions;
      const i = vs.findIndex((v) => v.stage === stage);
      const j = vs.findIndex((v, k) => k > i && v.stage !== stage);
      if (i >= 0 && j > i) dwell.push((ms(vs[j].at) - ms(vs[i].at)) / DAY_MS);
    }
    void lost;
    return {
      stage,
      entered: entered.length,
      advanced: advanced.length,
      lost: lostHere.length,
      stillOpen: stillOpen.length,
      stalled: stalled.length,
      stalledValue: sum(stalled.map((o) => o.proposedValue)),
      advanceRate: ratio(advanced.length, entered.length),
      meanDwell: mean(dwell),
      medianOpenDwell: median(stillOpen.map((o) => o.daysInStage)),
    };
  });
}

/** Brand-level engagement ladder (top of funnel) for leakage diagnosis. */
export function engagementLadder(s: Snapshot, f: Filter = {}) {
  const brands = filterBrands(s, f);
  const ids = new Set(brands.map((b) => b.id));
  const opps = filterOpps(s, f);
  const replied = new Set(s.interactions.filter((i) => ids.has(i.brand_id) && i.event_type === 'replied').map((i) => i.brand_id));
  return [
    { key: 'researched', label: 'Researched', count: brands.length },
    { key: 'touched', label: 'Touched', count: brands.filter((b) => b.touched).length },
    { key: 'replied', label: 'Any reply', count: replied.size },
    { key: 'conversation', label: 'Conversation', count: brands.filter((b) => b.conversation).length },
    { key: 'meeting', label: 'Meeting held', count: brands.filter((b) => b.meetingHeld).length },
    { key: 'qualified', label: 'Qualified', count: brands.filter((b) => b.qualStatus === 'qualified').length },
    { key: 'opportunity', label: 'Opportunity', count: new Set(opps.map((o) => o.brandId)).size },
    { key: 'proposal', label: 'Proposal', count: new Set(opps.filter((o) => o.everProposal).map((o) => o.brandId)).size },
    { key: 'signed', label: 'Signed', count: new Set(opps.filter((o) => o.isWon).map((o) => o.brandId)).size },
  ];
}

// ---- variance drivers (plan vs actual, sequential substitution) -----------------------------
export interface Driver {
  key: string;
  label: string;
  plan: number;
  actual: number;
  effect: number; // INR impact on pre-fest cash
  kind: 'volume' | 'rate' | 'value';
}

export function varianceDrivers(s: Snapshot) {
  const st = s.state.plan;
  const model = runModel(st.strategies, scenarioFrom(st.strategies, 'base'), st.assumptions);
  const elapsed = Math.min(1, Math.max(0, (s.cutoff - ms(s.state.source.event[0].history_start)) / (s.festStart - ms(s.state.source.event[0].history_start))));
  const T = model.totals;
  const plan = {
    prospects: T.prospects * elapsed,
    conv: ratio(T.conversations, T.prospects) ?? 0,
    prop: ratio(T.proposals, T.conversations) ?? 0,
    close: ratio(T.signed, T.proposals) ?? 0,
    deal: ratio(T.contracted, T.signed) ?? 0,
    collect: T.blendedCollectRate ?? 0,
  };
  const acqCampaigns = new Set(s.campaigns.filter((c) => c.plan && c.plan.strategyId !== 'S3').map((c) => c.id));
  const brands = s.brands.filter((b) => b.campaignId && acqCampaigns.has(b.campaignId));
  const opps = s.opps.filter((o) => acqCampaigns.has(o.campaignId));
  const conv = brands.filter((b) => b.conversation).length;
  const props = opps.filter((o) => o.everProposal).length;
  const signedCash = opps.filter((o) => o.isWon && o.supportType === 'cash');
  const signedVal = sum(signedCash.map((o) => o.confirmedValue));
  const oppIds = new Set(opps.map((o) => o.id));
  const cash = sum(s.tranches.filter((t) => oppIds.has(t.oppId) && t.status === 'received' && t.preFest).map((t) => t.receivedAmount ?? 0));
  const actual = {
    prospects: brands.length,
    conv: ratio(conv, brands.length) ?? 0,
    prop: ratio(props, conv) ?? 0,
    close: ratio(signedCash.length, props) ?? 0,
    deal: signedCash.length ? signedVal / signedCash.length : 0,
    collect: ratio(cash, signedVal) ?? 0,
  };
  const keys: { key: keyof typeof plan; label: string; kind: Driver['kind'] }[] = [
    { key: 'prospects', label: 'Prospect volume', kind: 'volume' },
    { key: 'conv', label: 'Conversation rate', kind: 'rate' },
    { key: 'prop', label: 'Proposal rate', kind: 'rate' },
    { key: 'close', label: 'Close rate (cash deals)', kind: 'rate' },
    { key: 'deal', label: 'Average cash deal size', kind: 'value' },
    { key: 'collect', label: 'Share of signed cash collected', kind: 'rate' },
  ];
  const prod = (o: typeof plan) => o.prospects * o.conv * o.prop * o.close * o.deal * o.collect;
  const cur = { ...plan };
  let prev = prod(cur);
  const drivers: Driver[] = [];
  for (const k of keys) {
    cur[k.key] = actual[k.key];
    const next = prod(cur);
    drivers.push({ key: k.key, label: k.label, plan: plan[k.key], actual: actual[k.key], effect: next - prev, kind: k.kind });
    prev = next;
  }
  return { planCash: prod(plan), actualCash: prod(actual), elapsed, drivers, note: 'Plan = model base case, volume time-phased linearly from 15 Jan to fest opening; rates are full-campaign assumptions. Excludes the anchor test (S4) volume only if it has no records.' };
}

// ---- cash timeline -------------------------------------------------------------------------
export function cashTimeline(s: Snapshot) {
  const start = s.state.source.event[0].history_start.slice(0, 10);
  const end = istDate(Math.min(s.cutoff, s.festStart - 1));
  const target = s.state.plan.targets.cashBase;
  const rampStart = ms('2025-02-01');
  const pts: { date: string; collected: number; contracted: number; target: number }[] = [];
  const recv = s.tranches.filter((t) => t.status === 'received' && t.preFest);
  // contracted cash over time from version history (confirmations minus later withdrawals)
  const cashOpps = s.opps.filter((o) => o.supportType === 'cash');
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const cut = endOfDayMs(d);
    const collected = sum(recv.filter((t) => ms(t.receivedAt!) <= cut).map((t) => t.receivedAmount ?? 0));
    let contracted = 0;
    for (const o of cashOpps) {
      const v = [...o.versions].reverse().find((x) => ms(x.at) <= cut);
      if (v && v.stage === 'partner_confirmed') contracted += v.confirmed;
    }
    const tp = Math.min(1, Math.max(0, (cut - rampStart) / (s.festStart - rampStart)));
    pts.push({ date: d, collected, contracted, target: target * tp });
  }
  return pts;
}

// ---- decision queue ------------------------------------------------------------------------
export type ActionSpec =
  | { type: 'update_campaign'; campaignId: string; changes: { status?: ExecStatus; budget?: number; priority?: 'P1' | 'P2' | 'P3'; ownerId?: string } }
  | { type: 'reallocate_budget'; fromCampaignId: string; toCampaignId: string; amount: number }
  | { type: 'create_task'; title: string; ownerId: string; dueAt: string; priority: 'high' | 'medium' | 'low'; linked?: { type: 'opportunity' | 'campaign' | 'strategy' | 'brand' | 'tranche'; id: string } | null; detail?: string }
  | { type: 'update_task'; taskId: string; changes: { status?: 'todo' | 'in_progress' | 'blocked' | 'done'; ownerId?: string; dueAt?: string; priority?: 'high' | 'medium' | 'low'; title?: string } }
  | { type: 'update_opportunity'; oppId: string; changes: { stage?: Stage; proposedValue?: number; ownerId?: string }; effectiveDate?: string }
  | { type: 'record_payment'; trancheId: string; receivedDate: string; receivedAmount?: number }
  | { type: 'update_tranche'; trancheId: string; changes: { dueAt?: string; amount?: number } }
  | { type: 'update_strategy'; strategyId: StrategyId; changes: { status?: ExecStatus } };

export interface DecisionItem {
  id: string;
  severity: 'high' | 'medium' | 'low';
  kind: 'threshold' | 'collections' | 'stalled' | 'coverage';
  verdict?: Verdict;
  title: string;
  evidence: string[];
  recommendation: string;
  entity?: { type: string; id: string };
  actions: ActionSpec[];
}

export function decisionQueue(s: Snapshot, cms = campaignMetrics(s)): DecisionItem[] {
  const items: DecisionItem[] = [];
  const a = s.state.plan.assumptions;
  const due = istDate(Math.min(s.cutoff + DAY_MS, s.festStart - DAY_MS / 2));
  // best destination for freed budget: highest-performing scale campaign by cash ROI
  const scaleTargets = cms
    .filter((c) => c.verdict === 'scale' && c.strategyId !== 'S3' && c.strategyId !== 'S4')
    .sort((x, y) => (y.cashRoi ?? 0) - (x.cashRoi ?? 0));
  const dest = scaleTargets[0];

  for (const c of cms) {
    if (!c.status) continue;
    const want: ExecStatus | null =
      c.verdict === 'stop' ? 'stop' : c.verdict === 'scale' ? 'scale' : c.verdict === 'iterate' ? 'iterate' : null;
    if (!want || want === c.status) continue;
    const actions: ActionSpec[] = [{ type: 'update_campaign', campaignId: c.id, changes: { status: want } }];
    let rec = '';
    if (want === 'stop') {
      const free = Math.max(0, c.budget - c.spendToDate);
      if (dest && free >= 1000 && !s.isPostFest) {
        actions.push({ type: 'reallocate_budget', fromCampaignId: c.id, toCampaignId: dest.id, amount: free });
        rec = `Stop ${c.name} and move its unspent ${inrC(free)} to ${dest.name} (${(dest.cashRoi ?? 0).toFixed(0)}× cash ROI).`;
      } else rec = `Stop ${c.name}; route any positive replies to the package menu.`;
    } else if (want === 'scale') rec = `Mark ${c.name} as Scale; it clears every scale threshold.`;
    else rec = `Mark ${c.name} as Iterate and apply the ${c.strategyName} change playbook.`;
    items.push({
      id: `Q-${c.id}-${want}`,
      severity: want === 'stop' ? 'high' : want === 'iterate' ? 'medium' : 'low',
      kind: 'threshold',
      verdict: c.verdict,
      title: `${c.name}: ${want === 'stop' ? 'Stop' : want === 'scale' ? 'Scale' : 'Iterate'} (currently ${c.status})`,
      evidence: c.reasons,
      recommendation: rec,
      entity: { type: 'campaign', id: c.id },
      actions,
    });
  }

  const overdue = s.tranches.filter((t) => t.status === 'overdue').sort((x, y) => y.amount - x.amount);
  if (overdue.length && !s.isPostFest) {
    const open = new Set(
      s.state.plan.tasks.filter((t) => t.status !== 'done' && t.linked?.type === 'tranche').map((t) => t.linked!.id),
    );
    const todo = overdue.filter((t) => !open.has(t.id));
    if (todo.length)
      items.push({
        id: 'Q-overdue',
        severity: 'high',
        kind: 'collections',
        title: `${overdue.length} overdue tranche(s) worth ${inrC(sum(overdue.map((t) => t.amount)))}`,
        evidence: overdue.slice(0, 5).map((t) => `${t.brandName} · ${t.label} ${inrC(t.amount)} · ${t.daysOverdue}d overdue`),
        recommendation: 'Create a collection call task for each overdue tranche, owned by the deal owner, due tomorrow.',
        actions: todo.slice(0, 6).map((t) => ({
          type: 'create_task' as const,
          title: `Collect overdue ${t.label.toLowerCase()} — ${t.brandName} (${inrC(t.amount)})`,
          ownerId: t.ownerId || 'T03',
          dueAt: due,
          priority: 'high' as const,
          linked: { type: 'tranche' as const, id: t.id },
          detail: `${t.daysOverdue} days overdue; due ${t.dueAt}.`,
        })),
      });
  }

  const stalled = s.opps.filter((o) => o.isOpen && o.daysInStage > a.stallDays).sort((x, y) => y.proposedValue - x.proposedValue);
  if (stalled.length) {
    const open = new Set(s.state.plan.tasks.filter((t) => t.status !== 'done' && t.linked?.type === 'opportunity').map((t) => t.linked!.id));
    const todo = stalled.filter((o) => !open.has(o.id));
    if (todo.length)
      items.push({
        id: 'Q-stalled',
        severity: 'medium',
        kind: 'stalled',
        title: `${stalled.length} open deal(s) stalled > ${a.stallDays} days (${inrC(sum(stalled.map((o) => o.proposedValue)))})`,
        evidence: stalled.slice(0, 5).map((o) => `${o.brandName} · ${o.stage.replace('_', ' ')} for ${Math.floor(o.daysInStage)}d · ${inrC(o.proposedValue)}`),
        recommendation: s.isPostFest
          ? 'Fest is over: close these out as lost or roll them into next edition pipeline.'
          : 'Send a time-boxed final offer (package + advance discount) or close as lost to clean the forecast.',
        actions: todo.slice(0, 5).map((o) => ({
          type: 'create_task' as const,
          title: `Final offer or close-out — ${o.brandName} (${inrC(o.proposedValue)})`,
          ownerId: o.ownerId || 'T01',
          dueAt: due,
          priority: 'medium' as const,
          linked: { type: 'opportunity' as const, id: o.id },
          detail: `${o.stage.replace('_', ' ')} for ${Math.floor(o.daysInStage)} days.`,
        })),
      });
  }

  const k = kpis(s);
  const coverage = k.targetBase ? k.projected.total / k.targetBase : 1;
  if (!s.isPostFest && coverage < s.state.plan.thresholds.coverageStop && s.daysToFest <= 21) {
    items.push({
      id: 'Q-coverage',
      severity: 'high',
      kind: 'coverage',
      title: `Projected cash before the festival covers ${pct(coverage)} of the base target`,
      evidence: [
        `Collected ${inrC(k.projected.collected)} + expected receivables ${inrC(k.projected.receivables)} + expected pipeline ${inrC(k.projected.pipeline)} = ${inrC(k.projected.total)}`,
        `Base target ${inrC(k.targetBase)}; ${Math.max(0, Math.ceil(s.daysToFest))} day(s) to fest`,
      ],
      recommendation: 'Concentrate every owner on collections and negotiating-stage cash deals; offer early-pay discount on all open invoices.',
      actions: [
        {
          type: 'create_task',
          title: 'Offer 2% early-pay discount on every open invoice due before the fest',
          ownerId: 'T03',
          dueAt: due,
          priority: 'high',
          linked: { type: 'strategy', id: 'S3' },
          detail: `Coverage ${pct(coverage)} below ${pct(s.state.plan.thresholds.coverageStop)} line.`,
        },
      ],
    });
  }
  const sev = { high: 0, medium: 1, low: 2 };
  return items.sort((x, y) => sev[x.severity] - sev[y.severity]);
}

export function verdictLabel(v: Verdict): string {
  return { scale: 'Scale', iterate: 'Iterate', stop: 'Stop', hold: 'Hold', escalate: 'Escalate', on_track: 'On track' }[v];
}
