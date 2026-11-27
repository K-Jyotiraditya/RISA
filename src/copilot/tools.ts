import type { AppState, Stage, StrategyId } from '../engine/types';
import { store } from '../store/store';
import type { Mutation } from '../store/mutations';
import { applyAction, MutationError } from '../store/mutations';
import type { Snapshot } from '../engine/snapshot';
import {
  campaignMetrics,
  collections,
  decisionQueue,
  engagementLadder,
  filterOpps,
  funnel,
  kpis,
  oppExpectation,
  stageLeakage,
  strategyMetrics,
  varianceDrivers,
  type ActionSpec,
  type Filter,
} from '../engine/metrics';
import { runModel, scenarioFrom, type Scenario } from '../engine/model';
import { isIsoDate, istDate, ms } from '../engine/time';
import { inrC, pct, sum } from '../engine/format';
import { resolveBrand, resolveCampaign, resolveIndustry, resolveOpportunity, resolveOwner, resolveStrategy, type Resolved } from './resolve';

export type Provenance = 'dataset' | 'simulated' | 'assumption' | 'derived';

export interface ToolResult {
  ok: boolean;
  data: unknown;
  provenance: Provenance[];
  error?: string;
}

export interface PendingAction {
  id: string;
  mutation: Mutation;
  title: string;
  lines: string[];
  rationale: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'failed';
  resultSummary?: string;
  delta?: { label: string; before: string; after: string }[];
}

const r1 = (n: number | null | undefined, d = 3) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const money = (n: number) => Math.round(n);

class ToolError extends Error {}

function need(r: Resolved | null): string | undefined {
  if (!r) return undefined;
  if (!r.ok) throw new ToolError(`${r.error}.${r.candidates ? ` Options: ${r.candidates.join('; ')}` : ''}`);
  return r.id;
}

function snapAt(asOf?: string): Snapshot {
  const st = store.getState();
  if (asOf && !isIsoDate(asOf)) throw new ToolError(`as_of must be YYYY-MM-DD (got "${asOf}")`);
  return store.snapshot(asOf ?? st.settings.asOf);
}

function coverageNote(s: Snapshot): string | null {
  const start = s.state.source.event[0].history_start.slice(0, 10);
  if (s.asOf < start) return `Snapshot ${s.asOf} is before records begin (${start}); everything is empty.`;
  if (s.asOf > s.historyEnd) return `Snapshot ${s.asOf} is after the last recorded day (${s.historyEnd}); no newer records exist.`;
  return null;
}

function filterFrom(st: AppState, i: Record<string, unknown>): Filter {
  return {
    campaignId: need(resolveCampaign(st, i.campaign as string)),
    strategyId: need(resolveStrategy(st, i.strategy as string)),
    ownerId: need(resolveOwner(st, i.owner as string)),
    industry: need(resolveIndustry(i.industry as string)),
  };
}

// ---------------------------------------------------------------------------
export function calibratedScenario(s: Snapshot): { scenario: Scenario; notes: string[] } {
  const st = s.state;
  const sc = scenarioFrom(st.plan.strategies, 'base');
  const notes: string[] = [];
  for (const m of strategyMetrics(s)) {
    const p = sc[m.strategy.id as StrategyId];
    const o = m.observed;
    if (m.strategy.id === 'S3' || m.strategy.id === 'S4') continue;
    if (m.prospects >= 10 && o.convRate !== null) p.convRate = o.convRate;
    if (m.conversations >= 10 && o.proposalRate !== null) p.proposalRate = o.proposalRate;
    if (m.proposals >= 5 && o.closeRate !== null) p.closeRate = o.closeRate;
    if (m.signedCashCount >= 3 && o.avgDeal !== null) p.avgDeal = o.avgDeal;
    notes.push(
      `${m.strategy.id}: conv ${pct(p.convRate)}, proposal ${pct(p.proposalRate)}, close ${pct(p.closeRate)}, avg deal ${inrC(p.avgDeal)} (observed where n is sufficient)`,
    );
  }
  return { scenario: sc, notes };
}

function modelSummary(res: ReturnType<typeof runModel>) {
  return {
    totals: {
      projected_prefest_cash: money(res.totals.cash),
      contracted: money(res.totals.contracted),
      signed_deals: r1(res.totals.signed, 1),
      prospects: r1(res.totals.prospects, 0),
      budget: money(res.totals.budget),
      budget_utilization: r1(res.totals.budgetUtilization),
      team_hours: Math.round(res.totals.hours),
      hours_utilization: r1(res.totals.hoursUtilization),
      roi_cash_per_rupee: r1(res.totals.roi, 1),
      desk_uplift_pp: r1(res.totals.deskUplift),
    },
    by_strategy: res.rows.map((r) => ({
      id: r.id,
      name: r.name,
      enabled: r.enabled,
      budget: money(r.budget),
      prospects: r1(r.prospects, 0),
      signed: r1(r.signed, 1),
      contracted: money(r.contracted),
      prefest_cash: money(r.cash),
      race_score: r1(r.race, 2),
      race_rank: r.rank,
    })),
  };
}

// ---------------------------------------------------------------------------
type Exec = (i: Record<string, unknown>) => ToolResult;

const tools: Record<string, Exec> = {
  get_overview: (i) => {
    const s = snapAt(i.as_of as string);
    const k = kpis(s);
    return {
      ok: true,
      provenance: ['dataset', 'simulated', 'assumption'],
      data: {
        snapshot: s.asOf,
        event: `${s.eventName} opens ${istDate(s.festStart)} 10:00 IST`,
        days_to_fest: r1(k.daysToFest, 1),
        post_fest: k.isPostFest,
        coverage_note: coverageNote(s),
        cash_collected_prefest: { value: k.cashPreFest, provenance: 'simulated collections ledger, net of 2% TDS' },
        cash_collected_to_date: { value: k.cashToDate, provenance: 'simulated' },
        target_base: { value: k.targetBase, provenance: 'assumption (strategy model)' },
        target_stretch: { value: k.targetStretch, provenance: 'assumption (strategy model)' },
        progress_vs_base: r1(k.progressBase),
        contracted_cash: { value: k.contractedCash, deals: k.signedCashCount, provenance: 'dataset (confirmed_value_inr, support_type=cash)' },
        contracted_in_kind: { value: k.contractedInKind, deals: k.signedInKindCount, provenance: 'dataset (not cash)' },
        open_receivables_due_prefest: { value: k.receivablePreFest, provenance: 'simulated' },
        overdue: { value: k.overdueAmount, tranches: k.overdueCount, provenance: 'simulated' },
        open_pipeline: { value: k.openPipeline, provenance: 'dataset (proposed_value_inr of open deals)' },
        weighted_pipeline: { value: money(k.weightedPipeline), provenance: 'derived: dataset values × assumed stage probabilities' },
        projected_prefest_cash: {
          collected: k.projected.collected,
          expected_receivables: money(k.projected.receivables),
          expected_pipeline_cash: money(k.projected.pipeline),
          total: money(k.projected.total),
          gap_to_base: money(k.gapToBase),
          provenance: 'derived: simulated ledger + assumption probabilities',
        },
        funnel: { prospects: k.prospects, signed: k.signed, prospect_to_signed: r1(k.funnelConversion), proposal_to_signed: r1(k.proposalToSigned), provenance: 'dataset' },
        budget: {
          total: k.totalBudget,
          allocated: k.allocatedBudget,
          spend_to_date: k.spendToDate,
          remaining: k.remainingBudget,
          provenance: 'simulated (dataset has no spend); spend accrues pro-rata over each campaign window',
        },
        dataset_plan_targets: k.datasetTarget
          ? {
              version: k.datasetTarget.version,
              effective_at: k.datasetTarget.effectiveAt,
              qualified_brands: { actual: k.qualifiedBrands, goal: k.datasetTarget.qualifiedGoal },
              confirmed_partnerships: { actual: k.confirmedPartnerships, goal: k.datasetTarget.confirmedGoal },
              provenance: 'dataset',
            }
          : 'No dataset target version is effective yet at this date',
        data_quality: {
          duplicate_import_rows_removed: s.quality.duplicates,
          records_after_snapshot_excluded: s.quality.excludedAfterCutoff,
          live_edits_in_source_tables: s.quality.userRecords,
        },
      },
    };
  },

  get_funnel: (i) => {
    const st = store.getState();
    const s = snapAt(i.as_of as string);
    const f = filterFrom(st, i);
    const stages = funnel(s, f).map((x) => ({
      stage: x.label,
      count: x.count,
      unit: x.unit,
      value_inr: x.value === null ? null : money(x.value),
      conversion_from_previous: r1(x.conv),
      avg_days_from_previous: r1(x.avgDays, 1),
      definition: x.note,
    }));
    return {
      ok: true,
      provenance: ['dataset', 'simulated'],
      data: {
        snapshot: s.asOf,
        filter: Object.fromEntries(Object.entries(f).filter(([, v]) => v)),
        stages,
        notes: [
          'Prospects/Conversations are brands (attributed to the campaign on their latest qualification record); Proposals/Signed are opportunities (originating campaign).',
          'Cash stage is the SIMULATED collections ledger; all other stages are DATASET records.',
          f.ownerId ? 'Owner filter: brand stages use the brand owner, deal stages use the opportunity owner (different populations in the dataset).' : null,
          coverageNote(s),
        ].filter(Boolean),
      },
    };
  },

  get_campaigns: (i) => {
    const st = store.getState();
    const s = snapAt(i.as_of as string);
    const sid = need(resolveStrategy(st, i.strategy as string));
    const cid = need(resolveCampaign(st, i.campaign as string));
    let rows = campaignMetrics(s).filter((c) => (!sid || c.strategyId === sid) && (!cid || c.id === cid));
    const key = (i.sort_by as string) ?? 'cash';
    const val = (c: (typeof rows)[number]) =>
      ({ cash: c.cashPreFest, signed: c.signed, roi: c.cashRoi ?? -1, variance: c.variance, spend: c.spendToDate, proposals: c.proposals, touches: c.touches })[key] ?? 0;
    rows = [...rows].sort((a, b) => (val(b) as number) - (val(a) as number));
    return {
      ok: true,
      provenance: ['dataset', 'simulated', 'assumption'],
      data: {
        snapshot: s.asOf,
        rows: rows.map((c) => ({
          id: c.id,
          name: c.name,
          strategy: c.strategyId,
          owner: c.ownerName,
          status: c.status,
          budget: c.budget,
          spend_to_date: c.spendToDate,
          touches: c.touches,
          positive_replies: c.positiveReplies,
          meetings_held: c.meetings,
          prospects: c.prospects,
          conversations: c.conversations,
          conversation_rate: r1(c.convRate),
          proposals: c.proposals,
          signed: c.signed,
          proposal_to_signed: r1(c.signedRate),
          signed_cash_value: c.signedCash,
          signed_in_kind_value: c.signedInKind,
          lost_or_withdrawn: c.lost,
          open_deals: c.openCount,
          open_value: c.openValue,
          stalled_open: c.stalledCount,
          cash_collected_prefest: c.cashPreFest,
          projected_prefest_cash: money(c.projectedCash),
          cash_target: c.cashTarget,
          variance_vs_target: money(c.variance),
          contracted_cash_per_rupee_spent: r1(c.cashRoi, 1),
          advance_clearance: r1(c.advanceClearance),
          verdict: c.verdict,
          verdict_reasons: c.reasons,
        })),
        provenance_detail:
          'Touches/replies/meetings/proposals/signed are DATASET. Budget, spend and cash collected are SIMULATED. Cash targets and verdict thresholds are ASSUMPTIONS.',
      },
    };
  },

  get_strategies: (i) => {
    const s = snapAt(i.as_of as string);
    const st = s.state;
    const model = runModel(st.plan.strategies, scenarioFrom(st.plan.strategies, 'base'), st.plan.assumptions);
    return {
      ok: true,
      provenance: ['dataset', 'simulated', 'assumption'],
      data: {
        snapshot: s.asOf,
        prioritization: 'RACE = (expected pre-fest cash × confidence) ÷ (budget + team hours × ₹400). Higher = better risk-adjusted cash per rupee of resources.',
        strategies: strategyMetrics(s).map((m) => {
          const mr = model.rows.find((r) => r.id === m.strategy.id)!;
          return {
            id: m.strategy.id,
            name: m.strategy.name,
            bet: m.strategy.bet,
            status: m.strategy.status,
            live_verdict: m.verdict,
            campaigns: m.campaigns.map((c) => `${c.id} ${c.name} (${c.verdict})`),
            plan_prefest_cash_assumption: money(m.planCash),
            actual_cash_collected_prefest: m.cashPreFest,
            projected_prefest_cash: money(m.projectedCash),
            signed_cash_value: m.signedCash,
            budget_allocated: m.budget,
            plan_budget: m.planBudget,
            spend_to_date: m.spendToDate,
            observed_rates: Object.fromEntries(Object.entries(m.observed).map(([k, v]) => [k, r1(v as number | null)])),
            model_rates_assumption: {
              convRate: m.strategy.base.convRate,
              proposalRate: m.strategy.base.proposalRate,
              closeRate: m.strategy.base.closeRate,
              avgDeal: m.strategy.base.avgDeal,
              collectRate: m.strategy.base.collectRate,
            },
            race_score: r1(mr.race, 2),
            race_rank: mr.rank,
            confidence: m.strategy.confidence,
            thresholds: m.strategy.thresholds,
          };
        }),
      },
    };
  },

  find_opportunities: (i) => {
    const st = store.getState();
    const s = snapAt(i.as_of as string);
    const f = filterFrom(st, i);
    let os = filterOpps(s, f);
    const stage = i.stage as string | undefined;
    if (stage === 'open') os = os.filter((o) => o.isOpen);
    else if (stage === 'closed') os = os.filter((o) => !o.isOpen);
    else if (stage) os = os.filter((o) => o.stage === stage);
    if (i.brand) {
      const q = String(i.brand).toLowerCase();
      os = os.filter((o) => o.brandName.toLowerCase().includes(q) || o.brandId.toLowerCase() === q || o.id.toLowerCase() === q);
      if (!os.length) {
        const b = resolveBrand(st, i.brand as string);
        if (b && !b.ok) throw new ToolError(b.error);
      }
    }
    if (i.support_type) os = os.filter((o) => o.supportType === i.support_type);
    if (typeof i.min_value === 'number') os = os.filter((o) => o.proposedValue >= (i.min_value as number));
    if (i.stalled_only) os = os.filter((o) => o.isOpen && o.daysInStage > st.plan.assumptions.stallDays);
    const sort = (i.sort_by as string) ?? 'value';
    os = [...os].sort((a, b) =>
      sort === 'days_in_stage' ? b.daysInStage - a.daysInStage : sort === 'created' ? ms(b.createdAt) - ms(a.createdAt) : b.proposedValue - a.proposedValue,
    );
    const limit = Math.min(Number(i.limit ?? 25), 60);
    return {
      ok: true,
      provenance: ['dataset'],
      data: {
        snapshot: s.asOf,
        count: os.length,
        total_proposed_value: sum(os.map((o) => o.proposedValue)),
        total_confirmed_value: sum(os.map((o) => o.confirmedValue)),
        by_stage: os.reduce<Record<string, number>>((acc, o) => ((acc[o.stage] = (acc[o.stage] ?? 0) + 1), acc), {}),
        rows: os.slice(0, limit).map((o) => ({
          id: o.id,
          brand: o.brandName,
          industry: o.industry,
          stage: o.stage,
          stage_since: o.stageAt.slice(0, 10),
          days_in_stage: r1(o.daysInStage, 1),
          proposed_value: o.proposedValue,
          confirmed_value: o.confirmedValue,
          support_type: o.supportType,
          owner: o.ownerName,
          campaign: s.campaignById.get(o.campaignId)?.name ?? o.campaignId,
          strategy: o.strategyId,
          expected_prefest_cash: money(oppExpectation(o, s).preFestCash),
          later_versions_hidden_by_snapshot: o.laterVersionsHidden,
          origin: o.origin,
        })),
        truncated: os.length > limit,
      },
    };
  },

  find_brands: (i) => {
    const st = store.getState();
    const s = snapAt(i.as_of as string);
    const cid = need(resolveCampaign(st, i.campaign as string));
    const oid = need(resolveOwner(st, i.owner as string));
    const ind = need(resolveIndustry(i.industry as string));
    let bs = s.brands;
    if (cid) bs = bs.filter((b) => b.campaignId === cid);
    if (oid) bs = bs.filter((b) => b.ownerId === oid);
    if (ind) bs = bs.filter((b) => b.industry === ind);
    if (i.qualification_status) bs = bs.filter((b) => b.qualStatus === i.qualification_status);
    if (typeof i.has_conversation === 'boolean') bs = bs.filter((b) => b.conversation === i.has_conversation);
    if (i.brand) {
      const q = String(i.brand).toLowerCase();
      bs = bs.filter((b) => b.name.toLowerCase().includes(q) || b.id.toLowerCase() === q);
      if (!bs.length) throw new ToolError(`No brand matching "${i.brand}" exists in the dataset as of ${s.asOf}`);
    }
    const limit = Math.min(Number(i.limit ?? 25), 80);
    return {
      ok: true,
      provenance: ['dataset'],
      data: {
        snapshot: s.asOf,
        count: bs.length,
        by_status: bs.reduce<Record<string, number>>((acc, b) => ((acc[b.qualStatus ?? 'none'] = (acc[b.qualStatus ?? 'none'] ?? 0) + 1), acc), {}),
        by_industry: bs.reduce<Record<string, number>>((acc, b) => ((acc[b.industry] = (acc[b.industry] ?? 0) + 1), acc), {}),
        with_conversation: bs.filter((b) => b.conversation).length,
        rows: bs.slice(0, limit).map((b) => ({
          id: b.id,
          brand: b.name,
          industry: b.industry,
          owner: b.ownerName,
          qualification: b.qualStatus,
          qualification_since: b.qualAt?.slice(0, 10),
          reason: b.qualReason,
          campaign: s.campaignById.get(b.campaignId ?? '')?.name ?? b.campaignId,
          conversation: b.conversation,
          positive_reply: b.positiveReply,
          meeting_held: b.meetingHeld,
          opted_out_contact: b.optOut,
        })),
        truncated: bs.length > limit,
      },
    };
  },

  count_interactions: (i) => {
    const st = store.getState();
    const s = snapAt(i.as_of as string);
    const cid = need(resolveCampaign(st, i.campaign as string));
    let xs = s.interactions;
    if (i.from) {
      if (!isIsoDate(i.from as string)) throw new ToolError('from must be YYYY-MM-DD');
      xs = xs.filter((x) => ms(x.occurred_at) >= ms(i.from as string));
    }
    if (cid) xs = xs.filter((x) => x.sponsor_campaign_id === cid);
    if (i.event_type) xs = xs.filter((x) => x.event_type === i.event_type);
    if (i.outcome) xs = xs.filter((x) => x.outcome === i.outcome);
    if (i.brand) {
      const q = String(i.brand).toLowerCase();
      xs = xs.filter((x) => x.brand_name.toLowerCase().includes(q));
    }
    const g = (i.group_by as string) ?? 'event_type';
    const keyOf = (x: (typeof xs)[number]) => {
      if (g === 'campaign') return x.campaign_name;
      if (g === 'outcome') return `${x.event_type}:${x.outcome}`;
      if (g === 'owner') return st.plan.people.find((p) => p.id === x.owner_id)?.name ?? x.owner_id;
      if (g === 'week') {
        const d = new Date(ms(x.occurred_at));
        const day = (d.getUTCDay() + 6) % 7;
        return `week of ${istDate(ms(x.occurred_at) - day * 86_400_000)}`;
      }
      return x.event_type;
    };
    const groups: Record<string, number> = {};
    for (const x of xs) groups[keyOf(x)] = (groups[keyOf(x)] ?? 0) + 1;
    return {
      ok: true,
      provenance: ['dataset'],
      data: {
        snapshot: s.asOf,
        total_events: xs.length,
        distinct_brands: new Set(xs.map((x) => x.brand_id)).size,
        distinct_attempts: new Set(xs.map((x) => x.attempt_id)).size,
        grouped_by: g,
        groups,
        note: 'Import-retry duplicates removed by interaction_id. A reply is a contact signal, not qualification or a confirmed partnership.',
      },
    };
  },

  get_collections: (i) => {
    const st = store.getState();
    const s = snapAt(i.as_of as string);
    const c = collections(s);
    const cid = need(resolveCampaign(st, i.campaign as string));
    const oid = need(resolveOwner(st, i.owner as string));
    let trs = c.tranches;
    if (cid) trs = trs.filter((t) => t.campaignId === cid);
    if (oid) trs = trs.filter((t) => t.ownerId === oid);
    if (i.brand) trs = trs.filter((t) => t.brandName.toLowerCase().includes(String(i.brand).toLowerCase()));
    const stt = i.status as string | undefined;
    if (stt === 'open') trs = trs.filter((t) => t.status === 'invoiced' || t.status === 'overdue' || t.status === 'scheduled');
    else if (stt) trs = trs.filter((t) => t.status === stt);
    return {
      ok: true,
      provenance: ['simulated'],
      data: {
        snapshot: s.asOf,
        provenance_warning:
          'SIMULATED ledger: the dataset reports confirmed values only and states they are not proof of bank receipt. Receipts were generated deterministically from stated payment-term assumptions (50% advance due 15 days after invoice, balance due 3 days pre-fest, 2% TDS).',
        summary: {
          received_prefest_net: c.receivedPreFest,
          received_to_date_net: c.receivedTotal,
          tds_withheld: c.tdsWithheld,
          open_invoiced_not_due: c.invoicedOpen,
          overdue: c.overdue,
          overdue_count: c.overdueCount,
          scheduled_not_invoiced: c.scheduled,
          due_after_fest: c.dueAfterFest,
          voided: c.voided,
          advance_clearance_rate: r1(c.advanceClearance),
          median_days_invoice_to_cash: r1(c.medianDaysToCash, 1),
          realization_gross_prefest_over_signed_cash: r1(c.realization),
          signed_cash: c.signedCash,
        },
        tranches: trs.slice(0, 60).map((t) => ({
          id: t.id,
          brand: t.brandName,
          opportunity: t.oppId,
          label: t.label,
          amount: t.amount,
          status: t.status,
          invoiced: t.invoicedAt.slice(0, 10),
          due: t.dueAt,
          received: t.receivedAt?.slice(0, 10) ?? null,
          received_net: t.receivedAmount,
          days_overdue: t.daysOverdue,
          received_before_fest: t.preFest,
          owner: st.plan.people.find((p) => p.id === t.ownerId)?.name ?? t.ownerId,
        })),
        count: trs.length,
      },
    };
  },

  diagnose: (i) => {
    const st = store.getState();
    const s = snapAt(i.as_of as string);
    const sid = need(resolveStrategy(st, i.strategy as string));
    const cid = need(resolveCampaign(st, i.campaign as string));
    const f: Filter = cid ? { campaignId: cid } : sid ? { strategyId: sid } : {};
    const v = varianceDrivers(s);
    const leaks = stageLeakage(s, f);
    const ladder = engagementLadder(s, f);
    const worstDriver = [...v.drivers].sort((a, b) => a.effect - b.effect)[0];
    const worstStage = [...leaks].sort((a, b) => b.stalledValue - a.stalledValue)[0];
    const sm = strategyMetrics(s);
    const c = collections(s);
    return {
      ok: true,
      provenance: ['dataset', 'simulated', 'assumption'],
      data: {
        snapshot: s.asOf,
        cash_variance_vs_plan: {
          plan_to_date_assumption: money(v.planCash),
          actual_prefest_cash: money(v.actualCash),
          gap: money(v.actualCash - v.planCash),
          drivers: v.drivers.map((d) => ({ driver: d.label, plan: r1(d.plan, 3), actual: r1(d.actual, 3), cash_effect_inr: money(d.effect) })),
          method: 'Sequential substitution on Cash = prospects × conv × proposal × close × avg deal × realization; effects sum exactly to the gap. ' + v.note,
        },
        biggest_negative_driver: worstDriver ? `${worstDriver.label}: ${inrC(worstDriver.effect)}` : null,
        stage_leakage: leaks.map((l) => ({
          stage: l.stage,
          entered: l.entered,
          advanced: l.advanced,
          advance_rate: r1(l.advanceRate),
          lost_here: l.lost,
          still_open: l.stillOpen,
          stalled: l.stalled,
          stalled_value: l.stalledValue,
          mean_days_in_stage_historical: r1(l.meanDwell, 1),
          median_days_open_deals_have_waited: r1(l.medianOpenDwell, 1),
        })),
        largest_stall: worstStage && worstStage.stalledValue > 0 ? `${worstStage.stage}: ${worstStage.stalled} deals, ${inrC(worstStage.stalledValue)} stalled` : null,
        engagement_ladder_brands: ladder,
        signed_to_cash: {
          signed_cash: c.signedCash,
          received_prefest_net: c.receivedPreFest,
          overdue: c.overdue,
          open_not_due: c.invoicedOpen,
          due_after_fest: c.dueAfterFest,
          voided: c.voided,
          provenance: 'simulated',
        },
        campaign_focus: cid
          ? (() => {
              const c = campaignMetrics(s).find((x) => x.id === cid)!;
              return {
                campaign: `${c.id} ${c.name}`,
                funnel: funnel(s, { campaignId: cid }).map((x) => ({ stage: x.label, count: x.count, conversion: r1(x.conv) })),
                verdict: c.verdict,
                verdict_reasons: c.reasons,
                touches: c.touches,
                positive_replies: c.positiveReplies,
                meetings: c.meetings,
                open_deals: c.openCount,
                stalled_open: c.stalledCount,
                open_value: c.openValue,
              };
            })()
          : undefined,
        strategy_signals: sm.map((m) => ({
          id: m.strategy.id,
          verdict: m.verdict,
          proposals: m.proposals,
          signed: m.signed,
          observed_close_rate: r1(m.observed.closeRate),
          model_close_rate: m.strategy.base.closeRate,
        })),
      },
    };
  },

  get_decision_queue: (i) => {
    const s = snapAt(i.as_of as string);
    return {
      ok: true,
      provenance: ['dataset', 'simulated', 'assumption'],
      data: {
        snapshot: s.asOf,
        items: decisionQueue(s).map((q) => ({
          id: q.id,
          severity: q.severity,
          title: q.title,
          evidence: q.evidence,
          recommendation: q.recommendation,
          actions: q.actions,
        })),
        thresholds: s.state.plan.thresholds,
      },
    };
  },

  run_scenario: (i) => {
    const st = store.getState();
    const s = snapAt();
    const mode = (i.mode as string) ?? 'base';
    let sc: Scenario;
    let notes: string[] = [];
    if (mode === 'live_calibrated') ({ scenario: sc, notes } = calibratedScenario(s));
    else sc = scenarioFrom(st.plan.strategies, mode === 'stretch' ? 'stretch' : 'base');
    const applied: string[] = [];
    for (const c of (i.changes as { strategy: string; field: string; value: number | boolean }[]) ?? []) {
      const id = need(resolveStrategy(st, c.strategy)) as StrategyId;
      const p = sc[id] as unknown as Record<string, number | boolean>;
      if (!(c.field in p)) throw new ToolError(`Unknown field ${c.field}`);
      p[c.field] = c.field === 'enabled' ? Boolean(c.value) : Number(c.value);
      applied.push(`${id}.${c.field} = ${c.value}`);
    }
    for (const mv of (i.budget_moves as { from_strategy: string; to_strategy: string; amount: number }[]) ?? []) {
      const a = need(resolveStrategy(st, mv.from_strategy)) as StrategyId;
      const b = need(resolveStrategy(st, mv.to_strategy)) as StrategyId;
      const amt = Math.min(mv.amount, sc[a].budget);
      sc[a].budget -= amt;
      sc[b].budget += amt;
      applied.push(`moved ${inrC(amt)} ${a} → ${b}`);
    }
    const res = runModel(st.plan.strategies, sc, st.plan.assumptions);
    const base = runModel(st.plan.strategies, scenarioFrom(st.plan.strategies, 'base'), st.plan.assumptions);
    return {
      ok: true,
      provenance: ['assumption'],
      data: {
        mode,
        calibration_notes: notes,
        applied_changes: applied,
        scenario: modelSummary(res),
        base_case: { projected_prefest_cash: money(base.totals.cash), contracted: money(base.totals.contracted) },
        delta_vs_base: money(res.totals.cash - base.totals.cash),
        targets: st.plan.targets,
        warning: 'Projection from the strategy funnel model; parameters are assumptions unless marked observed.',
      },
    };
  },

  compare_baseline: (i) => {
    const st = store.getState();
    const asOf = (i.as_of as string) ?? st.settings.asOf;
    const live = kpis(store.snapshot(asOf, 'live'));
    const base = kpis(store.snapshot(asOf, 'baseline'));
    const keys: [keyof typeof live, string][] = [
      ['cashPreFest', 'Cash collected pre-fest'],
      ['contractedCash', 'Contracted cash'],
      ['contractedInKind', 'Contracted in-kind'],
      ['signed', 'Signed deals'],
      ['weightedPipeline', 'Weighted pipeline'],
      ['overdueAmount', 'Overdue'],
      ['allocatedBudget', 'Allocated budget'],
      ['spendToDate', 'Spend to date'],
      ['targetBase', 'Base cash target'],
      ['qualifiedBrands', 'Qualified brands'],
    ];
    return {
      ok: true,
      provenance: ['dataset', 'simulated'],
      data: {
        snapshot: asOf,
        kpi_deltas: keys.map(([k, label]) => ({ metric: label, baseline: base[k], live: live[k], delta: (live[k] as number) - (base[k] as number) })),
        projected_total: { baseline: money(base.projected.total), live: money(live.projected.total) },
        changes_logged: st.audit.slice(0, 40).map((a) => ({ at: a.at, by: a.actor, change: a.summary })),
        change_count: st.audit.length,
      },
    };
  },

  list_tasks: (i) => {
    const st = store.getState();
    const oid = need(resolveOwner(st, i.owner as string));
    const asOf = st.settings.asOf;
    let ts = st.plan.tasks;
    if (oid) ts = ts.filter((t) => t.ownerId === oid);
    if (i.status === 'open') ts = ts.filter((t) => t.status !== 'done');
    else if (i.status) ts = ts.filter((t) => t.status === i.status);
    if (i.overdue_only) ts = ts.filter((t) => t.status !== 'done' && t.dueAt < asOf);
    if (i.linked_id) ts = ts.filter((t) => t.linked?.id === i.linked_id);
    return {
      ok: true,
      provenance: ['simulated'],
      data: {
        operating_date: asOf,
        count: ts.length,
        overdue: ts.filter((t) => t.status !== 'done' && t.dueAt < asOf).length,
        tasks: ts.map((t) => ({
          id: t.id,
          title: t.title,
          owner: st.plan.people.find((p) => p.id === t.ownerId)?.name ?? t.ownerId,
          due: t.dueAt,
          status: t.status,
          priority: t.priority,
          linked: t.linked,
          overdue: t.status !== 'done' && t.dueAt < asOf,
          created_by: t.createdBy,
        })),
      },
    };
  },

  get_history: (i) => {
    const st = store.getState();
    const s = snapAt(i.as_of as string);
    if (i.opportunity) {
      const id = need(resolveOpportunity(st, i.opportunity as string))!;
      const o = s.oppById.get(id);
      if (!o) throw new ToolError(`Opportunity ${id} was not created yet on ${s.asOf}`);
      return {
        ok: true,
        provenance: ['dataset'],
        data: {
          snapshot: s.asOf,
          opportunity: { id: o.id, brand: o.brandName, campaign: s.campaignById.get(o.campaignId)?.name, support_type: o.supportType, created: o.createdAt.slice(0, 10) },
          versions: o.versions.map((v) => ({ date: v.at.slice(0, 16), stage: v.stage, proposed: v.proposed, confirmed: v.confirmed, owner: v.ownerName, origin: v.origin })),
          later_versions_hidden: o.laterVersionsHidden,
          tranches: s.tranches.filter((t) => t.oppId === o.id).map((t) => ({ id: t.id, label: t.label, amount: t.amount, status: t.status, due: t.dueAt, received: t.receivedAt?.slice(0, 10) ?? null })),
        },
      };
    }
    if (i.brand) {
      const id = need(resolveBrand(st, i.brand as string))!;
      const b = s.brandById.get(id);
      if (!b) throw new ToolError(`Brand ${id} was not yet in research on ${s.asOf}`);
      return {
        ok: true,
        provenance: ['dataset'],
        data: {
          snapshot: s.asOf,
          brand: { id: b.id, name: b.name, industry: b.industry, owner: b.ownerName, qualification: b.qualStatus },
          qualification_history: st.source.qualification
            .filter((q) => q.brand_id === id && ms(q.effective_at) <= s.cutoff)
            .filter((q, k, arr) => arr.findIndex((x) => x.history_id === q.history_id) === k)
            .sort((a, b2) => ms(a.effective_at) - ms(b2.effective_at))
            .map((q) => ({ date: q.effective_at.slice(0, 16), status: q.qualification_status, reason: q.reason, source: q.source_campaign_name })),
          interactions: s.interactions
            .filter((x) => x.brand_id === id)
            .map((x) => ({ date: x.occurred_at.slice(0, 16), contact: x.contact_name, campaign: x.campaign_name, event: x.event_type, outcome: x.outcome })),
          opportunities: s.opps.filter((o) => o.brandId === id).map((o) => ({ id: o.id, stage: o.stage, value: o.proposedValue })),
        },
      };
    }
    throw new ToolError('Provide opportunity or brand');
  },

  data_dictionary: () => ({
    ok: true,
    provenance: ['dataset', 'simulated', 'assumption'],
    data: {
      dataset_tables: {
        brands: '180 fictional brands: name, industry, owner, created date',
        contacts: '270 contacts: name, job title, brand (no emails or phone numbers)',
        campaigns: '6 acquisition campaigns: channel, objective, audience, owner, planned window (plans, not results)',
        interactions: '950 unique outreach/response events with outcome classifications; summaries are generic one-line notes, not transcripts',
        qualification: 'Full-state brand qualification versions (unreviewed/engaged/qualified/unqualified/dormant) with reasons',
        opportunities: '58 opportunities with support type (cash/in_kind) and originating campaign',
        opportunity_history: 'Full-state stage versions with proposed and confirmed INR values and owner',
        targets: 'Two dated plan versions: qualified brands goal and confirmed partnerships goal (no cash target)',
        activations: '3 links from confirmed sponsors to attendee campaigns (association, not causal uplift)',
      },
      simulated_layers: [
        'Collections ledger (invoices, receipts, TDS): the dataset has no payment data',
        'Campaign budgets, committed spend and team hours: the dataset has no spend data',
        'Tasks (seeded) and two planned campaigns: SC07 Cash Acceleration Desk, SC08 Category Exclusivity Bids',
      ],
      assumptions: ['Cash targets (base/stretch) from the strategy model', 'Stage win probabilities', 'Scale/Iterate/Stop thresholds', 'Days-to-close and invoice-to-cash timings', 'TDS 2% (Sec. 194C)'],
      not_available: [
        'Actual bank receipts or bank statements',
        'Contact emails, phone numbers or call/meeting transcripts',
        'Competitor festivals, competitor pricing or market share',
        'Brand marketing budgets or revenue',
        'Attendee/footfall numbers (attendee dataset not loaded here)',
        'Reasons for lost deals beyond the stage label',
        'Contract terms, deliverables or legal status',
        'Any data after 20 Apr 2025',
      ],
      definitions: {
        conversation: 'brand with a positive/neutral reply, meeting booked/held, or web inbound submission',
        proposal: 'opportunity that reached proposal_sent, negotiating or partner_confirmed',
        signed: 'opportunity whose latest stage is partner_confirmed',
        cash_collected_prefest: 'simulated receipts (net of TDS) dated before 12 Apr 2025 10:00 IST',
        stalled: 'open deal in the same stage for more than 7 days',
        snapshot: 'end of the selected day in IST; later records excluded',
      },
      people: store.getState().plan.people,
    },
  }),

  calculate: (i) => {
    const expr = String(i.expression ?? '');
    const v = safeEval(expr);
    return { ok: true, provenance: ['derived'], data: { expression: expr, result: v } };
  },

  propose_action: (i) => {
    const st = store.getState();
    const { mutation, title, lines } = buildMutation(st, String(i.action_type), (i.params as Record<string, unknown>) ?? {});
    // dry run validates against live state without committing
    try {
      applyAction(st, mutation, 'copilot');
    } catch (e) {
      throw new ToolError(e instanceof MutationError ? e.message : String(e));
    }
    const id = `ACT-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`;
    const p: PendingAction = { id, mutation, title, lines, rationale: String(i.rationale ?? ''), status: 'pending' };
    pendingActions.set(id, p);
    return {
      ok: true,
      provenance: ['derived'],
      data: { preview_id: id, status: 'awaiting_user_confirmation', change: title, details: lines, note: 'Nothing has changed yet. The user must click Confirm on the preview card.' },
    };
  },
};

export const pendingActions = new Map<string, PendingAction>();

export function buildMutation(st: AppState, type: string, p: Record<string, unknown>): { mutation: Mutation; title: string; lines: string[] } {
  const str = (k: string) => (p[k] === undefined || p[k] === null ? undefined : String(p[k]));
  const numv = (k: string) => (p[k] === undefined || p[k] === null || p[k] === '' ? undefined : Number(p[k]));
  const owner = (k: string) => need(resolveOwner(st, str(k)));
  const pn = (id?: string) => st.plan.people.find((x) => x.id === id)?.name ?? id;
  switch (type) {
    case 'create_task': {
      const ownerId = owner('owner');
      if (!ownerId) throw new ToolError('create_task needs owner');
      const due = str('due') ?? str('due_at');
      if (!due || !isIsoDate(due)) throw new ToolError('create_task needs due as YYYY-MM-DD');
      const linkedType = str('linked_type') as 'opportunity' | 'campaign' | 'strategy' | 'brand' | 'tranche' | undefined;
      const m: Mutation = {
        type: 'create_task',
        title: str('title') ?? '',
        ownerId,
        dueAt: due,
        priority: (str('priority') as 'high' | 'medium' | 'low') ?? 'medium',
        linked: linkedType && str('linked_id') ? { type: linkedType, id: str('linked_id')! } : null,
        detail: str('detail'),
      };
      return { mutation: m, title: `Create task: ${m.title}`, lines: [`Owner: ${pn(ownerId)}`, `Due: ${due}`, `Priority: ${m.priority}`, m.linked ? `Linked: ${m.linked.type} ${m.linked.id}` : ''].filter(Boolean) };
    }
    case 'update_task': {
      const id = str('task_id');
      const t = st.plan.tasks.find((x) => x.id === id);
      if (!t) throw new ToolError(`Unknown task ${id}`);
      const changes = {
        status: str('status') as 'todo' | 'in_progress' | 'blocked' | 'done' | undefined,
        ownerId: owner('owner'),
        dueAt: str('due'),
        priority: str('priority') as 'high' | 'medium' | 'low' | undefined,
      };
      return {
        mutation: { type: 'update_task', taskId: t.id, changes },
        title: `Update task ${t.id}: ${t.title}`,
        lines: [
          changes.status && `Status: ${t.status} → ${changes.status}`,
          changes.ownerId && `Owner: ${pn(t.ownerId)} → ${pn(changes.ownerId)}`,
          changes.dueAt && `Due: ${t.dueAt} → ${changes.dueAt}`,
          changes.priority && `Priority: ${t.priority} → ${changes.priority}`,
        ].filter(Boolean) as string[],
      };
    }
    case 'update_opportunity': {
      const id = need(resolveOpportunity(st, str('opportunity') ?? str('opportunity_id')));
      if (!id) throw new ToolError('update_opportunity needs opportunity');
      const s = store.snapshot();
      const o = s.oppById.get(id);
      const stage = str('stage') as Stage | undefined;
      const value = numv('proposed_value');
      const ownerId = owner('owner');
      const eff = str('effective_date');
      if (eff && !isIsoDate(eff)) throw new ToolError('effective_date must be YYYY-MM-DD');
      return {
        mutation: { type: 'update_opportunity', oppId: id, changes: { stage, proposedValue: value, ownerId }, effectiveDate: eff },
        title: `Update ${o?.brandName ?? id} (${id})`,
        lines: [
          stage && `Stage: ${o?.stage ?? '?'} → ${stage}`,
          value !== undefined && `Proposed value: ${inrC(o?.proposedValue ?? 0)} → ${inrC(value)}`,
          ownerId && `Owner: ${o?.ownerName} → ${pn(ownerId)}`,
          `Recorded as a new history version effective ${eff ?? st.settings.asOf}`,
        ].filter(Boolean) as string[],
      };
    }
    case 'update_campaign': {
      const id = need(resolveCampaign(st, str('campaign') ?? str('campaign_id')));
      if (!id) throw new ToolError('update_campaign needs campaign');
      const plan = st.plan.campaignPlans.find((x) => x.campaignId === id);
      const name = st.source.campaigns.find((c) => c.sponsor_campaign_id === id)?.campaign_name ?? id;
      const changes = {
        status: str('status') as 'active' | 'scale' | 'iterate' | 'stop' | 'paused' | 'planned' | undefined,
        budget: numv('budget'),
        priority: str('priority') as 'P1' | 'P2' | 'P3' | undefined,
        ownerId: owner('owner'),
      };
      return {
        mutation: { type: 'update_campaign', campaignId: id, changes },
        title: `Update campaign ${name}`,
        lines: [
          changes.status && `Status: ${plan?.status} → ${changes.status}`,
          changes.budget !== undefined && `Budget: ${inrC(plan?.budget ?? 0)} → ${inrC(changes.budget)}`,
          changes.priority && `Priority: ${plan?.priority} → ${changes.priority}`,
          changes.ownerId && `Owner → ${pn(changes.ownerId)}`,
        ].filter(Boolean) as string[],
      };
    }
    case 'reallocate_budget': {
      const from = need(resolveCampaign(st, str('from_campaign')));
      const to = need(resolveCampaign(st, str('to_campaign')));
      const amount = numv('amount');
      if (!from || !to || !amount) throw new ToolError('reallocate_budget needs from_campaign, to_campaign, amount');
      const n = (id: string) => st.source.campaigns.find((c) => c.sponsor_campaign_id === id)?.campaign_name ?? id;
      return { mutation: { type: 'reallocate_budget', fromCampaignId: from, toCampaignId: to, amount }, title: `Move ${inrC(amount)} budget`, lines: [`From: ${n(from)}`, `To: ${n(to)}`] };
    }
    case 'record_payment': {
      const tid = str('tranche_id');
      const t = st.plan.tranches.find((x) => x.id === tid);
      if (!t) throw new ToolError(`Unknown tranche ${tid}`);
      const d = str('received_date') ?? st.settings.asOf;
      const amt = numv('received_amount');
      return {
        mutation: { type: 'record_payment', trancheId: t.id, receivedDate: d, receivedAmount: amt },
        title: `Record payment for ${t.id}`,
        lines: [`Received ${d}`, `Amount ${inrC(amt ?? t.amount * (1 - st.plan.assumptions.tdsRate))} (net of TDS)`],
      };
    }
    case 'update_tranche': {
      const tid = str('tranche_id');
      const t = st.plan.tranches.find((x) => x.id === tid);
      if (!t) throw new ToolError(`Unknown tranche ${tid}`);
      const changes = { dueAt: str('due'), amount: numv('amount') };
      return {
        mutation: { type: 'update_tranche', trancheId: t.id, changes },
        title: `Update invoice ${t.id}`,
        lines: [changes.dueAt && `Due ${t.dueAt} → ${changes.dueAt}`, changes.amount !== undefined && `Amount ${inrC(t.amount)} → ${inrC(changes.amount)}`].filter(Boolean) as string[],
      };
    }
    default:
      throw new ToolError(`Unsupported action_type ${type}`);
  }
}

/** Confirm a pending action: commit it and report KPI deltas. */
export function confirmPending(id: string): PendingAction {
  const p = pendingActions.get(id);
  if (!p) throw new Error('This preview is no longer available');
  if (p.status !== 'pending') return p;
  try {
    const ev = store.dispatch(p.mutation, 'copilot');
    p.status = 'confirmed';
    p.resultSummary = ev.result.summary;
    p.delta = kpiDelta(ev.before, ev.after);
  } catch (e) {
    p.status = 'failed';
    p.resultSummary = e instanceof Error ? e.message : String(e);
  }
  return p;
}

export function kpiDelta(before: ReturnType<typeof kpis>, after: ReturnType<typeof kpis>) {
  const rows: { label: string; before: string; after: string }[] = [];
  const add = (label: string, a: number, b: number, f: (n: number) => string) => {
    if (Math.round(a) !== Math.round(b)) rows.push({ label, before: f(a), after: f(b) });
  };
  add('Cash collected pre-fest', before.cashPreFest, after.cashPreFest, inrC);
  add('Projected pre-fest cash', before.projected.total, after.projected.total, inrC);
  add('Contracted cash', before.contractedCash, after.contractedCash, inrC);
  add('Signed deals', before.signed, after.signed, String);
  add('Weighted pipeline', before.weightedPipeline, after.weightedPipeline, inrC);
  add('Overdue', before.overdueAmount, after.overdueAmount, inrC);
  add('Allocated budget', before.allocatedBudget, after.allocatedBudget, inrC);
  return rows;
}

export function executeTool(name: string, input: unknown): ToolResult {
  const fn = tools[name];
  if (!fn) return { ok: false, data: null, provenance: [], error: `Unknown tool ${name}` };
  try {
    return fn((input as Record<string, unknown>) ?? {});
  } catch (e) {
    return { ok: false, data: null, provenance: [], error: e instanceof Error ? e.message : String(e) };
  }
}

// ---- safe arithmetic --------------------------------------------------------------
export function safeEval(expr: string): number {
  const src = expr.replace(/,/g, '').replace(/₹/g, '').replace(/\s+/g, '');
  if (!/^[0-9+\-*/().%]*$/.test(src)) throw new ToolError('Only numbers and + - * / ( ) % are allowed');
  let pos = 0;
  const peek = () => src[pos];
  const num = (): number => {
    if (peek() === '(') {
      pos++;
      const v = add();
      if (src[pos++] !== ')') throw new ToolError('Unbalanced parentheses');
      return v;
    }
    if (peek() === '-') {
      pos++;
      return -num();
    }
    const m = src.slice(pos).match(/^\d+(\.\d+)?/);
    if (!m) throw new ToolError(`Unexpected token at ${pos}`);
    pos += m[0].length;
    let v = Number(m[0]);
    if (peek() === '%') {
      pos++;
      v /= 100;
    }
    return v;
  };
  const mul = (): number => {
    let v = num();
    while (peek() === '*' || peek() === '/') {
      const op = src[pos++];
      const r = num();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  const add = (): number => {
    let v = mul();
    while (peek() === '+' || peek() === '-') {
      const op = src[pos++];
      const r = mul();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const v = add();
  if (pos !== src.length) throw new ToolError(`Unexpected token at ${pos}`);
  return Math.round(v * 1e6) / 1e6;
}
