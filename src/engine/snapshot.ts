import type {
  AppState,
  BrandRow,
  CampaignPlan,
  CampaignRow,
  InteractionRow,
  OppHistoryRow,
  OppRow,
  QualRow,
  SourceData,
  Stage,
  Strategy,
  TargetRow,
  Tranche,
} from './types';
import { OPEN_STAGES } from './types';
import { DAY_MS, endOfDayMs, ms } from './time';

// ---------------------------------------------------------------------------
// De-duplication: identical rows re-imported with the same stable ID are
// collapsed to one (dataset source guidance). Conflicting payloads under the
// same ID are kept-first and counted so they can be surfaced.
// ---------------------------------------------------------------------------
export function dedupe<T extends object>(rows: T[], key: keyof T): { rows: T[]; dupes: number; conflicts: number } {
  const seen = new Map<unknown, string>();
  const out: T[] = [];
  let dupes = 0;
  let conflicts = 0;
  for (const r of rows) {
    const id = r[key];
    const sig = JSON.stringify(r);
    const prev = seen.get(id);
    if (prev !== undefined) {
      dupes++;
      if (prev !== sig) conflicts++;
      continue;
    }
    seen.set(id, sig);
    out.push(r);
  }
  return { rows: out, dupes, conflicts };
}

export const CONVERSATION_EVENTS = new Set(['meeting_booked', 'meeting_held', 'web_inbound']);
export const ROOT_TOUCH_EVENTS = new Set(['outreach_sent', 'introduction_received', 'web_inbound']);

export function isConversationSignal(i: InteractionRow): boolean {
  if (CONVERSATION_EVENTS.has(i.event_type)) return true;
  return i.event_type === 'replied' && (i.outcome === 'positive' || i.outcome === 'neutral');
}

export interface BrandSnap {
  id: string;
  name: string;
  industry: string;
  ownerId: string;
  ownerName: string;
  createdAt: string;
  qualStatus: string | null;
  qualAt: string | null;
  qualReason: string | null;
  campaignId: string | null; // attribution: latest qualification version's source campaign
  touched: boolean;
  touchCampaigns: string[];
  conversation: boolean;
  conversationAt: string | null;
  positiveReply: boolean;
  meetingHeld: boolean;
  optOut: boolean;
  lastTouchAt: string | null;
  origin: string;
}

export interface OppVersion {
  stage: string;
  proposed: number;
  confirmed: number;
  ownerId: string;
  ownerName: string;
  at: string;
  historyId: string;
  origin: string;
}

export interface OppSnap {
  id: string;
  name: string;
  brandId: string;
  brandName: string;
  industry: string;
  campaignId: string;
  strategyId: string | null;
  supportType: string;
  createdAt: string;
  primaryContact: string | null;
  stage: Stage;
  stageAt: string;
  daysInStage: number;
  proposedValue: number;
  confirmedValue: number;
  ownerId: string;
  ownerName: string;
  reached: Partial<Record<Stage, string>>;
  confirmedAt: string | null;
  isOpen: boolean;
  isWon: boolean;
  isClosedLost: boolean;
  everProposal: boolean;
  versions: OppVersion[];
  laterVersionsHidden: number;
  origin: string;
}

export type TrancheStatus = 'scheduled' | 'invoiced' | 'overdue' | 'received' | 'void';

export interface TrancheSnap extends Tranche {
  status: TrancheStatus;
  preFest: boolean; // received before the festival opened
  dueBeforeFest: boolean;
  daysOverdue: number;
  brandName: string;
  campaignId: string;
  strategyId: string | null;
  ownerId: string;
}

export interface CampaignSnap {
  id: string;
  name: string;
  channel: string;
  objective: string;
  audience: string;
  ownerId: string;
  ownerName: string;
  plannedStart: string;
  plannedEnd: string;
  origin: string;
  plan: CampaignPlan | null;
  strategy: Strategy | null;
}

export interface DataQuality {
  duplicates: { interactions: number; qualification: number; opportunity_history: number };
  conflicts: number;
  excludedAfterCutoff: { interactions: number; qualification: number; opportunity_history: number; brands: number };
  userRecords: number;
}

export interface Snapshot {
  asOf: string;
  cutoff: number;
  festStart: number;
  festEnd: number;
  historyEnd: string;
  daysToFest: number;
  isPostFest: boolean;
  eventName: string;
  target: TargetRow | null;
  targets: TargetRow[];
  brands: BrandSnap[];
  brandById: Map<string, BrandSnap>;
  opps: OppSnap[];
  oppById: Map<string, OppSnap>;
  interactions: InteractionRow[];
  campaigns: CampaignSnap[];
  campaignById: Map<string, CampaignSnap>;
  tranches: TrancheSnap[];
  quality: DataQuality;
  state: AppState;
}

const byTime = <T extends { _seq?: number }>(getT: (r: T) => string) => (a: T, b: T) =>
  ms(getT(a)) - ms(getT(b)) || (a._seq ?? 0) - (b._seq ?? 0);

export function cleanSource(src: SourceData) {
  const inter = dedupe(src.interactions, 'interaction_id');
  const qual = dedupe(src.qualification, 'history_id');
  const hist = dedupe(src.opportunity_history, 'history_id');
  return { inter, qual, hist };
}

export function buildSnapshot(state: AppState, asOf = state.settings.asOf): Snapshot {
  const src = state.source;
  const plan = state.plan;
  const cutoff = endOfDayMs(asOf);
  const ev = src.event[0];
  const festStart = ms(ev.event_starts_at);
  const festEnd = ms(ev.event_ends_at);

  const { inter, qual, hist } = cleanSource(src);

  // ---- campaigns -----------------------------------------------------------
  const stratById = new Map(plan.strategies.map((s) => [s.id, s]));
  const planByCampaign = new Map(plan.campaignPlans.map((p) => [p.campaignId, p]));
  const campaigns: CampaignSnap[] = src.campaigns.map((c: CampaignRow) => {
    const p = planByCampaign.get(c.sponsor_campaign_id) ?? null;
    return {
      id: c.sponsor_campaign_id,
      name: c.campaign_name,
      channel: c.channel,
      objective: c.objective,
      audience: c.audience,
      ownerId: c.owner_id,
      ownerName: c.owner_name,
      plannedStart: c.planned_start_at,
      plannedEnd: c.planned_end_at,
      origin: c._origin ?? 'source',
      plan: p,
      strategy: p ? stratById.get(p.strategyId) ?? null : null,
    };
  });
  const campaignById = new Map(campaigns.map((c) => [c.id, c]));

  // ---- interactions (actuals only, <= cutoff) --------------------------------
  const interactions = inter.rows.filter((i) => ms(i.occurred_at) <= cutoff).sort(byTime((r) => r.occurred_at));
  const excludedInter = inter.rows.length - interactions.length;

  // ---- brands ----------------------------------------------------------------
  const brandRows = src.brands.filter((b: BrandRow) => ms(b.created_at) <= cutoff);
  const qualRows = qual.rows.filter((q: QualRow) => ms(q.effective_at) <= cutoff).sort(byTime((r) => r.effective_at));
  const excludedQual = qual.rows.length - qualRows.length;
  const latestQual = new Map<string, QualRow>();
  for (const q of qualRows) latestQual.set(q.brand_id, q); // sorted asc -> last wins

  const brandAgg = new Map<
    string,
    { touch: Set<string>; conv: string | null; pos: boolean; meet: boolean; opt: boolean; last: string | null; firstCampaign: string | null }
  >();
  for (const i of interactions) {
    let a = brandAgg.get(i.brand_id);
    if (!a) {
      a = { touch: new Set(), conv: null, pos: false, meet: false, opt: false, last: null, firstCampaign: i.sponsor_campaign_id };
      brandAgg.set(i.brand_id, a);
    }
    a.touch.add(i.sponsor_campaign_id);
    a.last = i.occurred_at;
    if (!a.conv && isConversationSignal(i)) a.conv = i.occurred_at;
    if (i.event_type === 'replied' && i.outcome === 'positive') a.pos = true;
    if (i.event_type === 'meeting_held') a.meet = true;
    if (i.event_type === 'opt_out') a.opt = true;
  }

  const brands: BrandSnap[] = brandRows.map((b) => {
    const q = latestQual.get(b.brand_id);
    const a = brandAgg.get(b.brand_id);
    return {
      id: b.brand_id,
      name: b.brand_name,
      industry: b.industry,
      ownerId: b.owner_id,
      ownerName: b.owner_name,
      createdAt: b.created_at,
      qualStatus: q?.qualification_status ?? null,
      qualAt: q?.effective_at ?? null,
      qualReason: q?.reason ?? null,
      campaignId: q?.sponsor_campaign_id ?? a?.firstCampaign ?? null,
      touched: !!a,
      touchCampaigns: a ? [...a.touch] : [],
      conversation: !!a?.conv,
      conversationAt: a?.conv ?? null,
      positiveReply: !!a?.pos,
      meetingHeld: !!a?.meet,
      optOut: !!a?.opt,
      lastTouchAt: a?.last ?? null,
      origin: b._origin ?? 'source',
    };
  });
  const brandById = new Map(brands.map((b) => [b.id, b]));
  const allBrandById = new Map(src.brands.map((b) => [b.brand_id, b]));

  // ---- opportunities ----------------------------------------------------------
  const histByOpp = new Map<string, OppHistoryRow[]>();
  let excludedHist = 0;
  for (const h of hist.rows) {
    if (ms(h.effective_at) > cutoff) {
      excludedHist++;
      continue;
    }
    const arr = histByOpp.get(h.opportunity_id) ?? [];
    arr.push(h);
    histByOpp.set(h.opportunity_id, arr);
  }
  const laterCount = new Map<string, number>();
  for (const h of hist.rows) if (ms(h.effective_at) > cutoff) laterCount.set(h.opportunity_id, (laterCount.get(h.opportunity_id) ?? 0) + 1);

  const opps: OppSnap[] = [];
  for (const o of src.opportunities as OppRow[]) {
    if (ms(o.created_at) > cutoff) continue;
    const versions = (histByOpp.get(o.opportunity_id) ?? []).sort(byTime((r) => r.effective_at));
    const vs: OppVersion[] = versions.map((h) => ({
      stage: h.stage,
      proposed: h.proposed_value_inr ?? 0,
      confirmed: h.confirmed_value_inr ?? 0,
      ownerId: h.owner_id,
      ownerName: h.owner_name,
      at: h.effective_at,
      historyId: h.history_id,
      origin: h._origin ?? 'source',
    }));
    const last = vs[vs.length - 1];
    const stage = (last?.stage ?? 'prospecting') as Stage;
    const reached: Partial<Record<Stage, string>> = {};
    let stageAt = last?.at ?? o.created_at;
    let prevStage: string | null = null;
    for (const v of vs) {
      if (!reached[v.stage as Stage]) reached[v.stage as Stage] = v.at;
      if (v.stage !== prevStage) stageAt = v.at;
      prevStage = v.stage;
    }
    const brand = brandById.get(o.brand_id) ?? null;
    const brandRow = allBrandById.get(o.brand_id);
    const camp = campaignById.get(o.sponsor_campaign_id);
    const everProposal = !!(reached.proposal_sent || reached.negotiating || reached.partner_confirmed);
    opps.push({
      id: o.opportunity_id,
      name: o.opportunity_name,
      brandId: o.brand_id,
      brandName: o.brand_name,
      industry: brand?.industry ?? brandRow?.industry ?? 'Unknown',
      campaignId: o.sponsor_campaign_id,
      strategyId: camp?.plan?.strategyId ?? null,
      supportType: o.support_type,
      createdAt: o.created_at,
      primaryContact: o.primary_contact_name,
      stage,
      stageAt,
      daysInStage: Math.max(0, (cutoff - ms(stageAt)) / DAY_MS),
      proposedValue: last?.proposed ?? 0,
      confirmedValue: stage === 'partner_confirmed' ? last?.confirmed ?? 0 : 0,
      ownerId: last?.ownerId ?? brandRow?.owner_id ?? '',
      ownerName: last?.ownerName ?? brandRow?.owner_name ?? '',
      reached,
      confirmedAt: reached.partner_confirmed ?? null,
      isOpen: OPEN_STAGES.includes(stage),
      isWon: stage === 'partner_confirmed',
      isClosedLost: stage === 'lost' || stage === 'withdrawn',
      everProposal,
      versions: vs,
      laterVersionsHidden: laterCount.get(o.opportunity_id) ?? 0,
      origin: o._origin ?? 'source',
    });
  }
  const oppById = new Map(opps.map((o) => [o.id, o]));

  // ---- tranches (simulated collections ledger) -----------------------------------
  const tranches: TrancheSnap[] = [];
  for (const t of plan.tranches) {
    if (ms(t.createdAt) > cutoff) continue;
    const opp = oppById.get(t.oppId);
    if (!opp) continue;
    const received = !!t.receivedAt && ms(t.receivedAt) <= cutoff;
    const voided = (!!t.voidedAt && ms(t.voidedAt) <= cutoff) || (!received && opp.isClosedLost);
    let status: TrancheStatus;
    if (received) status = 'received';
    else if (voided) status = 'void';
    else if (ms(t.invoicedAt) > cutoff) status = 'scheduled';
    else if (endOfDayMs(t.dueAt.slice(0, 10)) < cutoff) status = 'overdue';
    else status = 'invoiced';
    const dueMs = endOfDayMs(t.dueAt.slice(0, 10));
    tranches.push({
      ...t,
      // never expose a receipt or void that happens after the cutoff (no leakage)
      receivedAt: received ? t.receivedAt : null,
      receivedAmount: received ? t.receivedAmount : null,
      voidedAt: t.voidedAt && ms(t.voidedAt) <= cutoff ? t.voidedAt : null,
      status,
      preFest: received && ms(t.receivedAt!) < festStart,
      dueBeforeFest: dueMs < festStart,
      daysOverdue: status === 'overdue' ? Math.floor((cutoff - dueMs) / DAY_MS) : 0,
      brandName: opp.brandName,
      campaignId: opp.campaignId,
      strategyId: opp.strategyId,
      ownerId: opp.ownerId,
    });
  }

  // ---- targets (dataset plan versions) --------------------------------------------
  const targets = [...src.targets].sort(byTime((r) => r.effective_at));
  const target = targets.filter((t) => ms(t.effective_at) <= cutoff).pop() ?? null;

  const userRecords =
    src.opportunity_history.filter((r) => r._origin && r._origin !== 'source').length +
    src.opportunities.filter((r) => r._origin && r._origin !== 'source').length +
    src.qualification.filter((r) => r._origin && r._origin !== 'source').length +
    src.interactions.filter((r) => r._origin && r._origin !== 'source').length;

  return {
    asOf,
    cutoff,
    festStart,
    festEnd,
    historyEnd: ev.history_end.slice(0, 10),
    daysToFest: (festStart - cutoff) / DAY_MS,
    isPostFest: cutoff >= festStart,
    eventName: ev.event_name,
    target,
    targets,
    brands,
    brandById,
    opps,
    oppById,
    interactions,
    campaigns,
    campaignById,
    tranches,
    quality: {
      duplicates: { interactions: inter.dupes, qualification: qual.dupes, opportunity_history: hist.dupes },
      conflicts: inter.conflicts + qual.conflicts + hist.conflicts,
      excludedAfterCutoff: {
        interactions: excludedInter,
        qualification: excludedQual,
        opportunity_history: excludedHist,
        brands: src.brands.length - brandRows.length,
      },
      userRecords,
    },
    state,
  };
}
