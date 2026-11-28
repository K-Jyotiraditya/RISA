// ---------------------------------------------------------------------------
// Source tables: field names mirror the provided Sponsor Dataset exactly.
// Rows added by the app carry `_origin` ('user' | 'copilot') and `_seq` so that
// live edits stay distinguishable from sourced records and order is stable.
// ---------------------------------------------------------------------------

export type Origin = 'source' | 'user' | 'copilot' | 'seed';

interface Tracked {
  _origin?: Origin;
  _seq?: number;
}

export interface EventRow {
  event_name: string;
  history_start: string;
  history_end: string;
  event_starts_at: string;
  event_ends_at: string;
  timezone: string;
  currency: string;
  fictional: boolean;
}

export interface TargetRow extends Tracked {
  effective_at: string;
  qualified_brands_goal: number;
  confirmed_partnerships_goal: number;
  target_version: string;
}

export interface BrandRow extends Tracked {
  brand_name: string;
  industry: string;
  owner_name: string;
  created_at: string;
  brand_id: string;
  owner_id: string;
}

export interface ContactRow extends Tracked {
  contact_name: string;
  job_title: string;
  brand_name: string;
  created_at: string;
  contact_id: string;
  brand_id: string;
}

export interface CampaignRow extends Tracked {
  campaign_name: string;
  channel: string;
  objective: string;
  audience: string;
  owner_name: string;
  planned_start_at: string;
  planned_end_at: string;
  created_at: string;
  sponsor_campaign_id: string;
  owner_id: string;
}

export type InteractionEvent =
  | 'outreach_sent'
  | 'delivered'
  | 'replied'
  | 'meeting_booked'
  | 'meeting_held'
  | 'opt_out'
  | 'introduction_received'
  | 'web_inbound';

export interface InteractionRow extends Tracked {
  brand_name: string;
  contact_name: string;
  campaign_name: string;
  channel: string;
  event_type: InteractionEvent | string;
  outcome: string;
  summary: string;
  occurred_at: string;
  interaction_id: string;
  attempt_id: string;
  origin_interaction_id: string | null;
  brand_id: string;
  contact_id: string;
  sponsor_campaign_id: string;
  owner_id: string;
}

export type QualStatus = 'unreviewed' | 'engaged' | 'qualified' | 'unqualified' | 'dormant';

export interface QualRow extends Tracked {
  brand_name: string;
  qualification_status: QualStatus | string;
  reason: string;
  source_campaign_name: string;
  effective_at: string;
  history_id: string;
  brand_id: string;
  sponsor_campaign_id: string;
}

export interface OppRow extends Tracked {
  opportunity_name: string;
  brand_name: string;
  primary_contact_name: string | null;
  originating_campaign_name: string;
  support_type: 'cash' | 'in_kind' | string;
  created_at: string;
  opportunity_id: string;
  brand_id: string;
  primary_contact_id: string | null;
  sponsor_campaign_id: string;
}

export type Stage =
  | 'prospecting'
  | 'contacted'
  | 'proposal_sent'
  | 'negotiating'
  | 'partner_confirmed'
  | 'lost'
  | 'withdrawn';

export const OPEN_STAGES: Stage[] = ['prospecting', 'contacted', 'proposal_sent', 'negotiating'];
export const ALL_STAGES: Stage[] = [...OPEN_STAGES, 'partner_confirmed', 'lost', 'withdrawn'];

export interface OppHistoryRow extends Tracked {
  opportunity_name: string;
  brand_name: string;
  stage: Stage | string;
  proposed_value_inr: number;
  confirmed_value_inr: number;
  owner_name: string;
  effective_at: string;
  history_id: string;
  opportunity_id: string;
  brand_id: string;
  owner_id: string;
}

export interface ActivationRow extends Tracked {
  brand_name: string;
  opportunity_name: string;
  attendee_campaign_name: string;
  activation_note: string;
  linked_at: string;
  activation_id: string;
  brand_id: string;
  opportunity_id: string;
  attendee_campaign_id: string;
}

export interface SourceData {
  event: EventRow[];
  targets: TargetRow[];
  brands: BrandRow[];
  contacts: ContactRow[];
  campaigns: CampaignRow[];
  interactions: InteractionRow[];
  qualification: QualRow[];
  opportunities: OppRow[];
  opportunity_history: OppHistoryRow[];
  activations: ActivationRow[];
}

// ---------------------------------------------------------------------------
// Planning layer: everything NOT present in the provided dataset. All of it is
// labelled as simulated/assumption in the UI and in copilot answers.
// ---------------------------------------------------------------------------

export type StrategyId = 'S1' | 'S2' | 'S3' | 'S4' | 'S5';
export type Bet = 'double_down' | 'scale' | 'must_do' | 'gated_test' | 'deprioritize';
export type ExecStatus = 'active' | 'scale' | 'iterate' | 'stop' | 'planned' | 'paused';

export interface FunnelParams {
  budget: number; // INR allocated; prospects = min(maxProspects, budget / costPerProspect)
  convRate: number; // prospect -> two-way conversation
  proposalRate: number; // conversation -> proposal sent
  closeRate: number; // proposal -> signed (cash)
  avgDeal: number; // INR, cash deals
  /** share of signed cash collected before fest. For S3 (cash desk) this is the
   *  percentage-point uplift it adds to every other strategy's collect rate. */
  collectRate: number;
}

export interface Strategy {
  id: StrategyId;
  rank: number;
  name: string;
  short: string;
  color: string;
  bet: Bet;
  status: ExecStatus;
  thesis: string;
  mechanism: string;
  evidence: string;
  costPerProspect: number; // INR of budget needed per prospect worked (0 for S3)
  maxProspects: number; // saturation of the addressable pool
  hoursFixed: number;
  hoursPerProspect: number;
  confidence: number; // 0..1 evidence strength
  base: FunnelParams;
  stretch: FunnelParams;
  validationTest: string;
  kpis: string[];
  dependencies: string;
  risks: string;
  overlap: string;
  timeline: string;
  thresholds: { scale: string; iterate: string; stop: string };
  playbook: { scale: string; iterate: string; stop: string };
}

export interface CampaignPlan {
  campaignId: string;
  strategyId: StrategyId;
  budget: number;
  committedSpend: number; // spend accrues pro-rata over the campaign window (assumption)
  hours: number;
  status: ExecStatus;
  priority: 'P1' | 'P2' | 'P3';
  cashTarget: number; // pre-fest cash target attributed to this campaign
  note?: string;
}

export type TrancheLabel = 'Advance' | 'Balance' | 'Full' | 'Milestone';

export interface Tranche {
  id: string;
  oppId: string;
  label: TrancheLabel;
  pct: number;
  amount: number; // invoice amount excl. GST
  createdAt: string; // when the payment plan was created (= confirmation)
  invoicedAt: string;
  dueAt: string;
  receivedAt: string | null;
  receivedAmount: number | null; // net of TDS
  voidedAt?: string | null;
  note?: string;
  _origin?: Origin;
}

export type TaskStatus = 'todo' | 'in_progress' | 'blocked' | 'done';

export interface Task {
  id: string;
  title: string;
  detail?: string;
  ownerId: string;
  dueAt: string; // YYYY-MM-DD
  status: TaskStatus;
  priority: 'high' | 'medium' | 'low';
  linked?: { type: 'opportunity' | 'campaign' | 'strategy' | 'brand' | 'tranche'; id: string } | null;
  createdAt: string;
  createdBy: Origin | 'decision_queue';
  completedAt?: string | null;
}

export interface Person {
  id: string;
  name: string;
  role: string;
  source: 'sponsor_dataset' | 'attendee_dataset';
}

export interface Assumptions {
  tdsRate: number;
  advancePct: number;
  advanceDueDays: number;
  balanceInvoiceDaysBeforeFest: number;
  balanceDueDaysBeforeFest: number;
  stageProbability: Record<'prospecting' | 'contacted' | 'proposal_sent' | 'negotiating', number>;
  daysToCloseFrom: Record<'prospecting' | 'contacted' | 'proposal_sent' | 'negotiating', number>;
  daysInvoiceToCash: number;
  onTimeCollectProb: number;
  stallDays: number;
  hourCostInr: number; // opportunity cost of one team hour, used to convert hours into INR
  totalBudget: number;
  teamHoursAvailable: number;
}

export interface Thresholds {
  // campaign-level Scale / Iterate / Stop triggers (evaluated on live data)
  stopMinProposals: number; // >= this many proposals ...
  stopMaxSignedRate: number; // ... and proposal->signed below this => STOP
  stopMinTouches: number; // >= this many touches ...
  stopMaxConvRate: number; // ... and conversation rate below this => STOP
  stopMinSpendShare: number; // spend >= share of budget ...
  stopMaxCashRoi: number; // ... and contracted cash / spend below this => STOP
  scaleMinSigned: number;
  scaleMinSignedRate: number;
  scaleMinCashRoi: number;
  iterateMaxStalledShare: number; // stalled open opps share above this => ITERATE
  // collections
  advanceClearanceScale: number; // advance tranches cleared by due date
  advanceClearanceEscalate: number;
  coverageStop: number; // collectible coverage of base target below this at T-21 => escalate
}

export interface Targets {
  cashBase: number;
  cashStretch: number;
  label: string;
}

export interface PlanLayer {
  strategies: Strategy[];
  campaignPlans: CampaignPlan[];
  tranches: Tranche[];
  tasks: Task[];
  people: Person[];
  assumptions: Assumptions;
  thresholds: Thresholds;
  targets: Targets;
}

export interface AuditEntry {
  id: string;
  at: string; // wall clock
  actor: 'user' | 'copilot' | 'decision_queue' | 'system';
  action: string;
  summary: string;
  entity?: { type: string; id: string };
}

export interface Settings {
  asOf: string; // YYYY-MM-DD operating date
  candidateName: string;
  /** True once someone types a name on the Strategy page; otherwise the default name applies. */
  candidateNameEdited?: boolean;
}

export interface AppState {
  schemaVersion: number;
  source: SourceData;
  plan: PlanLayer;
  settings: Settings;
  audit: AuditEntry[];
  seq: number;
  updatedAt: string;
}
