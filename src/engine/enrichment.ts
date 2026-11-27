import type {
  AppState,
  Assumptions,
  CampaignPlan,
  CampaignRow,
  Person,
  PlanLayer,
  SourceData,
  Strategy,
  Targets,
  Task,
  Thresholds,
  Tranche,
} from './types';
import { cleanSource } from './snapshot';
import { DAY_MS, addDays, istDate, ms, toIst } from './time';
import { roundTarget, runModel, scenarioFrom } from './model';

// ---------------------------------------------------------------------------
// The planning layer is everything the provided dataset does NOT contain:
// strategies, budgets/spend, a payment (collections) ledger, tasks, thresholds
// and cash targets. It is generated deterministically from the source rows so
// the baseline is reproducible, and every value is labelled as simulated or
// assumption wherever it is shown.
// ---------------------------------------------------------------------------

export const DEFAULT_AS_OF = '2025-04-11'; // festival eve (T-1): the last day pre-fest cash can still move

export const STRATEGY_COLORS: Record<string, string> = {
  S1: '#0D9488',
  S2: '#7C3AED',
  S3: '#DB2777',
  S4: '#2A78D6',
  S5: '#94A3B8',
};

export const PEOPLE: Person[] = [
  { id: 'T01', name: 'Riya Kapoor', role: 'Partnerships lead · warm intros', source: 'sponsor_dataset' },
  { id: 'T02', name: 'Kabir Shah', role: 'Outbound & inbound pipeline', source: 'sponsor_dataset' },
  { id: 'T03', name: 'Meera Iyer', role: 'Deal desk & collections', source: 'sponsor_dataset' },
  { id: 'T05', name: 'Nisha Rao', role: 'Creator & community partnerships', source: 'sponsor_dataset' },
  { id: 'T04', name: 'Arjun Verma', role: 'Marketing (attendee team)', source: 'attendee_dataset' },
  { id: 'T06', name: 'Dev Malhotra', role: 'Referrals (attendee team)', source: 'attendee_dataset' },
];

export const ASSUMPTIONS: Assumptions = {
  tdsRate: 0.02, // Sec. 194C advertising-contract TDS for a non-individual payee - verify with the fest's CA
  advancePct: 0.5,
  advanceDueDays: 15,
  balanceInvoiceDaysBeforeFest: 14,
  balanceDueDaysBeforeFest: 3,
  stageProbability: { prospecting: 0.1, contacted: 0.2, proposal_sent: 0.35, negotiating: 0.55 },
  // remaining days to confirmation, from mean stage dwell in the dataset (2.5 / 3.3 / 3.8 / 2.8 days)
  daysToCloseFrom: { prospecting: 12, contacted: 10, proposal_sent: 7, negotiating: 3 },
  daysInvoiceToCash: 12,
  onTimeCollectProb: 0.85,
  stallDays: 7,
  hourCostInr: 400,
  totalBudget: 325_000,
  teamHoursAvailable: 720, // 4 core owners x 15 h/week x 12 weeks
};

export const THRESHOLDS: Thresholds = {
  stopMinProposals: 5,
  stopMaxSignedRate: 0.2,
  stopMinTouches: 40,
  stopMaxConvRate: 0.15,
  stopMinSpendShare: 0.5,
  stopMaxCashRoi: 1,
  scaleMinSigned: 3,
  scaleMinSignedRate: 0.5,
  scaleMinCashRoi: 10,
  iterateMaxStalledShare: 0.3,
  advanceClearanceScale: 0.7,
  advanceClearanceEscalate: 0.5,
  coverageStop: 0.8,
};

export function buildStrategies(): Strategy[] {
  return [
    {
      id: 'S1',
      rank: 1,
      name: 'Warm Network Engine',
      short: 'Warm network',
      color: STRATEGY_COLORS.S1,
      bet: 'double_down',
      status: 'scale',
      thesis:
        'Trusted introductions convert. Alumni in brand roles, existing partners and creators vouch for us, so the first meeting starts at "fit" instead of "who are you".',
      mechanism:
        'Map alumni in Bengaluru brand/marketing roles; ask every confirmed partner for 2 referrals; pay creators ₹2.5K per qualified intro. Every intro gets a 48-hour meeting SLA and a pre-priced package with cash terms.',
      evidence:
        'Dataset: Warm Partner Introductions + Creator Network Referrals produced 18 opportunities, 18 proposals and 17 confirmations (1 lost). No cold-channel opportunity was ever confirmed and held.',
      costPerProspect: 80_000 / 60,
      maxProspects: 100,
      hoursFixed: 0,
      hoursPerProspect: 3.5,
      confidence: 0.85,
      base: { budget: 80_000, convRate: 0.85, proposalRate: 0.6, closeRate: 0.65, avgDeal: 100_000, collectRate: 0.8 },
      stretch: { budget: 95_000, convRate: 0.85, proposalRate: 0.6, closeRate: 0.7, avgDeal: 105_000, collectRate: 0.8 },
      validationTest:
        'Weeks 1–2: run 15 alumni/partner intros. Pass if ≥ 8 meetings held and ≥ 4 proposals sent within 10 days of intro.',
      kpis: ['Intro → meeting rate', 'Meeting → proposal ≤ 3 days', 'Proposal → signed %', 'Advance cleared by due date'],
      dependencies: 'Alumni database access; creator referral agreements; S3 cash terms embedded in every proposal.',
      risks: 'Warm pool saturates (~100 brands); intro quality varies by referrer; over-reliance on two owners.',
      overlap: 'Shares brands with S2 inbound; attribution stays with the originating campaign (dataset rule) and brand_id dedupes.',
      timeline: 'T-12w → T-4w, intros front-loaded in weeks 1–6.',
      thresholds: {
        scale: 'Proposal → signed ≥ 50% with ≥ 3 signed and contracted cash ≥ 10× spend',
        iterate: 'Proposal → signed 20–50%, or > 30% of open deals stalled > 7 days',
        stop: '≥ 5 proposals with < 20% signed',
      },
      playbook: {
        scale: 'Move budget from S5; add a second alumni mixer; raise creator referral fee to ₹4K.',
        iterate: 'Narrow to Food & beverage and Mobility referrers; send pre-priced packages before the first call.',
        stop: 'Return owner hours to S2 inbound and the cash desk.',
      },
    },
    {
      id: 'S2',
      rank: 2,
      name: 'Inbound Fast-Track Packages',
      short: 'Inbound packages',
      color: STRATEGY_COLORS.S2,
      bet: 'scale',
      status: 'scale',
      thesis:
        'Brands that raise their hand close fast. A public, fixed-price sponsor menu removes the custom-proposal loop and lets us demand advance payment up front.',
      mechanism:
        'Sponsor menu with 4 fixed packages (₹50K / ₹80K / ₹1.5L / ₹3L), 48-hour proposal SLA from form submission, 5% discount for 100% advance payment. Promoted to Bengaluru D2C/F&B founders.',
      evidence:
        'Dataset: Partner Interest Form brought 17 brands, 13 meetings and 7 opportunities; all 7 were confirmed.',
      costPerProspect: 50_000 / 35,
      maxProspects: 60,
      hoursFixed: 30,
      hoursPerProspect: 2,
      confidence: 0.75,
      base: { budget: 50_000, convRate: 0.9, proposalRate: 0.5, closeRate: 0.8, avgDeal: 80_000, collectRate: 0.85 },
      stretch: { budget: 60_000, convRate: 0.9, proposalRate: 0.5, closeRate: 0.85, avgDeal: 85_000, collectRate: 0.85 },
      validationTest:
        'Launch the menu page + 2 promoted posts. Pass if ≥ 10 qualified submissions in 14 days and ≥ 40% pick a listed package.',
      kpis: ['Qualified submissions / week', 'Submission → proposal time', '% choosing full advance', 'Proposal → signed %'],
      dependencies: 'Package deliverables agreed with the events team; S3 invoicing ready on day 1.',
      risks: 'Fixed prices leave money on the table with large brands; inbound volume depends on fest brand awareness.',
      overlap: 'Large inbound brands are routed to S4 (anchor) instead of a package, so S2 and S4 never bid for the same brand.',
      timeline: 'Menu live by T-11w; runs to T-2w.',
      thresholds: {
        scale: 'Proposal → signed ≥ 50% with ≥ 3 signed and contracted cash ≥ 10× spend',
        iterate: 'Fewer than 5 qualified submissions per week, or proposal → signed 20–50%',
        stop: '≥ 5 proposals with < 20% signed',
      },
      playbook: {
        scale: 'Add ₹20K promotion; add a ₹30K "starter" package for early-stage D2C brands.',
        iterate: 'A/B test package naming and the advance-payment discount (5% vs 8%).',
        stop: 'Keep the form as a passive channel; move promotion budget to S1.',
      },
    },
    {
      id: 'S3',
      rank: 3,
      name: 'Cash Acceleration Desk',
      short: 'Cash desk',
      color: STRATEGY_COLORS.S3,
      bet: 'must_do',
      status: 'active',
      thesis:
        'Signed is not collected. The north star is cash in the bank before the fest, so payment terms, vendor onboarding and invoicing must start before signature, not after.',
      mechanism:
        'One owner runs collections: vendor-code / PO checklist at proposal stage, invoice within 24h of confirmation, 50% advance due in 15 days, balance due 3 days before the fest, reminders at D+7 / D+12, escalation at D+15, 2% early-pay discount.',
      evidence:
        'Assumption: the dataset has no bank-receipt data ("reported value is not proof of bank receipt"). Collections behaviour is simulated and labelled as such.',
      costPerProspect: 0,
      maxProspects: 0,
      hoursFixed: 80,
      hoursPerProspect: 0,
      confidence: 0.6,
      base: { budget: 40_000, convRate: 0, proposalRate: 0, closeRate: 0, avgDeal: 0, collectRate: 0.1 },
      stretch: { budget: 40_000, convRate: 0, proposalRate: 0, closeRate: 0, avgDeal: 0, collectRate: 0.12 },
      validationTest: 'Apply to the first 10 signed deals. Pass if ≥ 70% of advances clear within 15 days of invoice.',
      kpis: ['Advance clearance rate', 'Days invoice → cash', 'Overdue ₹', 'Deals with vendor code before signature'],
      dependencies: 'Fest bank account and GST invoicing in place; template agreements with payment schedule.',
      risks: 'Strict terms may slow signatures for brands with fixed procurement cycles; discounts cost ~2% of advances.',
      overlap: 'Multiplies every other strategy; no pipeline of its own.',
      timeline: 'Live from day 1; peak load T-4w → T-0.',
      thresholds: {
        scale: 'Advance clearance ≥ 70% by due date',
        iterate: 'Advance clearance 50–70% or any tranche > 7 days overdue',
        stop: 'Never stopped; below 50% clearance escalates to the brand sponsor and the fest faculty lead',
      },
      playbook: {
        scale: 'Offer the early-pay discount to every remaining balance invoice.',
        iterate: 'Daily overdue call list; owner swaps for stuck accounts.',
        stop: 'Escalate: brand-side sponsor call; hold deliverables (stall placement) until advance clears.',
      },
    },
    {
      id: 'S4',
      rank: 4,
      name: 'Anchor & Category Exclusivity',
      short: 'Anchor / exclusivity',
      color: STRATEGY_COLORS.S4,
      bet: 'gated_test',
      status: 'planned',
      thesis:
        'Average confirmed ticket is ~₹93K. One title sponsor plus 3–4 category exclusives (beverage, mobility, fintech, edtech) lift ticket size 5–8× when brands bid for exclusivity.',
      mechanism:
        'Sealed-bid category exclusivity offered to qualified-but-unsigned brands plus 12 Bengaluru HQ brands; floor ₹4L, 50% advance mandatory at LOI.',
      evidence:
        'Assumption-heavy: the dataset has no deal above ₹2L, so ticket size and close rate are not observed. Treated as a time-boxed test.',
      costPerProspect: 60_000 / 12,
      maxProspects: 18,
      hoursFixed: 0,
      hoursPerProspect: 12,
      confidence: 0.35,
      base: { budget: 60_000, convRate: 0.5, proposalRate: 0.6, closeRate: 0.35, avgDeal: 600_000, collectRate: 0.55 },
      stretch: { budget: 60_000, convRate: 0.5, proposalRate: 0.6, closeRate: 0.4, avgDeal: 650_000, collectRate: 0.55 },
      validationTest: 'By T-8w: ≥ 3 brands in the sealed-bid process; ≥ 1 signed LOI by T-6w, otherwise stop.',
      kpis: ['Brands in bid process', 'LOIs signed', 'Legal redline days', 'Advance received by T-14'],
      dependencies: 'Exclusivity terms agreed by the fest committee; S3 advance-at-LOI clause.',
      risks: 'Corporate procurement pushes cash past the fest; exclusivity can block 2–3 smaller deals in the same category.',
      overlap: 'Cannibalises S1/S2 deals in the exclusive category; mitigated by limiting to 4 categories.',
      timeline: 'Pitch T-12w → T-8w; LOI gate T-6w; no new anchor talks after T-5w.',
      thresholds: {
        scale: '≥ 1 LOI with advance received by T-6w',
        iterate: '≥ 3 brands bidding but no LOI by T-6w',
        stop: '< 3 brands in process at T-8w, or no LOI by T-6w',
      },
      playbook: {
        scale: 'Open a second exclusive category; assign a dedicated owner.',
        iterate: 'Lower the floor to ₹3L or split exclusivity by fest day.',
        stop: 'Release categories back to S1/S2 packages; move remaining budget to S1.',
      },
    },
    {
      id: 'S5',
      rank: 5,
      name: 'Cold Outbound Sprint',
      short: 'Cold outbound',
      color: STRATEGY_COLORS.S5,
      bet: 'deprioritize',
      status: 'iterate',
      thesis:
        'Bulk email, LinkedIn and dormant-revival outreach create activity, not cash. Keep only a narrow LinkedIn list aimed at decision makers and route every positive reply into S1/S2 offers.',
      mechanism:
        'Stop bulk email; keep a 40-brand LinkedIn list for partnership decision makers; revive only brands that previously reached proposal stage.',
      evidence:
        'Dataset: Brand Discovery Email, Brand Leader LinkedIn and Past Conversation Revival produced 33 opportunities and 21 proposals but no confirmed partnership that held.',
      costPerProspect: 45_000 / 80,
      maxProspects: 250,
      hoursFixed: 0,
      hoursPerProspect: 1.5,
      confidence: 0.3,
      base: { budget: 45_000, convRate: 0.3, proposalRate: 0.35, closeRate: 0.1, avgDeal: 60_000, collectRate: 0.7 },
      stretch: { budget: 35_000, convRate: 0.3, proposalRate: 0.35, closeRate: 0.12, avgDeal: 60_000, collectRate: 0.7 },
      validationTest: 'One 2-week LinkedIn sprint with the package menu. Continue only if ≥ 1 signed per 15 proposals.',
      kpis: ['Positive reply rate', 'Reply → meeting', 'Proposal → signed', 'Opt-outs'],
      dependencies: 'Package menu from S2; LinkedIn seats.',
      risks: 'Sender reputation and opt-outs; consumes owner hours that warm channels convert 10× better.',
      overlap: 'Positive replies are handed to S2 packages; no separate deal desk.',
      timeline: 'Single 2-week sprint at T-10w; stop by default.',
      thresholds: {
        scale: 'Proposal → signed ≥ 50% with ≥ 3 signed',
        iterate: 'Any signed deal but < 1 per 10 proposals',
        stop: '≥ 5 proposals with < 20% signed, or ≥ 40 touches with < 15% conversation rate',
      },
      playbook: {
        scale: 'Unlikely; would re-open a 2nd sprint only with proof.',
        iterate: 'Drop email; LinkedIn only to Partnerships Managers.',
        stop: 'Pause sequences, move remaining budget to S1 and S2, hand positive replies to S2.',
      },
    },
  ];
}

// --- deterministic pseudo-random ------------------------------------------------
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rng(seed: string) {
  let a = hash(seed);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r: () => number, lo: number, hi: number) => Math.round(lo + r() * (hi - lo));
const at = (date: string, hh: string) => `${date}T${hh}:00+05:30`;

/**
 * Simulated collections ledger. For each cash opportunity that was confirmed in
 * the source data: 50% advance invoiced the day after confirmation (due +15d),
 * 50% balance invoiced at T-14 (or 2 days after confirmation if later), due T-3.
 * Payment behaviour is drawn deterministically per opportunity:
 *   55% prompt · 25% late · 12% procurement-delayed · 8% stuck.
 * Receipts later than the dataset's history end are left unpaid (unknown).
 */
export function buildTranches(src: SourceData, a: Assumptions): Tranche[] {
  const { hist } = cleanSource(src);
  const ev = src.event[0];
  const festStart = ev.event_starts_at;
  const festDate = festStart.slice(0, 10);
  const historyEndMs = ms(ev.history_end.slice(0, 10)) + DAY_MS - 1;
  const byOpp = new Map<string, typeof hist.rows>();
  for (const h of hist.rows) {
    const arr = byOpp.get(h.opportunity_id) ?? [];
    arr.push(h);
    byOpp.set(h.opportunity_id, arr);
  }
  const out: Tranche[] = [];
  for (const o of src.opportunities) {
    if (o.support_type !== 'cash') continue;
    const vs = (byOpp.get(o.opportunity_id) ?? []).sort((x, y) => ms(x.effective_at) - ms(y.effective_at));
    const conf = vs.find((v) => v.stage === 'partner_confirmed');
    if (!conf) continue;
    const withdrawn = vs.find((v) => ms(v.effective_at) > ms(conf.effective_at) && (v.stage === 'withdrawn' || v.stage === 'lost'));
    const value = conf.confirmed_value_inr || conf.proposed_value_inr;
    const confDate = istDate(conf.effective_at);
    const r = rng(o.opportunity_id);
    const roll = r();
    const profile = roll < 0.55 ? 'prompt' : roll < 0.8 ? 'late' : roll < 0.92 ? 'procurement' : 'stuck';
    const bigDelay = value >= 150_000 ? 5 : 0;

    const advAmt = Math.round(value * a.advancePct);
    const advInv = addDays(confDate, 1);
    const advDue = addDays(advInv, a.advanceDueDays);
    const balInv = [addDays(confDate, 2), addDays(festDate, -a.balanceInvoiceDaysBeforeFest)].sort().pop()!;
    const balDue = [addDays(festDate, -a.balanceDueDaysBeforeFest), addDays(balInv, 3)].sort().pop()!;

    let advPaid: string | null = null;
    let balPaid: string | null = null;
    if (!withdrawn) {
      if (profile === 'prompt') {
        advPaid = addDays(advInv, between(r, 5, 12) + bigDelay);
        balPaid = addDays(balInv, between(r, 4, 10) + bigDelay);
      } else if (profile === 'late') {
        advPaid = addDays(advDue, between(r, 2, 10) + bigDelay);
        balPaid = addDays(balDue, between(r, 1, 8) + bigDelay);
      } else if (profile === 'procurement') {
        advPaid = addDays(advInv, between(r, 20, 30) + bigDelay);
        balPaid = null;
      }
    }
    // keep balance after advance
    if (advPaid && balPaid && balPaid < advPaid) balPaid = addDays(advPaid, 2);
    const clip = (d: string | null) => (d && ms(at(d, '15:00')) <= historyEndMs ? at(d, '15:00') : null);
    const advRecv = clip(advPaid);
    const balRecv = clip(balPaid);
    const createdAt = conf.effective_at;
    const voidedAt = withdrawn ? withdrawn.effective_at : null;
    out.push({
      id: `TR-${o.opportunity_id}-A`,
      oppId: o.opportunity_id,
      label: 'Advance',
      pct: a.advancePct,
      amount: advAmt,
      createdAt,
      invoicedAt: at(advInv, '11:00'),
      dueAt: advDue,
      receivedAt: advRecv,
      receivedAmount: advRecv ? Math.round(advAmt * (1 - a.tdsRate)) : null,
      voidedAt,
      note: withdrawn ? 'Invoice voided when the partnership was withdrawn.' : undefined,
      _origin: 'seed',
    });
    out.push({
      id: `TR-${o.opportunity_id}-B`,
      oppId: o.opportunity_id,
      label: 'Balance',
      pct: 1 - a.advancePct,
      amount: value - advAmt,
      createdAt,
      invoicedAt: at(balInv, '11:00'),
      dueAt: balDue,
      receivedAt: balRecv,
      receivedAmount: balRecv ? Math.round((value - advAmt) * (1 - a.tdsRate)) : null,
      voidedAt,
      _origin: 'seed',
    });
  }
  return out;
}

/** Payment plan for a deal confirmed inside the app (no receipts yet). */
export function planTranchesFor(
  oppId: string,
  value: number,
  confirmedAt: string,
  festStartIso: string,
  a: Assumptions,
  origin: 'user' | 'copilot',
): Tranche[] {
  const confDate = confirmedAt.slice(0, 10);
  const festDate = festStartIso.slice(0, 10);
  const advAmt = Math.round(value * a.advancePct);
  const advInv = addDays(confDate, 1);
  const balInv = [addDays(confDate, 2), addDays(festDate, -a.balanceInvoiceDaysBeforeFest)].sort().pop()!;
  const balDue = [addDays(festDate, -a.balanceDueDaysBeforeFest), addDays(balInv, 3)].sort().pop()!;
  const stamp = Date.now().toString(36);
  return [
    {
      id: `TR-${oppId}-A-${stamp}`,
      oppId,
      label: 'Advance',
      pct: a.advancePct,
      amount: advAmt,
      createdAt: confirmedAt,
      invoicedAt: at(advInv, '11:00'),
      dueAt: addDays(advInv, a.advanceDueDays),
      receivedAt: null,
      receivedAmount: null,
      _origin: origin,
    },
    {
      id: `TR-${oppId}-B-${stamp}`,
      oppId,
      label: 'Balance',
      pct: 1 - a.advancePct,
      amount: value - advAmt,
      createdAt: confirmedAt,
      invoicedAt: at(balInv, '11:00'),
      dueAt: balDue,
      receivedAt: null,
      receivedAmount: null,
      _origin: origin,
    },
  ];
}

export const NEW_CAMPAIGNS: CampaignRow[] = [
  {
    campaign_name: 'Cash Acceleration Desk',
    channel: 'collections',
    objective: 'Convert signed partnerships into cash received before the festival',
    audience: 'Confirmed cash partners with open invoices',
    owner_name: 'Meera Iyer',
    planned_start_at: '2025-02-10T09:00:00+05:30',
    planned_end_at: '2025-04-11T18:00:00+05:30',
    created_at: '2025-02-08T09:00:00+05:30',
    sponsor_campaign_id: 'SC07',
    owner_id: 'T03',
    _origin: 'seed',
  },
  {
    campaign_name: 'Category Exclusivity Bids',
    channel: 'anchor',
    objective: 'Sell one title sponsorship and up to four category exclusives by sealed bid',
    audience: 'Qualified unsigned brands and Bengaluru HQ brands in beverage, mobility, fintech, edtech',
    owner_name: 'Riya Kapoor',
    planned_start_at: '2025-03-17T09:00:00+05:30',
    planned_end_at: '2025-04-04T18:00:00+05:30',
    created_at: '2025-03-15T09:00:00+05:30',
    sponsor_campaign_id: 'SC08',
    owner_id: 'T01',
    _origin: 'seed',
  },
];

function buildCampaignPlans(strategies: Strategy[], baseCashByStrategy: Record<string, number>): CampaignPlan[] {
  const raw: Omit<CampaignPlan, 'cashTarget'>[] = [
    { campaignId: 'SC01', strategyId: 'S5', budget: 40_000, committedSpend: 36_000, hours: 70, status: 'active', priority: 'P3' },
    { campaignId: 'SC02', strategyId: 'S1', budget: 30_000, committedSpend: 22_000, hours: 60, status: 'active', priority: 'P1' },
    { campaignId: 'SC03', strategyId: 'S5', budget: 45_000, committedSpend: 41_000, hours: 60, status: 'active', priority: 'P2' },
    { campaignId: 'SC04', strategyId: 'S2', budget: 35_000, committedSpend: 28_000, hours: 45, status: 'active', priority: 'P1' },
    { campaignId: 'SC05', strategyId: 'S1', budget: 50_000, committedSpend: 44_000, hours: 70, status: 'active', priority: 'P1' },
    { campaignId: 'SC06', strategyId: 'S5', budget: 15_000, committedSpend: 12_000, hours: 30, status: 'active', priority: 'P3' },
    { campaignId: 'SC07', strategyId: 'S3', budget: 40_000, committedSpend: 18_000, hours: 80, status: 'active', priority: 'P1' },
    { campaignId: 'SC08', strategyId: 'S4', budget: 60_000, committedSpend: 4_000, hours: 20, status: 'planned', priority: 'P2' },
  ];
  // campaign cash target = strategy base cash x the campaign's share of that strategy's budget
  const stratBudget: Record<string, number> = {};
  for (const r of raw) stratBudget[r.strategyId] = (stratBudget[r.strategyId] ?? 0) + r.budget;
  return raw.map((r) => ({
    ...r,
    // the cash desk has no deals of its own: its contribution shows up as higher realization on every other campaign
    cashTarget: r.strategyId === 'S3' ? 0 : Math.round(((baseCashByStrategy[r.strategyId] ?? 0) * r.budget) / (stratBudget[r.strategyId] || 1) / 1000) * 1000,
  }));
}

export function buildTargets(strategies: Strategy[], a: Assumptions): Targets {
  const base = runModel(strategies, scenarioFrom(strategies, 'base'), a).totals.cash;
  const stretch = runModel(strategies, scenarioFrom(strategies, 'stretch'), a).totals.cash;
  return {
    cashBase: roundTarget(base),
    cashStretch: roundTarget(stretch),
    label: 'Model target (assumption): sponsorship cash received before the festival opens',
  };
}

function seedTasks(): Task[] {
  // Owners and linked entities refer to real dataset records; status is simulated.
  const t = (
    id: string,
    title: string,
    ownerId: string,
    dueAt: string,
    status: Task['status'],
    priority: Task['priority'],
    linked: Task['linked'],
    detail: string,
    createdAt: string,
    completedAt: string | null = null,
  ): Task => ({ id, title, ownerId, dueAt, status, priority, linked, detail, createdAt, createdBy: 'seed', completedAt });
  return [
    t('TSK-001', 'Pause bulk Brand Discovery Email sequence', 'T02', '2025-03-21', 'todo', 'high', { type: 'campaign', id: 'SC01' }, 'Bulk discovery email has produced no confirmed deal. Pause it and hand positive replies to the package menu.', '2025-03-15'),
    t('TSK-002', 'Publish fixed-price sponsor menu on the partner form', 'T02', '2025-02-20', 'done', 'high', { type: 'campaign', id: 'SC04' }, 'Four packages, 5% discount for full advance.', '2025-02-10', '2025-02-19'),
    t('TSK-003', 'Second alumni mixer: invite list of 40 brand-side alumni', 'T01', '2025-03-07', 'done', 'medium', { type: 'campaign', id: 'SC02' }, '', '2025-02-24', '2025-03-06'),
    t('TSK-004', 'Raise creator referral fee to ₹4K for qualified intros', 'T05', '2025-03-14', 'done', 'medium', { type: 'campaign', id: 'SC05' }, '', '2025-03-01', '2025-03-12'),
    t('TSK-005', 'Category exclusivity bid deck + floor prices', 'T01', '2025-03-24', 'in_progress', 'high', { type: 'campaign', id: 'SC08' }, 'Gate: ≥ 3 brands in sealed-bid process by T-8w.', '2025-03-15'),
    t('TSK-006', 'Send T-14 balance invoices to all confirmed cash partners', 'T03', '2025-03-29', 'done', 'high', { type: 'campaign', id: 'SC07' }, '', '2025-03-20', '2025-03-29'),
    t('TSK-007', 'Vendor-code checklist for Mosaic Mobility before advance invoice', 'T03', '2025-04-04', 'in_progress', 'high', { type: 'opportunity', id: 'O004' }, 'Largest late-stage cash deal; procurement onboarding is the risk.', '2025-04-02'),
    t('TSK-008', 'Re-qualify unreviewed brands from Brand Discovery Email', 'T02', '2025-04-05', 'todo', 'low', { type: 'campaign', id: 'SC01' }, '', '2025-03-25'),
    t('TSK-009', 'Weekly collections stand-up: overdue list review', 'T03', '2025-04-08', 'todo', 'medium', { type: 'strategy', id: 'S3' }, '', '2025-03-01'),
    t('TSK-010', 'Decide go/stop on Brand Leader LinkedIn after sprint review', 'T01', '2025-03-31', 'todo', 'medium', { type: 'campaign', id: 'SC03' }, '12 opportunities, 8 proposals, no confirmed partnership that held.', '2025-03-20'),
  ];
}

export function buildPlan(src: SourceData): PlanLayer {
  const strategies = buildStrategies();
  const assumptions = { ...ASSUMPTIONS };
  const model = runModel(strategies, scenarioFrom(strategies, 'base'), assumptions);
  const baseCash: Record<string, number> = {};
  for (const r of model.rows) baseCash[r.id] = r.cash;
  return {
    strategies,
    campaignPlans: buildCampaignPlans(strategies, baseCash),
    tranches: buildTranches(src, assumptions),
    tasks: seedTasks(),
    people: PEOPLE,
    assumptions,
    thresholds: { ...THRESHOLDS },
    targets: buildTargets(strategies, assumptions),
  };
}

export function buildBaseline(raw: SourceData, candidateName: string): AppState {
  const source: SourceData = {
    ...raw,
    campaigns: [...raw.campaigns, ...NEW_CAMPAIGNS],
  };
  return {
    schemaVersion: 3,
    source,
    plan: buildPlan(source),
    settings: { asOf: DEFAULT_AS_OF, candidateName },
    audit: [],
    seq: 1,
    updatedAt: toIst(Date.parse('2025-04-11T20:00:00+05:30')),
  };
}
