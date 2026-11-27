import type {
  AppState,
  Assumptions,
  AuditEntry,
  CampaignRow,
  ExecStatus,
  OppHistoryRow,
  Origin,
  Stage,
  StrategyId,
  Targets,
  Task,
  Thresholds,
} from '../engine/types';
import type { ActionSpec } from '../engine/metrics';
import { buildSnapshot } from '../engine/snapshot';
import { planTranchesFor } from '../engine/enrichment';
import { fmtDate, isIsoDate, ms, stampOnDate, toIst } from '../engine/time';
import { inrC, STAGE_LABEL } from '../engine/format';

// Every change to the live dataset flows through applyAction(): it returns a new
// state (immutable update), an audit entry, and a one-line summary. The copilot,
// decision queue and forms all share this path, so analytics recompute from a
// single source of truth.

export type Mutation =
  | ActionSpec
  | {
      type: 'create_campaign';
      name: string;
      channel: string;
      objective?: string;
      audience?: string;
      ownerId: string;
      strategyId: StrategyId;
      budget: number;
      cashTarget?: number;
      plannedStart: string;
      plannedEnd: string;
      priority?: 'P1' | 'P2' | 'P3';
      status?: ExecStatus;
    }
  | {
      type: 'edit_campaign';
      campaignId: string;
      changes: Partial<{ name: string; channel: string; objective: string; ownerId: string; strategyId: StrategyId; committedSpend: number; cashTarget: number; hours: number; plannedStart: string; plannedEnd: string }>;
    }
  | { type: 'delete_campaign'; campaignId: string }
  | { type: 'delete_task'; taskId: string }
  | {
      type: 'create_opportunity';
      brandId?: string;
      newBrand?: { name: string; industry: string };
      campaignId: string;
      supportType: 'cash' | 'in_kind';
      proposedValue: number;
      ownerId: string;
      stage: Stage;
      effectiveDate?: string;
      contactName?: string;
    }
  | { type: 'undo_payment'; trancheId: string }
  | { type: 'add_tranche'; oppId: string; label: 'Advance' | 'Balance' | 'Full' | 'Milestone'; amount: number; invoicedDate: string; dueAt: string }
  | { type: 'set_targets'; changes: Partial<Pick<Targets, 'cashBase' | 'cashStretch'>> }
  | { type: 'set_thresholds'; changes: Partial<Thresholds> }
  | { type: 'set_assumptions'; changes: Partial<Assumptions> }
  | { type: 'set_strategy_params'; strategyId: StrategyId; mode: 'base' | 'stretch'; changes: Partial<{ budget: number; convRate: number; proposalRate: number; closeRate: number; avgDeal: number; collectRate: number }> };

export interface MutationResult {
  state: AppState;
  summary: string;
  entity?: { type: string; id: string };
}

export class MutationError extends Error {}

const pad = (n: number, w: number) => String(n).padStart(w, '0');
function nextId(existing: string[], prefix: string, width: number): string {
  let max = 0;
  for (const id of existing) {
    const m = id.match(new RegExp(`^${prefix}(\\d+)$`));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${pad(max + 1, width)}`;
}

function personName(st: AppState, id: string): string {
  const p = st.plan.people.find((x) => x.id === id);
  if (!p) throw new MutationError(`Unknown owner id ${id}. Valid owners: ${st.plan.people.map((x) => `${x.id} ${x.name}`).join(', ')}`);
  return p.name;
}

function requireDate(d: string, field: string) {
  if (!isIsoDate(d)) throw new MutationError(`${field} must be a date in YYYY-MM-DD format (got "${d}")`);
}

export function applyAction(state: AppState, m: Mutation, actor: Origin | 'decision_queue'): MutationResult {
  const st: AppState = structuredClone(state);
  st.seq += 1;
  const seq = st.seq;
  const asOf = st.settings.asOf;
  const origin: Origin = actor === 'copilot' ? 'copilot' : 'user';
  let summary = '';
  let entity: MutationResult['entity'];

  switch (m.type) {
    case 'update_campaign': {
      const p = st.plan.campaignPlans.find((x) => x.campaignId === m.campaignId);
      const c = st.source.campaigns.find((x) => x.sponsor_campaign_id === m.campaignId);
      if (!p || !c) throw new MutationError(`Unknown campaign ${m.campaignId}`);
      const parts: string[] = [];
      if (m.changes.status && m.changes.status !== p.status) {
        parts.push(`status ${p.status} → ${m.changes.status}`);
        p.status = m.changes.status;
      }
      if (m.changes.budget !== undefined && m.changes.budget !== p.budget) {
        if (m.changes.budget < 0) throw new MutationError('Budget cannot be negative');
        parts.push(`budget ${inrC(p.budget)} → ${inrC(m.changes.budget)}`);
        p.budget = Math.round(m.changes.budget);
        p.committedSpend = Math.min(p.committedSpend, p.budget);
      }
      if (m.changes.priority && m.changes.priority !== p.priority) {
        parts.push(`priority ${p.priority} → ${m.changes.priority}`);
        p.priority = m.changes.priority;
      }
      if (m.changes.ownerId && m.changes.ownerId !== c.owner_id) {
        const name = personName(st, m.changes.ownerId);
        parts.push(`owner ${c.owner_name} → ${name}`);
        c.owner_id = m.changes.ownerId;
        c.owner_name = name;
      }
      summary = `${c.campaign_name}: ${parts.join(', ') || 'no change'}`;
      entity = { type: 'campaign', id: m.campaignId };
      break;
    }
    case 'edit_campaign': {
      const p = st.plan.campaignPlans.find((x) => x.campaignId === m.campaignId);
      const c = st.source.campaigns.find((x) => x.sponsor_campaign_id === m.campaignId);
      if (!p || !c) throw new MutationError(`Unknown campaign ${m.campaignId}`);
      const ch = m.changes;
      if (ch.name) c.campaign_name = ch.name;
      if (ch.channel) c.channel = ch.channel;
      if (ch.objective !== undefined) c.objective = ch.objective;
      if (ch.ownerId) {
        c.owner_id = ch.ownerId;
        c.owner_name = personName(st, ch.ownerId);
      }
      if (ch.strategyId) p.strategyId = ch.strategyId;
      if (ch.committedSpend !== undefined) p.committedSpend = Math.max(0, Math.round(ch.committedSpend));
      if (ch.cashTarget !== undefined) p.cashTarget = Math.max(0, Math.round(ch.cashTarget));
      if (ch.hours !== undefined) p.hours = Math.max(0, Math.round(ch.hours));
      if (ch.plannedStart) c.planned_start_at = `${ch.plannedStart}T09:00:00+05:30`;
      if (ch.plannedEnd) c.planned_end_at = `${ch.plannedEnd}T18:00:00+05:30`;
      if (ch.name || ch.channel) {
        // keep denormalised labels in sync for user-created interactions/opportunities
        for (const o of st.source.opportunities) if (o.sponsor_campaign_id === c.sponsor_campaign_id) o.originating_campaign_name = c.campaign_name;
      }
      summary = `Edited campaign ${c.campaign_name} (${Object.keys(ch).join(', ')})`;
      entity = { type: 'campaign', id: m.campaignId };
      break;
    }
    case 'create_campaign': {
      if (!m.name.trim()) throw new MutationError('Campaign name is required');
      requireDate(m.plannedStart, 'plannedStart');
      requireDate(m.plannedEnd, 'plannedEnd');
      const id = nextId(st.source.campaigns.map((c) => c.sponsor_campaign_id), 'SC', 2);
      const row: CampaignRow = {
        campaign_name: m.name.trim(),
        channel: m.channel || 'other',
        objective: m.objective ?? '',
        audience: m.audience ?? '',
        owner_name: personName(st, m.ownerId),
        planned_start_at: `${m.plannedStart}T09:00:00+05:30`,
        planned_end_at: `${m.plannedEnd}T18:00:00+05:30`,
        created_at: stampOnDate(asOf, '09:00'),
        sponsor_campaign_id: id,
        owner_id: m.ownerId,
        _origin: origin,
        _seq: seq,
      };
      st.source.campaigns.push(row);
      st.plan.campaignPlans.push({
        campaignId: id,
        strategyId: m.strategyId,
        budget: Math.max(0, Math.round(m.budget)),
        committedSpend: 0,
        hours: 0,
        status: m.status ?? 'planned',
        priority: m.priority ?? 'P2',
        cashTarget: Math.max(0, Math.round(m.cashTarget ?? 0)),
      });
      summary = `Created campaign ${id} ${row.campaign_name} (${m.strategyId}, budget ${inrC(m.budget)})`;
      entity = { type: 'campaign', id };
      break;
    }
    case 'delete_campaign': {
      const c = st.source.campaigns.find((x) => x.sponsor_campaign_id === m.campaignId);
      if (!c) throw new MutationError(`Unknown campaign ${m.campaignId}`);
      if (!c._origin || c._origin === 'source')
        throw new MutationError('Source campaigns cannot be deleted (they hold recorded outreach). Set status to stop instead.');
      if (st.source.opportunities.some((o) => o.sponsor_campaign_id === m.campaignId))
        throw new MutationError('Campaign has opportunities; reassign or stop it instead of deleting.');
      st.source.campaigns = st.source.campaigns.filter((x) => x.sponsor_campaign_id !== m.campaignId);
      st.plan.campaignPlans = st.plan.campaignPlans.filter((x) => x.campaignId !== m.campaignId);
      summary = `Deleted campaign ${c.campaign_name}`;
      entity = { type: 'campaign', id: m.campaignId };
      break;
    }
    case 'reallocate_budget': {
      const from = st.plan.campaignPlans.find((x) => x.campaignId === m.fromCampaignId);
      const to = st.plan.campaignPlans.find((x) => x.campaignId === m.toCampaignId);
      if (!from || !to) throw new MutationError('Unknown campaign in reallocation');
      if (m.amount <= 0) throw new MutationError('Amount must be positive');
      if (m.amount > from.budget) throw new MutationError(`Cannot move ${inrC(m.amount)}; source budget is ${inrC(from.budget)}`);
      from.budget -= Math.round(m.amount);
      from.committedSpend = Math.min(from.committedSpend, from.budget);
      to.budget += Math.round(m.amount);
      const n = (id: string) => st.source.campaigns.find((c) => c.sponsor_campaign_id === id)?.campaign_name ?? id;
      summary = `Moved ${inrC(m.amount)} budget from ${n(m.fromCampaignId)} to ${n(m.toCampaignId)}`;
      entity = { type: 'campaign', id: m.toCampaignId };
      break;
    }
    case 'create_task': {
      if (!m.title?.trim()) throw new MutationError('Task title is required');
      requireDate(m.dueAt, 'dueAt');
      personName(st, m.ownerId);
      const id = nextId(st.plan.tasks.map((t) => t.id), 'TSK-', 3);
      const task: Task = {
        id,
        title: m.title.trim(),
        detail: m.detail ?? '',
        ownerId: m.ownerId,
        dueAt: m.dueAt,
        status: 'todo',
        priority: m.priority ?? 'medium',
        linked: m.linked ?? null,
        createdAt: asOf,
        createdBy: actor === 'decision_queue' ? 'decision_queue' : origin,
      };
      st.plan.tasks.push(task);
      summary = `Created task ${id} "${task.title}" for ${personName(st, m.ownerId)}, due ${fmtDate(m.dueAt)}`;
      entity = { type: 'task', id };
      break;
    }
    case 'update_task': {
      const t = st.plan.tasks.find((x) => x.id === m.taskId);
      if (!t) throw new MutationError(`Unknown task ${m.taskId}`);
      const parts: string[] = [];
      const ch = m.changes;
      if (ch.status && ch.status !== t.status) {
        parts.push(`status ${t.status} → ${ch.status}`);
        t.status = ch.status;
        t.completedAt = ch.status === 'done' ? asOf : null;
      }
      if (ch.ownerId && ch.ownerId !== t.ownerId) {
        parts.push(`owner → ${personName(st, ch.ownerId)}`);
        t.ownerId = ch.ownerId;
      }
      if (ch.dueAt && ch.dueAt !== t.dueAt) {
        requireDate(ch.dueAt, 'dueAt');
        parts.push(`due → ${fmtDate(ch.dueAt)}`);
        t.dueAt = ch.dueAt;
      }
      if (ch.priority && ch.priority !== t.priority) {
        parts.push(`priority → ${ch.priority}`);
        t.priority = ch.priority;
      }
      if (ch.title && ch.title !== t.title) {
        parts.push('title updated');
        t.title = ch.title;
      }
      summary = `Task ${t.id}: ${parts.join(', ') || 'no change'}`;
      entity = { type: 'task', id: t.id };
      break;
    }
    case 'delete_task': {
      const t = st.plan.tasks.find((x) => x.id === m.taskId);
      if (!t) throw new MutationError(`Unknown task ${m.taskId}`);
      st.plan.tasks = st.plan.tasks.filter((x) => x.id !== m.taskId);
      summary = `Deleted task ${t.id} "${t.title}"`;
      entity = { type: 'task', id: t.id };
      break;
    }
    case 'update_opportunity': {
      const date = m.effectiveDate ?? asOf;
      requireDate(date, 'effectiveDate');
      const snap = buildSnapshot(st, date);
      const o = snap.oppById.get(m.oppId);
      const row = st.source.opportunities.find((x) => x.opportunity_id === m.oppId);
      if (!o || !row) throw new MutationError(`Unknown opportunity ${m.oppId} (or not yet created on ${date})`);
      const stage = (m.changes.stage ?? o.stage) as Stage;
      const proposed = Math.round(m.changes.proposedValue ?? o.proposedValue);
      if (proposed < 0) throw new MutationError('Value cannot be negative');
      const ownerId = m.changes.ownerId ?? o.ownerId;
      const ownerName = personName(st, ownerId);
      const effective = stampOnDate(date, '20:00');
      const h: OppHistoryRow = {
        opportunity_name: row.opportunity_name,
        brand_name: row.brand_name,
        stage,
        proposed_value_inr: proposed,
        confirmed_value_inr: stage === 'partner_confirmed' ? proposed : 0,
        owner_name: ownerName,
        effective_at: effective,
        history_id: `OH-U${pad(seq, 4)}`,
        opportunity_id: m.oppId,
        brand_id: row.brand_id,
        owner_id: ownerId,
        _origin: origin,
        _seq: seq,
      };
      st.source.opportunity_history.push(h);
      const parts: string[] = [];
      if (stage !== o.stage) parts.push(`${STAGE_LABEL[o.stage]} → ${STAGE_LABEL[stage]}`);
      if (proposed !== o.proposedValue) parts.push(`value ${inrC(o.proposedValue)} → ${inrC(proposed)}`);
      if (ownerId !== o.ownerId) parts.push(`owner → ${ownerName}`);
      // collections side-effects
      if (stage === 'partner_confirmed' && row.support_type === 'cash') {
        const live = st.plan.tranches.filter((t) => t.oppId === m.oppId && !t.voidedAt);
        if (!live.length) {
          st.plan.tranches.push(...planTranchesFor(m.oppId, proposed, effective, st.source.event[0].event_starts_at, st.plan.assumptions, origin));
          parts.push('payment plan created (50% advance / 50% balance)');
        } else if (o.stage === 'partner_confirmed' && proposed !== o.proposedValue) {
          const open = live.filter((t) => !t.receivedAt);
          const paid = live.filter((t) => t.receivedAt).reduce((a, t) => a + t.amount, 0);
          const remaining = Math.max(0, proposed - paid);
          open.forEach((t) => (t.amount = Math.round(remaining / open.length)));
          if (open.length) parts.push('open invoices re-split to new value');
        }
      }
      if (stage === 'lost' || stage === 'withdrawn') {
        let voided = 0;
        for (const t of st.plan.tranches) if (t.oppId === m.oppId && !t.receivedAt && !t.voidedAt) {
          t.voidedAt = effective;
          voided++;
        }
        if (voided) parts.push(`${voided} open invoice(s) voided`);
      }
      summary = `${row.brand_name} (${m.oppId}): ${parts.join(', ') || 'no change'} · effective ${fmtDate(date)}`;
      entity = { type: 'opportunity', id: m.oppId };
      break;
    }
    case 'create_opportunity': {
      const date = m.effectiveDate ?? asOf;
      requireDate(date, 'effectiveDate');
      const camp = st.source.campaigns.find((c) => c.sponsor_campaign_id === m.campaignId);
      if (!camp) throw new MutationError(`Unknown campaign ${m.campaignId}`);
      let brandId = m.brandId;
      let brandName = '';
      if (brandId) {
        const b = st.source.brands.find((x) => x.brand_id === brandId);
        if (!b) throw new MutationError(`Unknown brand ${brandId}`);
        brandName = b.brand_name;
      } else if (m.newBrand?.name) {
        brandId = nextId(st.source.brands.map((b) => b.brand_id), 'A', 3);
        brandName = m.newBrand.name.trim();
        st.source.brands.push({
          brand_name: brandName,
          industry: m.newBrand.industry || 'Other',
          owner_name: personName(st, m.ownerId),
          created_at: stampOnDate(date, '08:00'),
          brand_id: brandId,
          owner_id: m.ownerId,
          _origin: origin,
          _seq: seq,
        });
        st.source.qualification.push({
          brand_name: brandName,
          qualification_status: 'engaged',
          reason: 'Added in the command center with an open opportunity.',
          source_campaign_name: camp.campaign_name,
          effective_at: stampOnDate(date, '08:30'),
          history_id: `BQ-U${pad(seq, 4)}`,
          brand_id: brandId,
          sponsor_campaign_id: camp.sponsor_campaign_id,
          _origin: origin,
          _seq: seq,
        });
      } else throw new MutationError('Provide brandId or newBrand');
      const id = nextId(st.source.opportunities.map((o) => o.opportunity_id), 'O', 3);
      const created = stampOnDate(date, '09:00');
      st.source.opportunities.push({
        opportunity_name: `${brandName} festival partnership`,
        brand_name: brandName,
        primary_contact_name: m.contactName ?? null,
        originating_campaign_name: camp.campaign_name,
        support_type: m.supportType,
        created_at: created,
        opportunity_id: id,
        brand_id: brandId!,
        primary_contact_id: null,
        sponsor_campaign_id: camp.sponsor_campaign_id,
        _origin: origin,
        _seq: seq,
      });
      const value = Math.max(0, Math.round(m.proposedValue));
      st.source.opportunity_history.push({
        opportunity_name: `${brandName} festival partnership`,
        brand_name: brandName,
        stage: m.stage,
        proposed_value_inr: value,
        confirmed_value_inr: m.stage === 'partner_confirmed' ? value : 0,
        owner_name: personName(st, m.ownerId),
        effective_at: stampOnDate(date, '20:00'),
        history_id: `OH-U${pad(seq, 4)}`,
        opportunity_id: id,
        brand_id: brandId!,
        owner_id: m.ownerId,
        _origin: origin,
        _seq: seq,
      });
      if (m.stage === 'partner_confirmed' && m.supportType === 'cash')
        st.plan.tranches.push(...planTranchesFor(id, value, stampOnDate(date, '20:00'), st.source.event[0].event_starts_at, st.plan.assumptions, origin));
      summary = `Created opportunity ${id} for ${brandName} (${STAGE_LABEL[m.stage]}, ${inrC(value)}, ${camp.campaign_name})`;
      entity = { type: 'opportunity', id };
      break;
    }
    case 'record_payment': {
      const t = st.plan.tranches.find((x) => x.id === m.trancheId);
      if (!t) throw new MutationError(`Unknown tranche ${m.trancheId}`);
      requireDate(m.receivedDate, 'receivedDate');
      if (ms(m.receivedDate) + 86_400_000 < ms(t.createdAt)) throw new MutationError('Payment date is before the deal was confirmed');
      t.receivedAt = stampOnDate(m.receivedDate, '15:00');
      t.receivedAmount = Math.round(m.receivedAmount ?? t.amount * (1 - st.plan.assumptions.tdsRate));
      t.voidedAt = null;
      const brand = st.source.opportunities.find((o) => o.opportunity_id === t.oppId)?.brand_name ?? t.oppId;
      summary = `Recorded ${inrC(t.receivedAmount)} received from ${brand} (${t.label}) on ${fmtDate(m.receivedDate)}`;
      entity = { type: 'tranche', id: t.id };
      break;
    }
    case 'undo_payment': {
      const t = st.plan.tranches.find((x) => x.id === m.trancheId);
      if (!t) throw new MutationError(`Unknown tranche ${m.trancheId}`);
      t.receivedAt = null;
      t.receivedAmount = null;
      summary = `Marked ${t.id} as not received`;
      entity = { type: 'tranche', id: t.id };
      break;
    }
    case 'update_tranche': {
      const t = st.plan.tranches.find((x) => x.id === m.trancheId);
      if (!t) throw new MutationError(`Unknown tranche ${m.trancheId}`);
      const parts: string[] = [];
      if (m.changes.dueAt) {
        requireDate(m.changes.dueAt, 'dueAt');
        parts.push(`due ${fmtDate(t.dueAt)} → ${fmtDate(m.changes.dueAt)}`);
        t.dueAt = m.changes.dueAt;
      }
      if (m.changes.amount !== undefined) {
        parts.push(`amount ${inrC(t.amount)} → ${inrC(m.changes.amount)}`);
        t.amount = Math.max(0, Math.round(m.changes.amount));
      }
      summary = `${t.id}: ${parts.join(', ') || 'no change'}`;
      entity = { type: 'tranche', id: t.id };
      break;
    }
    case 'add_tranche': {
      requireDate(m.invoicedDate, 'invoicedDate');
      requireDate(m.dueAt, 'dueAt');
      const opp = st.source.opportunities.find((o) => o.opportunity_id === m.oppId);
      if (!opp) throw new MutationError(`Unknown opportunity ${m.oppId}`);
      const id = `TR-${m.oppId}-${m.label[0]}-${seq}`;
      st.plan.tranches.push({
        id,
        oppId: m.oppId,
        label: m.label,
        pct: 0,
        amount: Math.max(0, Math.round(m.amount)),
        createdAt: stampOnDate(m.invoicedDate, '09:00'),
        invoicedAt: stampOnDate(m.invoicedDate, '11:00'),
        dueAt: m.dueAt,
        receivedAt: null,
        receivedAmount: null,
        _origin: origin,
      });
      summary = `Added ${m.label} invoice ${inrC(m.amount)} for ${opp.brand_name}, due ${fmtDate(m.dueAt)}`;
      entity = { type: 'tranche', id };
      break;
    }
    case 'update_strategy': {
      const s = st.plan.strategies.find((x) => x.id === m.strategyId);
      if (!s) throw new MutationError(`Unknown strategy ${m.strategyId}`);
      if (m.changes.status) {
        summary = `${s.name}: status ${s.status} → ${m.changes.status}`;
        s.status = m.changes.status;
      }
      entity = { type: 'strategy', id: s.id };
      break;
    }
    case 'set_strategy_params': {
      const s = st.plan.strategies.find((x) => x.id === m.strategyId);
      if (!s) throw new MutationError(`Unknown strategy ${m.strategyId}`);
      Object.assign(s[m.mode], m.changes);
      summary = `${s.name}: ${m.mode} assumptions updated (${Object.keys(m.changes).join(', ')})`;
      entity = { type: 'strategy', id: s.id };
      break;
    }
    case 'set_targets': {
      const t = st.plan.targets;
      const before = `${inrC(t.cashBase)} / ${inrC(t.cashStretch)}`;
      if (m.changes.cashBase !== undefined) t.cashBase = Math.max(0, Math.round(m.changes.cashBase));
      if (m.changes.cashStretch !== undefined) t.cashStretch = Math.max(0, Math.round(m.changes.cashStretch));
      summary = `Cash targets (base / stretch) ${before} → ${inrC(t.cashBase)} / ${inrC(t.cashStretch)}`;
      break;
    }
    case 'set_thresholds': {
      Object.assign(st.plan.thresholds, m.changes);
      summary = `Thresholds updated: ${Object.entries(m.changes).map(([k, v]) => `${k}=${v}`).join(', ')}`;
      break;
    }
    case 'set_assumptions': {
      Object.assign(st.plan.assumptions, m.changes);
      summary = `Assumptions updated: ${Object.keys(m.changes).join(', ')}`;
      break;
    }
    default: {
      const never: never = m;
      throw new MutationError(`Unsupported action ${(never as { type: string }).type}`);
    }
  }
  st.audit = [
    {
      id: `AU-${seq}`,
      at: toIst(Date.now()),
      actor: (actor === 'seed' || actor === 'source' ? 'system' : actor) as AuditEntry['actor'],
      action: m.type,
      summary,
      entity,
    },
    ...st.audit,
  ].slice(0, 500);
  st.updatedAt = toIst(Date.now());
  return { state: st, summary, entity };
}
