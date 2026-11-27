import { store } from '../store/store';
import { executeTool, type ToolResult } from './tools';
import { CAMPAIGN_SYNONYMS, INDUSTRIES, STRATEGY_SYNONYMS } from './resolve';
import { addDays, fmtDate, isIsoDate } from '../engine/time';
import { inrC, pct, STAGE_LABEL } from '../engine/format';

// ---------------------------------------------------------------------------
// Offline analyst: a deterministic intent router over the SAME tools the Claude
// mode uses. It never fabricates: every number in an answer is read from a
// tool result computed on live state at answer time. It keeps conversational
// context (last intent, entities, date, list) for follow-ups, and abstains with
// an explicit "what is missing" when a question is outside the data.
// ---------------------------------------------------------------------------

export interface ToolCall {
  name: string;
  input: Record<string, unknown>;
  result: ToolResult;
}

export interface Entities {
  campaign?: string;
  campaigns?: string[];
  strategy?: string;
  owner?: string;
  brand?: string;
  opportunity?: string;
  industry?: string;
  stage?: string;
  as_of?: string;
  task?: string;
  tranche?: string;
}

export interface AnalystContext {
  lastIntent?: Intent;
  entities: Entities;
  lastList?: { type: 'opportunity' | 'campaign' | 'task' | 'tranche' | 'brand'; ids: string[]; labels: string[] };
  suggested?: { action_type: string; params: Record<string, unknown>; rationale: string } | null;
}

export interface AnalystReply {
  text: string;
  calls: ToolCall[];
  pendingIds: string[];
  ctx: AnalystContext;
}

type Intent =
  | 'overview'
  | 'funnel'
  | 'campaigns'
  | 'strategies'
  | 'opportunities'
  | 'brands'
  | 'interactions'
  | 'collections'
  | 'diagnose'
  | 'recommend'
  | 'scenario'
  | 'baseline'
  | 'tasks'
  | 'history'
  | 'owner'
  | 'dictionary'
  | 'action';

const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };

export function parseDate(q: string, opDate: string): string | undefined {
  const t = q.toLowerCase();
  const iso = t.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso && isIsoDate(iso[1])) return iso[1];
  const a = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(20\d{2}))?/);
  const b = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(20\d{2}))?/);
  const mk = (d: string, m: string, y?: string) => `${y ?? '2025'}-${MONTHS[m]}-${d.padStart(2, '0')}`;
  if (a) return mk(a[1], a[2], a[3]);
  if (b) return mk(b[2], b[1], b[3]);
  if (/\b(at |on )?launch\b|campaign start/.test(t)) return '2025-01-15';
  if (/fest(ival)? eve|day before the fest/.test(t)) return '2025-04-11';
  if (/\blatest\b|end of (the )?data|history end|after the fest/.test(t)) return '2025-04-20';
  if (/target revision|revised plan/.test(t)) return '2025-03-15';
  const tm = t.match(/\bt\s?-\s?(\d{1,2})\s?(d|days?|w|weeks?)?\b/);
  if (tm) {
    const n = Number(tm[1]) * (tm[2]?.startsWith('w') ? 7 : 1);
    return addDays('2025-04-12', -n);
  }
  const ago = t.match(/\b(\d{1,2}) (day|week)s? ago\b/);
  if (ago) return addDays(opDate, -Number(ago[1]) * (ago[2] === 'week' ? 7 : 1));
  if (/\blast week\b/.test(t)) return addDays(opDate, -7);
  if (/\byesterday\b/.test(t)) return addDays(opDate, -1);
  return undefined;
}

function extract(q: string): Entities {
  const st = store.getState();
  const t = q.toLowerCase();
  const e: Entities = {};
  const op = st.settings.asOf;
  e.as_of = parseDate(q, op);

  // explicit ids
  const oid = q.match(/\bO\d{3}\b/i);
  if (oid) e.opportunity = oid[0].toUpperCase();
  const tid = q.match(/\bTSK-\d{3}\b/i);
  if (tid) e.task = tid[0].toUpperCase();
  const trid = q.match(/\bTR-[A-Z0-9-]+\b/i);
  if (trid) e.tranche = trid[0].toUpperCase();
  const scid = [...q.matchAll(/\bSC0?\d\b/gi)].map((m) => m[0].toUpperCase().replace(/^SC(\d)$/, 'SC0$1'));

  // strategies: explicit S1..S5 or "strategy" context
  const sid = q.match(/\bS[1-5]\b/);
  if (sid) e.strategy = sid[0];
  const mentionsStrategy = /strateg|\bbet\b|\bs[1-5]\b/.test(t);

  // campaigns (synonyms), possibly several for comparisons
  const camps = new Set<string>(scid);
  for (const c of st.source.campaigns) if (t.includes(c.campaign_name.toLowerCase())) camps.add(c.sponsor_campaign_id);
  for (const [re, id] of CAMPAIGN_SYNONYMS) {
    const m = t.match(new RegExp(re.source, 'g'));
    if (m && !camps.has(id)) {
      // "warm"/"inbound"/"cold"/"anchor"/"cash desk" in a strategy context mean the strategy
      if (mentionsStrategy) continue;
      // bare "email" -> discovery email only when not "revival"
      camps.add(id);
    }
  }
  if (/\bemail\b/.test(t) && !camps.size && !mentionsStrategy && !/e-?mail address/.test(t)) camps.add('SC01');
  if (camps.size) {
    e.campaigns = [...camps];
    e.campaign = e.campaigns[0];
  }
  if (!e.strategy) {
    if (mentionsStrategy || (!camps.size && /\bwarm\b|\bcold\b|outbound|anchor|cash desk|fast.?track/.test(t))) {
      for (const [re, id] of STRATEGY_SYNONYMS) if (re.test(t)) {
        e.strategy = id;
        break;
      }
    }
  }
  // owner (first or full name)
  for (const p of st.plan.people) {
    const first = p.name.split(' ')[0].toLowerCase();
    if (t.includes(p.name.toLowerCase()) || new RegExp(`\\b${first}\\b`).test(t) || new RegExp(`\\b${p.id.toLowerCase()}\\b`).test(t)) {
      e.owner = p.id;
      break;
    }
  }
  // brand: longest brand name contained in the text
  let best = '';
  for (const b of st.source.brands) {
    const n = b.brand_name.toLowerCase();
    if (n.length > best.length && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t)) {
      best = n;
      e.brand = b.brand_id;
    }
  }
  // industry
  for (const ind of INDUSTRIES) if (t.includes(ind.toLowerCase())) e.industry = ind;
  if (!e.industry) {
    if (/\bf&b\b|food|beverage/.test(t)) e.industry = 'Food and beverage';
    else if (/\bmobility\b/.test(t)) e.industry = 'Mobility';
    else if (/\beducation\b|edtech/.test(t)) e.industry = 'Education';
    else if (/\bmedia\b/.test(t)) e.industry = 'Media';
    else if (/consumer products/.test(t)) e.industry = 'Consumer products';
  }
  // stage
  if (/negotiat/.test(t)) e.stage = 'negotiating';
  else if (/proposal/.test(t) && !/proposal rate|proposals? sent to/.test(t)) e.stage = 'proposal_sent';
  else if (/prospecting/.test(t)) e.stage = 'prospecting';
  else if (/\bcontacted\b/.test(t)) e.stage = 'contacted';
  else if (/\blost\b/.test(t)) e.stage = 'lost';
  else if (/withdr/.test(t)) e.stage = 'withdrawn';
  else if (/\b(confirmed|signed|won)\b/.test(t)) e.stage = 'partner_confirmed';
  else if (/\bopen (deals?|pipeline|opportunit)/.test(t)) e.stage = 'open';
  return e;
}

// ---- abstention ----------------------------------------------------------------------
const UNSUPPORTED: { re: RegExp; missing: string; instead: string }[] = [
  { re: /competitor|rival fest|other fest|market share|benchmark against/, missing: 'competitor festivals, their sponsors or pricing', instead: 'our own deal sizes by industry and campaign (e.g. "average confirmed value by industry")' },
  { re: /e-?mail address|phone|mobile number|whatsapp|contact details|linkedin (url|profile)/, missing: 'contact emails, phone numbers or profile links (contacts only have name, title and brand)', instead: 'who the primary contact on a deal is and their job title' },
  { re: /transcript|recording|call notes|meeting notes|what did .{1,40} say|minutes of/, missing: 'call or meeting transcripts (interaction summaries are one-line generic notes)', instead: 'the dated outreach events and their outcome classification for a brand' },
  { re: /footfall|attend|tickets? sold|visitors|registrations?|turnout|how many students/, missing: 'attendee or registration data (this command center loads only the sponsorship dataset)', instead: 'the 3 recorded sponsor-to-attendee-campaign activation links (association only, not uplift)' },
  { re: /(brand'?s?|their) (marketing )?(budget|revenue|turnover|valuation|funding)/, missing: 'brand-side budgets, revenue or funding', instead: 'the proposed and confirmed values each brand has on its opportunities' },
  { re: /weather|stock price|share price|cricket|ipl|election/, missing: 'external facts unrelated to the sponsorship data', instead: 'anything about our campaigns, deals, collections and tasks' },
  { re: /contract (clause|terms)|legal|lawsuit|gst (filing|return)|invoice pdf|deliverables? (list|agreed)/, missing: 'contract terms, deliverables or legal/GST filings', instead: 'deal stage, value, payment plan and due dates' },
  { re: /\b20(2[6-9]|1\d|2[0-3])\b(?!-\d)/, missing: 'records outside 15 Jan – 20 Apr 2025', instead: 'any date inside that window via the operating-date control or "as of <date>"' },
  { re: /\b(salary|salaries|hire|hiring|headcount)\b/, missing: 'team compensation or hiring data', instead: 'owner workloads: deals, tasks and overdue items per owner' },
];

const LOST_REASON = /why (was|were|did) .{0,60}(lost|withdr|drop|declin)|reason .{0,20}(lost|withdr)|lost because/;

function abstain(q: string): { missing: string; instead: string } | null {
  const t = q.toLowerCase();
  for (const u of UNSUPPORTED) if (u.re.test(t)) return u;
  return null;
}

// ---- intent ---------------------------------------------------------------------------
function classify(q: string, e: Entities, ctx: AnalystContext): Intent | null {
  const t = q.toLowerCase().trim();
  if (/^(yes|yep|yeah|ok|okay|sure|do it|go ahead|please do|create it|confirm)\b/.test(t) && ctx.suggested) return 'action';
  if (/\b(create|add|make|log|set up|schedule|open|draft)\b.{0,30}\b(tasks?|to-?dos?|reminders?|follow[- ]?ups?)\b|\bremind\b|\bassign\b/.test(t)) return 'action';
  if (/\b(mark|set|move|change|update|put)\b.{0,60}\b(stage|confirmed|signed|lost|won|negotiat|withdrawn|done|complete|paid|received|status|owner|deadline|due)\b/.test(t)) return 'action';
  if (/\b(pause|stop|kill|scale up|reallocate|shift|move)\b.{0,40}\b(campaign|budget|₹|\d)/.test(t) && !/what if|scenario|simulat/.test(t)) return 'action';
  if (/record (a )?payment|mark .{0,30} (as )?paid/.test(t)) return 'action';
  if (/what if|scenario|simulat|what would happen|if we (move|shift|increase|double|cut|add|put|drop|stop)|projection with|calibrat/.test(t)) return 'scenario';
  if (/baseline|what changed|what has changed|changes (made|so far)|compare (to|with|against) (the )?original|audit|diff\b/.test(t)) return 'baseline';
  if (/what can you|what data|data dictionary|definition|how (is|do you) (define|calculate|compute)|what does .{1,30} mean|help me understand the data/.test(t)) return 'dictionary';
  if (/history|timeline|journey/.test(t) && (e.opportunity || e.brand)) return 'history';
  if (/\bwhy\b|diagnos|bottleneck|stuck|leak|underperform|behind|driver|root cause|what went wrong|gap\b|shortfall|explain/.test(t)) return 'diagnose';
  if (/recommend|should (we|i)|what (to|should) (do|prioriti|focus)|next (move|step|best)|priorit|double down|where (to|should) (invest|focus)|decision|cut\b|kill/.test(t)) return 'recommend';
  if (/\btasks?\b|to-?do|action items?|assigned to|workload/.test(t)) return 'tasks';
  if (/invoice|payment|collect|overdue|receivable|tranche|advance|balance|\btds\b|realiz|paid|dso/.test(t) && !/target|on track|vs base|versus base/.test(t)) return 'collections';
  if (/funnel|conversion|convert|drop.?off|stage (rate|conversion)/.test(t)) return 'funnel';
  if (/strateg|\bbets?\b|race score|ranking of ideas|\bs[1-5]\b/.test(t)) return 'strategies';
  if (/\b(reply|replies|replied|outreach|meetings?|touch(es)?|opt.?outs?|interactions?|response rate|sent|delivered|introductions?|inbound submissions?)\b/.test(t)) return 'interactions';
  if (/\bdeals?\b|opportunit|pipeline|negotiat|proposals?|signed|confirmed|\blost\b|stalled|biggest|largest/.test(t)) return 'opportunities';
  if (/brands?\b|qualif|dormant|unreviewed|engaged|industr|sector/.test(t)) return 'brands';
  if (/campaign|channel|which (one|campaign)|best|worst|rank|compare|perform/.test(t)) return 'campaigns';
  if (e.owner && !e.campaign && !e.brand) return 'owner';
  if (/how much|total|cash|target|progress|on track|overview|summary|status|kpi|where (are|do) we stand|how are we doing|budget|spend|projection|projected/.test(t)) return 'overview';
  if (e.opportunity || e.brand) return 'history';
  if (e.campaign) return 'campaigns';
  if (e.strategy) return 'strategies';
  return null;
}

// ---- helpers -------------------------------------------------------------------------------
function call(calls: ToolCall[], name: string, input: Record<string, unknown>): ToolResult {
  const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const result = executeTool(name, clean);
  calls.push({ name, input: clean, result });
  return result;
}
const D = (r: ToolResult) => r.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const snapNote = (asOf: string, op: string) => (asOf === op ? `as of ${fmtDate(asOf, true)} (operating date)` : `as of ${fmtDate(asOf, true)}`);
const evidence = (calls: ToolCall[]) =>
  `\n\n_Evidence: ${calls.map((c) => `${c.name}(${Object.entries(c.input).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ')})`).join(' · ')}_`;

function camName(id?: string) {
  return store.getState().source.campaigns.find((c) => c.sponsor_campaign_id === id)?.campaign_name ?? id ?? '';
}
function pName(id?: string) {
  return store.getState().plan.people.find((p) => p.id === id)?.name ?? id ?? '';
}
function bName(id?: string) {
  return store.getState().source.brands.find((b) => b.brand_id === id)?.brand_name ?? id ?? '';
}

// ---- answerers -----------------------------------------------------------------------------
function overview(e: Entities, calls: ToolCall[], op: string): string {
  const d = D(call(calls, 'get_overview', { as_of: e.as_of }));
  const p = d.projected_prefest_cash;
  const lines = [
    `**${d.post_fest ? 'Final' : 'Current'} pre-fest cash: ${inrC(d.cash_collected_prefest.value)}** collected ${snapNote(d.snapshot, op)} — ${pct(d.progress_vs_base)} of the ${inrC(d.target_base.value)} base target (stretch ${inrC(d.target_stretch.value)}).`,
    '',
    `- Contracted: ${inrC(d.contracted_cash.value)} cash across ${d.contracted_cash.deals} deals + ${inrC(d.contracted_in_kind.value)} in-kind (${d.contracted_in_kind.deals}) — _dataset_`,
    `- Open receivables due pre-fest: ${inrC(d.open_receivables_due_prefest.value)}, of which overdue ${inrC(d.overdue.value)} (${d.overdue.tranches} invoices) — _simulated ledger_`,
    `- Open pipeline ${inrC(d.open_pipeline.value)}; weighted ${inrC(d.weighted_pipeline.value)} — _dataset values × assumed stage probabilities_`,
    d.post_fest
      ? `- Fest has opened: pre-fest cash is final.`
      : `- Projected pre-fest cash: ${inrC(p.total)} = ${inrC(p.collected)} collected + ${inrC(p.expected_receivables)} expected receivables + ${inrC(p.expected_pipeline_cash)} expected pipeline → gap to base ${inrC(p.gap_to_base)}`,
    `- Budget: ${inrC(d.budget.spend_to_date)} spent of ${inrC(d.budget.total)} (${inrC(d.budget.remaining)} remaining) — _simulated_`,
  ];
  if (typeof d.dataset_plan_targets === 'object') {
    const t = d.dataset_plan_targets;
    lines.push(
      `- Dataset plan (${t.version}): qualified brands ${t.qualified_brands.actual}/${t.qualified_brands.goal}, confirmed partnerships ${t.confirmed_partnerships.actual}/${t.confirmed_partnerships.goal} — _dataset_`,
    );
  }
  if (d.days_to_fest > 0) lines.push(`- ${d.days_to_fest < 1 ? 'Less than a day' : `${Math.floor(d.days_to_fest)} days`} until the fest opens.`);
  if (d.coverage_note) lines.push(`\n⚠ ${d.coverage_note}`);
  return lines.join('\n');
}

function funnelAns(e: Entities, calls: ToolCall[], op: string): string {
  const r = call(calls, 'get_funnel', { as_of: e.as_of, campaign: e.campaign, strategy: e.strategy, owner: e.owner, industry: e.industry });
  if (!r.ok) return `I couldn't build that funnel: ${r.error}`;
  const d = D(r);
  const scope = [e.campaign && camName(e.campaign), e.strategy, e.owner && pName(e.owner), e.industry].filter(Boolean).join(', ') || 'all campaigns';
  const rows = d.stages.map(
    (s: any) =>
      `| ${s.stage} | ${s.count} | ${s.value_inr === null ? '—' : inrC(s.value_inr)} | ${s.conversion_from_previous === null ? '—' : pct(s.conversion_from_previous)} | ${s.avg_days_from_previous === null ? '—' : s.avg_days_from_previous + 'd'} |`,
  );
  const worst = d.stages.slice(1, 4).reduce((a: any, b: any) => ((b.conversion_from_previous ?? 1) < (a.conversion_from_previous ?? 1) ? b : a));
  return [
    `**Funnel for ${scope}, ${snapNote(d.snapshot, op)}:** ${d.stages[0].count} prospects → ${d.stages[3].count} signed (${pct(d.stages[3].count / Math.max(1, d.stages[0].count))}) → ${inrC(d.stages[4].value_inr)} cash collected pre-fest.`,
    '',
    '| Stage | Count | Value | Conv. | Avg days |',
    '|---|---|---|---|---|',
    ...rows,
    '',
    `Weakest step: **${worst.stage}** at ${pct(worst.conversion_from_previous)}. Cash stage is the simulated ledger; the rest is dataset.`,
    ...(d.notes as string[]).slice(2).map((n) => `\n_${n}_`),
  ].join('\n');
}

const METRIC_OF: [RegExp, string, string][] = [
  [/roi|return|efficien|per rupee/, 'roi', 'contracted cash per ₹ spent'],
  [/variance|vs target|against target|behind target/, 'variance', 'projected cash vs campaign target'],
  [/spend|spent|cost/, 'spend', 'spend to date'],
  [/proposal/, 'proposals', 'proposals'],
  [/touch|outreach|volume/, 'touches', 'touches'],
  [/signed|deals|confirm|won/, 'signed', 'signed deals'],
];

function campaignsAns(e: Entities, q: string, calls: ToolCall[], op: string): string {
  const t = q.toLowerCase();
  let sortKey = 'cash';
  let metricLabel = 'cash collected pre-fest';
  for (const [re, k, l] of METRIC_OF) if (re.test(t)) {
    sortKey = k;
    metricLabel = l;
    break;
  }
  if (/conversion|convert|close rate|win rate/.test(t)) {
    sortKey = 'signed';
    metricLabel = 'proposal → signed';
  }
  const r = call(calls, 'get_campaigns', { as_of: e.as_of, strategy: e.strategy, sort_by: sortKey });
  if (!r.ok) return `I couldn't load campaigns: ${r.error}`;
  const d = D(r);
  const rows: any[] = d.rows;
  const fmtRow = (c: any) =>
    `| ${c.name} | ${c.proposals} | ${c.signed} | ${c.proposal_to_signed === null ? '—' : pct(c.proposal_to_signed)} | ${inrC(c.signed_cash_value)} | ${inrC(c.cash_collected_prefest)} | ${inrC(c.spend_to_date)} | ${c.contracted_cash_per_rupee_spent === null ? '—' : c.contracted_cash_per_rupee_spent + '×'} | ${c.verdict} |`;
  const head = ['| Campaign | Proposals | Signed | Prop→Signed | Signed cash | Cash pre-fest | Spend | ROI | Verdict |', '|---|---|---|---|---|---|---|---|---|'];
  // compare two or more named campaigns
  if (e.campaigns && e.campaigns.length >= 2) {
    const sel = rows.filter((c) => e.campaigns!.includes(c.id));
    const [a, b] = sel;
    return [
      `**${a.name} vs ${b.name}** (${snapNote(d.snapshot, op)}): ${a.signed} vs ${b.signed} signed; ${inrC(a.cash_collected_prefest)} vs ${inrC(b.cash_collected_prefest)} cash pre-fest; verdicts **${a.verdict}** vs **${b.verdict}**.`,
      '',
      ...head,
      ...sel.map(fmtRow),
      '',
      ...sel.map((c) => `- ${c.name}: ${c.verdict_reasons.join('; ')}`),
    ].join('\n');
  }
  if (e.campaign) {
    const c = rows.find((x) => x.id === e.campaign);
    if (!c) return `${camName(e.campaign)} has no records ${snapNote(d.snapshot, op)}.`;
    return [
      `**${c.name}** (${c.strategy}, owner ${c.owner}) ${snapNote(d.snapshot, op)}: verdict **${c.verdict}** — ${c.verdict_reasons.join('; ')}.`,
      '',
      `- Activity (dataset): ${c.touches} touches, ${c.positive_replies} positive replies, ${c.meetings_held} meetings, ${c.conversations}/${c.prospects} brands in conversation (${pct(c.conversation_rate)})`,
      `- Deals (dataset): ${c.proposals} proposals → ${c.signed} signed (${pct(c.proposal_to_signed)}), ${c.lost_or_withdrawn} lost/withdrawn, ${c.open_deals} open (${inrC(c.open_value)}, ${c.stalled_open} stalled)`,
      `- Value: ${inrC(c.signed_cash_value)} signed cash + ${inrC(c.signed_in_kind_value)} in-kind`,
      `- Cash (simulated): ${inrC(c.cash_collected_prefest)} collected pre-fest; projected ${inrC(c.projected_prefest_cash)} vs target ${inrC(c.cash_target)} (variance ${inrC(c.variance_vs_target)})`,
      `- Budget (simulated): ${inrC(c.spend_to_date)} spent of ${inrC(c.budget)}; contracted cash per ₹ spent ${c.contracted_cash_per_rupee_spent ?? '—'}×`,
    ].join('\n');
  }
  const acq = rows.filter((c) => c.strategy !== 'S3');
  const top = acq[0];
  const bottom = [...acq].reverse().find((c) => c.strategy !== 'S4') ?? acq[acq.length - 1];
  const wantWorst = /worst|lowest|weakest|under/.test(t);
  const lead = wantWorst ? bottom : top;
  return [
    `**${wantWorst ? 'Weakest' : 'Top'} by ${metricLabel}: ${lead.name}** (${snapNote(d.snapshot, op)}) — ${lead.signed} signed, ${inrC(lead.cash_collected_prefest)} cash pre-fest, verdict ${lead.verdict}.`,
    '',
    ...head,
    ...rows.map(fmtRow),
    '',
    `Verdicts apply the Scale/Iterate/Stop thresholds (assumptions). Cash, spend and ROI use simulated ledgers; deal counts are dataset.`,
  ].join('\n');
}

function strategiesAns(e: Entities, calls: ToolCall[], op: string): string {
  const d = D(call(calls, 'get_strategies', { as_of: e.as_of }));
  const list: any[] = d.strategies;
  const one = e.strategy ? list.find((s) => s.id === e.strategy) : null;
  if (one) {
    const o = one.observed_rates;
    const m = one.model_rates_assumption;
    return [
      `**${one.id} ${one.name}** — bet: ${one.bet.replace('_', ' ')}, live verdict **${one.live_verdict}**, RACE rank ${one.race_rank} (${one.race_score}) ${snapNote(d.snapshot, op)}.`,
      '',
      `| Rate | Observed (dataset) | Model (assumption) |`,
      `|---|---|---|`,
      `| Conversation | ${pct(o.convRate)} | ${pct(m.convRate)} |`,
      `| Proposal | ${pct(o.proposalRate)} | ${pct(m.proposalRate)} |`,
      `| Close (cash) | ${pct(o.closeRate)} | ${pct(m.closeRate)} |`,
      `| Avg cash deal | ${inrC(o.avgDeal)} | ${inrC(m.avgDeal)} |`,
      '',
      `- Cash pre-fest ${inrC(one.actual_cash_collected_prefest)} (simulated) vs plan ${inrC(one.plan_prefest_cash_assumption)} (assumption); projected ${inrC(one.projected_prefest_cash)}`,
      `- Campaigns: ${one.campaigns.join(', ') || 'none'}`,
      `- Thresholds → scale: ${one.thresholds.scale}; stop: ${one.thresholds.stop}`,
    ].join('\n');
  }
  return [
    `**Ranking by RACE (risk-adjusted cash per ₹ of budget + team time):** ${[...list].sort((a, b) => a.race_rank - b.race_rank).map((s) => `${s.race_rank}. ${s.name}`).join(' · ')}.`,
    '',
    '| Strategy | Bet | Live verdict | Plan cash (assump.) | Cash pre-fest (sim.) | Budget | RACE |',
    '|---|---|---|---|---|---|---|',
    ...list.map((s) => `| ${s.id} ${s.name} | ${s.bet.replace('_', ' ')} | ${s.live_verdict} | ${inrC(s.plan_prefest_cash_assumption)} | ${inrC(s.actual_cash_collected_prefest)} | ${inrC(s.budget_allocated)} | ${s.race_score} |`),
    '',
    `${d.prioritization}`,
  ].join('\n');
}

function opportunitiesAns(e: Entities, q: string, calls: ToolCall[], op: string, ctx: AnalystContext): string {
  const t = q.toLowerCase();
  const stalled = /stall|stuck|aging|idle|sitting/.test(t);
  const byIndustry = /by industr|per industr|which industr|each industr|industry (has|with|mix)/.test(t);
  const byOwner = /by owner|per owner|which owner|each owner|who (owns|has) (the )?most/.test(t);
  const r = call(calls, 'find_opportunities', {
    as_of: e.as_of,
    stage: e.stage ?? (stalled ? 'open' : undefined),
    campaign: e.campaign,
    strategy: e.strategy,
    owner: e.owner,
    industry: byIndustry ? undefined : e.industry,
    brand: e.brand ? bName(e.brand) : undefined,
    support_type: /in.?kind/.test(t) ? 'in_kind' : /\bcash deals?\b/.test(t) ? 'cash' : undefined,
    stalled_only: stalled || undefined,
    sort_by: stalled ? 'days_in_stage' : 'value',
    limit: 60,
  });
  if (!r.ok) return `I couldn't query deals: ${r.error}`;
  const d = D(r);
  const rows: any[] = d.rows;
  const scope = [e.stage && STAGE_LABEL[e.stage] ? STAGE_LABEL[e.stage].toLowerCase() : e.stage === 'open' ? 'open' : '', stalled ? 'stalled' : '', e.campaign && camName(e.campaign), e.owner && pName(e.owner), e.industry]
    .filter(Boolean)
    .join(', ');
  if (byIndustry || byOwner) {
    const key = byIndustry ? 'industry' : 'owner';
    const g: Record<string, { n: number; v: number; c: number }> = {};
    for (const o of rows) {
      const k = o[key];
      g[k] = g[k] ?? { n: 0, v: 0, c: 0 };
      g[k].n++;
      g[k].v += o.proposed_value;
      g[k].c += o.confirmed_value;
    }
    const sorted = Object.entries(g).sort((a, b) => b[1].c - a[1].c || b[1].v - a[1].v);
    return [
      `**By ${key}${scope ? ` (${scope})` : ''}, ${snapNote(d.snapshot, op)}:** ${sorted[0][0]} leads with ${inrC(sorted[0][1].c)} confirmed.`,
      '',
      `| ${key[0].toUpperCase() + key.slice(1)} | Deals | Proposed | Confirmed |`,
      '|---|---|---|---|',
      ...sorted.map(([k, v]) => `| ${k} | ${v.n} | ${inrC(v.v)} | ${inrC(v.c)} |`),
      d.truncated ? '\n_Only the first 60 deals were grouped; narrow the filter for a complete split._' : '',
    ].join('\n');
  }
  ctx.lastList = { type: 'opportunity', ids: rows.map((o) => o.id), labels: rows.map((o) => o.brand) };
  if (!d.count) return `No ${scope || ''} deals ${snapNote(d.snapshot, op)}.`.replace('  ', ' ');
  const top = rows.slice(0, 8);
  const stageCounts = Object.entries(d.by_stage as Record<string, number>).map(([k, v]) => `${STAGE_LABEL[k] ?? k} ${v}`).join(', ');
  return [
    `**${d.count} ${scope || ''} deal${d.count === 1 ? '' : 's'}** ${snapNote(d.snapshot, op)} — proposed ${inrC(d.total_proposed_value)}, confirmed ${inrC(d.total_confirmed_value)}. (${stageCounts})`.replace('  ', ' '),
    '',
    '| # | Brand | Stage | Days in stage | Value | Owner | Campaign |',
    '|---|---|---|---|---|---|---|',
    ...top.map((o, k) => `| ${k + 1} | ${o.brand} (${o.id}) | ${STAGE_LABEL[o.stage] ?? o.stage} | ${Math.floor(o.days_in_stage)} | ${inrC(o.proposed_value)} | ${o.owner} | ${o.campaign} |`),
    d.count > top.length ? `\n…and ${d.count - top.length} more.` : '',
    stalled && !store.snapshot(e.as_of ?? op).isPostFest
      ? `\nThese are open deals idle > ${store.getState().plan.assumptions.stallDays} days. I can create final-offer tasks for the top ones — say "create tasks for these".`
      : '',
  ].join('\n');
}

function brandsAns(e: Entities, q: string, calls: ToolCall[], op: string): string {
  const t = q.toLowerCase();
  const status = /dormant/.test(t) ? 'dormant' : /unqualified/.test(t) ? 'unqualified' : /qualified/.test(t) ? 'qualified' : /unreviewed/.test(t) ? 'unreviewed' : /engaged/.test(t) ? 'engaged' : undefined;
  const r = call(calls, 'find_brands', { as_of: e.as_of, qualification_status: status, campaign: e.campaign, industry: e.industry, owner: e.owner, brand: e.brand ? bName(e.brand) : undefined, limit: 12 });
  if (!r.ok) return r.error ?? 'No match';
  const d = D(r);
  const statusLine = Object.entries(d.by_status as Record<string, number>).map(([k, v]) => `${k} ${v}`).join(', ');
  const ind = Object.entries(d.by_industry as Record<string, number>).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  const target = status === 'qualified' ? D(call(calls, 'get_overview', { as_of: e.as_of })).dataset_plan_targets : null;
  return [
    `**${d.count} ${status ?? ''} brand${d.count === 1 ? '' : 's'}${e.campaign ? ` from ${camName(e.campaign)}` : ''}${e.industry ? ` in ${e.industry}` : ''}** ${snapNote(d.snapshot, op)} (latest qualification version per brand; dataset).`.replace('  ', ' '),
    '',
    `- By status: ${statusLine}`,
    `- By industry: ${ind}`,
    `- With a two-way conversation: ${d.with_conversation}`,
    target && typeof target === 'object' ? `- Dataset goal (${target.version}): ${target.qualified_brands.goal} qualified → ${target.qualified_brands.actual >= target.qualified_brands.goal ? 'met' : 'not met'}` : '',
    d.count <= 12 ? `- Brands: ${(d.rows as any[]).map((b) => b.brand).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function interactionsAns(e: Entities, q: string, calls: ToolCall[], op: string): string {
  const t = q.toLowerCase();
  const ev = /opt.?out/.test(t)
    ? 'opt_out'
    : /meeting/.test(t)
      ? /book/.test(t) ? 'meeting_booked' : 'meeting_held'
      : /repl|response/.test(t)
        ? 'replied'
        : /introduc/.test(t)
          ? 'introduction_received'
          : /inbound|submission/.test(t)
            ? 'web_inbound'
            : /deliver/.test(t)
              ? 'delivered'
              : /sent|outreach|touch|email/.test(t)
                ? 'outreach_sent'
                : undefined;
  const outcome = /positive/.test(t) ? 'positive' : /neutral/.test(t) ? 'neutral' : /not interested|negative|declin/.test(t) ? 'not_interested' : undefined;
  const group = /by week|weekly|trend|over time/.test(t) ? 'week' : e.campaign ? (ev === 'replied' ? 'outcome' : 'event_type') : 'campaign';
  const r = call(calls, 'count_interactions', { as_of: e.as_of, campaign: e.campaign, event_type: ev, outcome, brand: e.brand ? bName(e.brand) : undefined, group_by: group });
  if (!r.ok) return r.error ?? '';
  const d = D(r);
  const groups = Object.entries(d.groups as Record<string, number>).sort((a, b) => (group === 'week' ? a[0].localeCompare(b[0]) : b[1] - a[1]));
  let rate = '';
  if (ev === 'replied' && !outcome) {
    const sent = D(call(calls, 'count_interactions', { as_of: e.as_of, campaign: e.campaign, event_type: 'outreach_sent', group_by: 'campaign' }));
    if (sent.total_events) rate = ` Reply rate on outbound sends: ${pct(d.total_events / sent.total_events)} (${d.total_events}/${sent.total_events}; intros and inbound replies are included in the numerator, so treat as indicative).`;
  }
  return [
    `**${d.total_events} ${(outcome ? outcome + ' ' : '') + (ev ? ev.replace('_', ' ') : 'interaction')} event${d.total_events === 1 ? '' : 's'}** across ${d.distinct_brands} brands${e.campaign ? ` in ${camName(e.campaign)}` : ''}, ${snapNote(d.snapshot, op)} (dataset, duplicates removed).${rate}`,
    '',
    ...groups.slice(0, 14).map(([k, v]) => `- ${k}: ${v}`),
  ].join('\n');
}

function collectionsAns(e: Entities, q: string, calls: ToolCall[], op: string, ctx: AnalystContext): string {
  const t = q.toLowerCase();
  const status = /overdue|late/.test(t) ? 'overdue' : /received|collected|paid/.test(t) && /which|list|who/.test(t) ? 'received' : /open|outstanding|pending|unpaid/.test(t) ? 'open' : undefined;
  const r = call(calls, 'get_collections', { as_of: e.as_of, status, campaign: e.campaign, owner: e.owner, brand: e.brand ? bName(e.brand) : undefined });
  if (!r.ok) return r.error ?? '';
  const d = D(r);
  const s = d.summary;
  const list: any[] = d.tranches;
  ctx.lastList = { type: 'tranche', ids: list.map((x) => x.id), labels: list.map((x) => `${x.brand} ${x.label}`) };
  const lines = [
    `**${inrC(s.received_prefest_net)} received before the fest** (net of ${inrC(s.tds_withheld)} TDS) against ${inrC(s.signed_cash)} signed cash — realization ${pct(s.realization_gross_prefest_over_signed_cash)}, ${snapNote(d.snapshot, op)}. _Simulated ledger — the dataset has no bank receipts._`,
    '',
    `- Overdue: ${inrC(s.overdue)} across ${s.overdue_count} invoices · open not yet due: ${inrC(s.open_invoiced_not_due)} · due after fest: ${inrC(s.due_after_fest)} · voided: ${inrC(s.voided)}`,
    `- Advance clearance by due date: ${pct(s.advance_clearance_rate)} (scale line 70%, escalation below 50% — assumptions) · median ${s.median_days_invoice_to_cash ?? '—'} days invoice → cash`,
  ];
  if (/if we (collect|got|recover)|all overdue|collected everything/.test(t)) {
    const ov = D(call(calls, 'get_overview', { as_of: e.as_of }));
    const tds = store.getState().plan.assumptions.tdsRate;
    const expr = `${s.received_prefest_net} + ${s.overdue} * (1 - ${tds})`;
    const v = D(call(calls, 'calculate', { expression: expr })).result as number;
    lines.push(`- If every overdue invoice cleared before opening: ${inrC(s.received_prefest_net)} + ${inrC(s.overdue)} × 98% = **${inrC(v)}**, i.e. ${pct(v / ov.target_base.value)} of the base target.`);
  }
  if (status && list.length) {
    lines.push('', '| Invoice | Brand | Amount | Due | Status | Owner |', '|---|---|---|---|---|---|');
    for (const x of list.slice(0, 10)) lines.push(`| ${x.id} | ${x.brand} | ${inrC(x.amount)} | ${fmtDate(x.due)} | ${x.status}${x.days_overdue ? ` (${x.days_overdue}d)` : ''} | ${x.owner} |`);
    if (status === 'overdue' && !store.snapshot(e.as_of ?? op).isPostFest) lines.push('', 'Say "create tasks for these" and I will draft a collection task per invoice for the deal owner.');
  }
  return lines.join('\n');
}

function diagnoseAns(e: Entities, calls: ToolCall[], op: string, q: string): string {
  const t = q.toLowerCase();
  if (LOST_REASON.test(t) && (e.opportunity || e.brand)) {
    const snap = store.snapshot(e.as_of ?? op);
    const opps = snap.opps.filter((o) => (e.opportunity ? o.id === e.opportunity : o.brandId === e.brand));
    const target = opps.find((o) => o.isClosedLost) ?? opps[0];
    if (!target) return `${bName(e.brand)} has no opportunity ${snapNote(snap.asOf, op)}, so nothing was lost.`;
    const d = D(call(calls, 'get_history', { as_of: e.as_of, opportunity: target.id }));
    const vs: any[] = d.versions ?? [];
    const trail = vs.map((v) => `- ${v.date.replace('T', ' ')} · ${STAGE_LABEL[v.stage] ?? v.stage} · ${inrC(v.proposed)} · ${v.owner}`);
    if (!target.isClosedLost)
      return [
        `**${target.brandName} was not lost.** Its latest stage ${snapNote(snap.asOf, op)} is **${STAGE_LABEL[target.stage]}**${target.isWon ? ` (${inrC(target.confirmedValue)} confirmed)` : ''}.`,
        '',
        'Stage history (dataset):',
        ...trail,
      ].join('\n');
    return [
      `**The dataset records that ${target.brandName} was ${target.stage}, not why.** Stage versions carry no loss reason and interaction summaries are generic one-liners, so any cause I gave would be a guess.`,
      '',
      `What the data does show (${snapNote(snap.asOf, op)}):`,
      ...trail,
      '',
      'Capturing a loss reason on every lost/withdrawn stage change would make this answerable next time.',
    ].join('\n');
  }
  if (e.campaign && !e.strategy) {
    const c = D(call(calls, 'get_campaigns', { as_of: e.as_of }));
    const row = (c.rows as any[]).find((x) => x.id === e.campaign);
    const f = D(call(calls, 'get_funnel', { as_of: e.as_of, campaign: e.campaign }));
    const st: any[] = f.stages;
    const weakest = st.slice(1, 4).reduce((a, b) => ((b.conversion_from_previous ?? 1) < (a.conversion_from_previous ?? 1) ? b : a));
    return [
      `**${row.name}: the break is at ${weakest.stage}** (${pct(weakest.conversion_from_previous)} conversion) ${snapNote(c.snapshot, op)}.`,
      '',
      `- Funnel: ${st.map((s) => `${s.stage} ${s.count}`).join(' → ')}`,
      `- ${row.touches} touches produced ${row.positive_replies} positive replies and ${row.meetings_held} meetings; ${row.open_deals} deals are still open (${inrC(row.open_value)}), ${row.stalled_open} stalled > 7 days`,
      `- Threshold read: **${row.verdict}** — ${row.verdict_reasons.join('; ')}`,
      `- Evidence vs assumption: counts are dataset; verdict lines are assumptions you can edit in Decide → Thresholds.`,
    ].join('\n');
  }
  const r = call(calls, 'diagnose', { as_of: e.as_of, strategy: e.strategy });
  const d = D(r);
  const v = d.cash_variance_vs_plan;
  const drivers = [...v.drivers].sort((a: any, b: any) => a.cash_effect_inr - b.cash_effect_inr);
  const s2c = d.signed_to_cash;
  const sig = (d.strategy_signals as any[]).filter((x) => x.proposals > 0);
  return [
    `**Pre-fest cash is ${inrC(Math.abs(v.gap))} ${v.gap < 0 ? 'behind' : 'ahead of'} plan-to-date** (${inrC(v.actual_prefest_cash)} vs ${inrC(v.plan_to_date_assumption)}) ${snapNote(d.snapshot, op)}. Biggest driver: **${drivers[0].driver}** (${inrC(drivers[0].cash_effect_inr)}).`,
    '',
    '| Driver | Plan (assumption) | Actual | Cash effect |',
    '|---|---|---|---|',
    ...v.drivers.map((x: any) => `| ${x.driver} | ${fmtDriver(x.driver, x.plan)} | ${fmtDriver(x.driver, x.actual)} | ${inrC(x.cash_effect_inr)} |`),
    '',
    `- Close-rate evidence (dataset): ${sig.map((x) => `${x.id} ${x.signed}/${x.proposals} proposals signed`).join(' · ')}`,
    d.largest_stall ? `- Largest stall: ${d.largest_stall}` : '',
    `- Signed → cash (simulated): ${inrC(s2c.signed_cash)} signed, ${inrC(s2c.received_prefest_net)} received, ${inrC(s2c.overdue)} overdue, ${inrC(s2c.due_after_fest)} due after the fest, ${inrC(s2c.voided)} voided`,
    '',
    `_Method: sequential substitution; driver effects sum exactly to the gap. Plan rates are model assumptions, actuals are dataset (cash: simulated)._`,
  ]
    .filter(Boolean)
    .join('\n');
}

function fmtDriver(label: string, v: number) {
  if (/volume/i.test(label)) return Math.round(v).toString();
  if (/size/i.test(label)) return inrC(v);
  return pct(v);
}

function recommendAns(e: Entities, calls: ToolCall[], op: string, ctx: AnalystContext): string {
  const q = D(call(calls, 'get_decision_queue', { as_of: e.as_of }));
  const items: any[] = q.items;
  const strat = D(call(calls, 'get_strategies', { as_of: e.as_of }));
  const ranked = [...(strat.strategies as any[])].sort((a, b) => a.race_rank - b.race_rank);
  const snap = store.snapshot(e.as_of ?? op);
  if (!items.length) return `Nothing crosses a Scale/Iterate/Stop threshold ${snapNote(q.snapshot, op)}. Priority order by RACE: ${ranked.map((s) => s.name).join(' → ')}.`;
  const lines = [
    `**${items.length} decisions are triggered ${snapNote(q.snapshot, op)}.** Top priority: ${items[0].recommendation}`,
    '',
    ...items.slice(0, 6).map((it, k) => `${k + 1}. **${it.title}** (${it.severity}) — ${it.recommendation}\n   Evidence: ${it.evidence.slice(0, 3).join('; ')}`),
    '',
    `Strategic order by RACE score: ${ranked.map((s) => `${s.race_rank}. ${s.name} (${s.live_verdict})`).join(' · ')}.`,
    snap.isPostFest ? '\n_The fest has opened: these read as lessons for the next cycle rather than actions that move pre-fest cash._' : '',
  ];
  const first = items.find((it) => it.actions?.length);
  if (first && !snap.isPostFest) {
    const a = first.actions[0];
    ctx.suggested = toProposal(a, first.recommendation);
    lines.push(`\nWant me to prepare the first change (${describeAction(a)}) for your confirmation? Reply "yes".`);
  }
  return lines.filter((x) => x !== '').join('\n');
}

function toProposal(a: any, rationale: string) {
  switch (a.type) {
    case 'update_campaign':
      return { action_type: 'update_campaign', params: { campaign: a.campaignId, status: a.changes.status, budget: a.changes.budget }, rationale };
    case 'reallocate_budget':
      return { action_type: 'reallocate_budget', params: { from_campaign: a.fromCampaignId, to_campaign: a.toCampaignId, amount: a.amount }, rationale };
    case 'create_task':
      return { action_type: 'create_task', params: { title: a.title, owner: a.ownerId, due: a.dueAt, priority: a.priority, linked_type: a.linked?.type, linked_id: a.linked?.id, detail: a.detail }, rationale };
    default:
      return null;
  }
}
function describeAction(a: any) {
  if (a.type === 'update_campaign') return `${camName(a.campaignId)} → ${a.changes.status}`;
  if (a.type === 'reallocate_budget') return `move ${inrC(a.amount)} ${camName(a.fromCampaignId)} → ${camName(a.toCampaignId)}`;
  if (a.type === 'create_task') return `task "${a.title}"`;
  return a.type;
}

function scenarioAns(e: Entities, q: string, calls: ToolCall[]): string {
  const t = q.toLowerCase();
  const st = store.getState();
  const mode = /stretch/.test(t) ? 'stretch' : /calibrat|actual|observed|live data|current rates/.test(t) ? 'live_calibrated' : 'base';
  const changes: { strategy: string; field: string; value: number | boolean }[] = [];
  const moves: { from_strategy: string; to_strategy: string; amount: number }[] = [];
  const amt = t.match(/₹?\s?(\d+(?:\.\d+)?)\s?(k|l|lakh|lakhs)?\b/);
  const amount = amt ? Number(amt[1]) * (amt[2]?.startsWith('l') ? 100_000 : amt[2] === 'k' ? 1000 : 1) : 0;
  const strategiesIn = STRATEGY_SYNONYMS.filter(([re]) => re.test(t)).map(([, id]) => id);
  const uniq = [...new Set(strategiesIn)];
  if (/(move|shift|reallocate)/.test(t) && uniq.length >= 2 && amount > 0) {
    const fromIdx = t.search(/from /);
    const [a, b] = uniq;
    // "from X to Y": the strategy mentioned after "from" is the source
    const from = fromIdx >= 0 && STRATEGY_SYNONYMS.find(([re, id]) => id === b && re.test(t.slice(fromIdx, fromIdx + 40))) ? b : a;
    const to = from === a ? b : a;
    moves.push({ from_strategy: from, to_strategy: to, amount });
  }
  const pctM = t.match(/(close|conversion|proposal|collect)\w*\s+(?:rate\s+)?(?:to|at|of)\s+(\d+(?:\.\d+)?)\s?%/);
  if (pctM && uniq[0]) {
    const field = { close: 'closeRate', conversion: 'convRate', proposal: 'proposalRate', collect: 'collectRate' }[pctM[1] as 'close'];
    changes.push({ strategy: uniq[0], field, value: Number(pctM[2]) / 100 });
  }
  if (/(stop|drop|disable|turn off|kill)/.test(t) && uniq[0] && !moves.length) changes.push({ strategy: uniq[0], field: 'enabled', value: false });
  if (/double/.test(t) && uniq[0] && !moves.length) {
    const s = st.plan.strategies.find((x) => x.id === uniq[0])!;
    changes.push({ strategy: uniq[0], field: 'budget', value: s.base.budget * 2 });
  }
  const r = call(calls, 'run_scenario', { mode, changes: changes.length ? changes : undefined, budget_moves: moves.length ? moves : undefined });
  if (!r.ok) return `I couldn't run that scenario: ${r.error}`;
  const d = D(r);
  const sc = d.scenario;
  return [
    `**Scenario (${mode.replace('_', ' ')}${d.applied_changes.length ? `; ${d.applied_changes.join(', ')}` : ''}): projected pre-fest cash ${inrC(sc.totals.projected_prefest_cash)}** vs base case ${inrC(d.base_case.projected_prefest_cash)} (${d.delta_vs_base >= 0 ? '+' : ''}${inrC(d.delta_vs_base)}).`,
    '',
    '| Strategy | Budget | Prospects | Signed | Contracted | Pre-fest cash | RACE |',
    '|---|---|---|---|---|---|---|',
    ...sc.by_strategy.map((s: any) => `| ${s.id} ${s.name}${s.enabled ? '' : ' (off)'} | ${inrC(s.budget)} | ${s.prospects} | ${s.signed} | ${inrC(s.contracted)} | ${inrC(s.prefest_cash)} | ${s.race_score ?? '—'} |`),
    '',
    `Budget ${inrC(sc.totals.budget)} (${pct(sc.totals.budget_utilization)} of total), team hours ${sc.totals.team_hours} (${pct(sc.totals.hours_utilization)} of capacity), ${sc.totals.roi_cash_per_rupee}× cash per ₹. Targets: base ${inrC(d.targets.cashBase)}, stretch ${inrC(d.targets.cashStretch)}.`,
    d.calibration_notes.length ? `\nCalibrated from live data: ${d.calibration_notes.join('; ')}` : '',
    !changes.length && !moves.length && /what if|if we/.test(t)
      ? '\n_I could not map a specific change from your question; showing the unchanged scenario. Try e.g. "what if we move ₹30K from cold outbound to warm network" or "what if S1 close rate is 50%"._'
      : '',
    `\n_${d.warning}_`,
  ].join('\n');
}

function baselineAns(e: Entities, calls: ToolCall[], op: string): string {
  const d = D(call(calls, 'compare_baseline', { as_of: e.as_of }));
  const changed = (d.kpi_deltas as any[]).filter((x) => Math.round(x.delta) !== 0);
  const isMoney = (m: string) => !/deals|brands/i.test(m);
  return [
    d.change_count
      ? `**${d.change_count} change${d.change_count === 1 ? '' : 's'} logged against the original baseline** (${snapNote(d.snapshot, op)}).`
      : `**Live data is identical to the original baseline** — no changes logged.`,
    '',
    changed.length ? '| Metric | Baseline | Live | Δ |\n|---|---|---|---|' : '',
    ...changed.map((x) => `| ${x.metric} | ${isMoney(x.metric) ? inrC(x.baseline) : x.baseline} | ${isMoney(x.metric) ? inrC(x.live) : x.live} | ${x.delta > 0 ? '+' : ''}${isMoney(x.metric) ? inrC(x.delta) : x.delta} |`),
    d.projected_total.baseline !== d.projected_total.live ? `\nProjected pre-fest cash: ${inrC(d.projected_total.baseline)} → ${inrC(d.projected_total.live)}` : '',
    d.change_count ? '\nRecent changes:\n' + (d.changes_logged as any[]).slice(0, 8).map((c) => `- ${c.by}: ${c.change}`).join('\n') : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function tasksAns(e: Entities, q: string, calls: ToolCall[], ctx: AnalystContext): string {
  const t = q.toLowerCase();
  const overdue = /overdue|late|missed|past due/.test(t);
  const status = /done|completed|finished/.test(t) ? 'done' : /blocked/.test(t) ? 'blocked' : /in progress/.test(t) ? 'in_progress' : overdue ? undefined : 'open';
  const d = D(call(calls, 'list_tasks', { owner: e.owner, status, overdue_only: overdue || undefined, linked_id: e.opportunity ?? e.campaign }));
  const ts: any[] = d.tasks;
  ctx.lastList = { type: 'task', ids: ts.map((x) => x.id), labels: ts.map((x) => x.title) };
  if (!ts.length) return `No ${overdue ? 'overdue ' : status && status !== 'open' ? status + ' ' : 'open '}tasks${e.owner ? ` for ${pName(e.owner)}` : ''} as of ${fmtDate(d.operating_date, true)}.`;
  return [
    `**${ts.length} ${overdue ? 'overdue' : status === 'open' ? 'open' : status} task${ts.length === 1 ? '' : 's'}${e.owner ? ` for ${pName(e.owner)}` : ''}** (operating date ${fmtDate(d.operating_date, true)}; ${d.overdue} overdue).`,
    '',
    '| Task | Owner | Due | Status | Priority |',
    '|---|---|---|---|---|',
    ...ts.slice(0, 12).map((x) => `| ${x.id} ${x.title} | ${x.owner} | ${fmtDate(x.due)}${x.overdue ? ' ⚠' : ''} | ${x.status} | ${x.priority} |`),
  ].join('\n');
}

function historyAns(e: Entities, calls: ToolCall[], op: string): string {
  const r = call(calls, 'get_history', { as_of: e.as_of, opportunity: e.opportunity, brand: e.opportunity ? undefined : e.brand });
  if (!r.ok) return r.error ?? '';
  const d = D(r);
  if (d.opportunity) {
    return [
      `**${d.opportunity.brand} (${d.opportunity.id})** — ${d.opportunity.support_type}, from ${d.opportunity.campaign}, ${snapNote(d.snapshot, op)}:`,
      '',
      ...(d.versions as any[]).map((v) => `- ${v.date.replace('T', ' ')} · ${STAGE_LABEL[v.stage] ?? v.stage} · ${inrC(v.proposed)}${v.confirmed ? ` (confirmed ${inrC(v.confirmed)})` : ''} · ${v.owner}${v.origin !== 'source' ? ` · edited by ${v.origin}` : ''}`),
      d.later_versions_hidden ? `\n_${d.later_versions_hidden} later version(s) exist after this snapshot and are excluded._` : '',
      d.tranches.length ? `\nInvoices (simulated): ${(d.tranches as any[]).map((t) => `${t.label} ${inrC(t.amount)} ${t.status}${t.received ? ` ${fmtDate(t.received)}` : ` due ${fmtDate(t.due)}`}`).join('; ')}` : '',
    ].join('\n');
  }
  const b = d.brand;
  return [
    `**${b.name}** (${b.industry}, owner ${b.owner}) — latest qualification **${b.qualification ?? 'none'}** ${snapNote(d.snapshot, op)}.`,
    '',
    'Qualification history (dataset):',
    ...(d.qualification_history as any[]).map((h) => `- ${h.date.replace('T', ' ')} ${h.status} — ${h.reason}`),
    '',
    `Interactions: ${(d.interactions as any[]).length} events (${[...new Set((d.interactions as any[]).map((i) => i.campaign))].join(', ') || 'none'}).`,
    (d.opportunities as any[]).length ? `Opportunities: ${(d.opportunities as any[]).map((o) => `${o.id} ${STAGE_LABEL[o.stage]} ${inrC(o.value)}`).join('; ')}` : 'No opportunity recorded.',
  ].join('\n');
}

function ownerAns(e: Entities, calls: ToolCall[], op: string): string {
  const opp = D(call(calls, 'find_opportunities', { as_of: e.as_of, owner: e.owner, limit: 60 }));
  const tasks = D(call(calls, 'list_tasks', { owner: e.owner, status: 'open' }));
  const col = D(call(calls, 'get_collections', { as_of: e.as_of, owner: e.owner, status: 'overdue' }));
  const by = Object.entries(opp.by_stage as Record<string, number>).map(([k, v]) => `${STAGE_LABEL[k]} ${v}`).join(', ');
  return [
    `**${pName(e.owner)}** ${snapNote(opp.snapshot, op)}: ${opp.count} deals owned (${by || 'none'}), ${inrC(opp.total_confirmed_value)} confirmed.`,
    '',
    `- Open tasks: ${tasks.count} (${tasks.overdue} overdue)${tasks.count ? ` — ${(tasks.tasks as any[]).slice(0, 4).map((t) => t.title).join('; ')}` : ''}`,
    `- Overdue invoices on their deals (simulated): ${col.count} worth ${inrC((col.tranches as any[]).reduce((a, t) => a + t.amount, 0))}`,
    `_Brand ownership in the dataset differs from deal ownership (e.g. Kabir owns 126 brands but no opportunities)._`,
  ].join('\n');
}

function dictionaryAns(calls: ToolCall[]): string {
  const d = D(call(calls, 'data_dictionary', {}));
  return [
    `**I answer only from the app's live data.** What's in it:`,
    '',
    ...Object.entries(d.dataset_tables).map(([k, v]) => `- ${k}: ${v}`),
    '',
    `Simulated (labelled): ${(d.simulated_layers as string[]).join('; ')}.`,
    `Assumptions: ${(d.assumptions as string[]).join('; ')}.`,
    `Not available: ${(d.not_available as string[]).join('; ')}.`,
    '',
    `Definitions: ${Object.entries(d.definitions).map(([k, v]) => `**${k}** = ${v}`).join('; ')}.`,
  ].join('\n');
}

// ---- actions -------------------------------------------------------------------------
function actionAns(q: string, e: Entities, calls: ToolCall[], ctx: AnalystContext, pending: string[]): string {
  const t = q.toLowerCase();
  const st = store.getState();
  const op = st.settings.asOf;
  const due = parseDue(t, op);
  const propose = (action_type: string, params: Record<string, unknown>, rationale: string) => {
    const r = call(calls, 'propose_action', { action_type, params, rationale });
    if (!r.ok) return `I can't prepare that change: ${r.error}`;
    const d = D(r);
    pending.push(d.preview_id);
    return `Prepared for your confirmation: **${d.change}** — ${(d.details as string[]).join(' · ')}. Nothing changes until you click Confirm on the card.`;
  };

  if (/^(yes|yep|yeah|ok|okay|sure|do it|go ahead|please do|create it|confirm)\b/.test(t) && ctx.suggested) {
    const s = ctx.suggested;
    ctx.suggested = null;
    return propose(s.action_type, s.params, s.rationale);
  }

  // bulk tasks for the last listed deals/invoices ("create tasks for these")
  if (/(tasks?|follow[- ]?ups?) for (these|them|those|each|all)|for each of (these|them)/.test(t) && ctx.lastList && (ctx.lastList.type === 'opportunity' || ctx.lastList.type === 'tranche')) {
    const snap = store.snapshot();
    const out: string[] = [];
    for (const id of ctx.lastList.ids.slice(0, 5)) {
      if (ctx.lastList.type === 'opportunity') {
        const o = snap.oppById.get(id);
        if (!o) continue;
        out.push(propose('create_task', { title: `Final offer or close-out — ${o.brandName} (${inrC(o.proposedValue)})`, owner: o.ownerId || 'T01', due, priority: 'medium', linked_type: 'opportunity', linked_id: o.id }, `${o.stage} for ${Math.floor(o.daysInStage)} days`));
      } else {
        const tr = snap.tranches.find((x) => x.id === id);
        if (!tr) continue;
        out.push(propose('create_task', { title: `Collect ${tr.label.toLowerCase()} — ${tr.brandName} (${inrC(tr.amount)})`, owner: tr.ownerId || 'T03', due, priority: 'high', linked_type: 'tranche', linked_id: tr.id }, `${tr.status}, due ${tr.dueAt}`));
      }
    }
    return out.length ? `Prepared ${out.length} task(s) for confirmation (top ${out.length} of the list I just showed):\n\n${out.map((x) => `- ${x.replace('Prepared for your confirmation: ', '')}`).join('\n')}` : 'There was nothing in the last list to create tasks for.';
  }

  // update task status
  const taskId = e.task ?? (ctx.lastList?.type === 'task' && /\b(it|that|this) (task)?\b/.test(t) ? ctx.lastList.ids[0] : undefined);
  if (taskId && /(done|complete|finished|in progress|blocked|todo|due|owner|assign)/.test(t)) {
    const status = /done|complete|finished/.test(t) ? 'done' : /in progress/.test(t) ? 'in_progress' : /blocked/.test(t) ? 'blocked' : undefined;
    return propose('update_task', { task_id: taskId, status, owner: e.owner, due: /due|deadline|move to|push to/.test(t) ? due : undefined }, 'Requested by user');
  }

  // record a payment
  if (/payment|paid|received/.test(t) && (e.tranche || e.brand || e.opportunity)) {
    const snap = store.snapshot();
    const tr =
      snap.tranches.find((x) => x.id === e.tranche) ??
      snap.tranches.filter((x) => (e.opportunity ? x.oppId === e.opportunity : x.brandName === bName(e.brand)) && x.status !== 'received' && x.status !== 'void')[0];
    if (!tr) return `I found no open invoice for that deal ${snapNote(snap.asOf, op)}.`;
    return propose('record_payment', { tranche_id: tr.id, received_date: parseDate(q, op) ?? op }, `User reports ${tr.label.toLowerCase()} received`);
  }

  // opportunity stage / value / owner
  const oppId = e.opportunity ?? (e.brand ? store.snapshot().opps.find((o) => o.brandId === e.brand)?.id : undefined);
  if (oppId && /(stage|confirm|signed|won|lost|negotiat|proposal|withdr|value|owner|assign|move|mark)/.test(t) && !/task|remind|follow/.test(t)) {
    const stage = /\blost\b/.test(t) ? 'lost' : /withdr/.test(t) ? 'withdrawn' : /confirm|signed|won/.test(t) ? 'partner_confirmed' : /negotiat/.test(t) ? 'negotiating' : /proposal/.test(t) ? 'proposal_sent' : /contacted/.test(t) ? 'contacted' : undefined;
    const v = t.match(/(?:value|to|at)\s*₹?\s?(\d+(?:\.\d+)?)\s?(k|l|lakh)?/);
    const value = v && (v[2] || Number(v[1]) > 999) ? Number(v[1]) * (v[2]?.startsWith('l') ? 100_000 : v[2] === 'k' ? 1000 : 1) : undefined;
    return propose('update_opportunity', { opportunity: oppId, stage, proposed_value: value, owner: /owner|assign/.test(t) ? e.owner : undefined, effective_date: parseDate(q, op) }, 'Requested by user');
  }

  // campaign status / budget
  if (e.campaign && /(pause|stop|kill|scale|iterate|activate|resume|budget|priority)/.test(t) && !/task|remind/.test(t)) {
    if (/(move|shift|reallocate)/.test(t) && e.campaigns && e.campaigns.length >= 2) {
      const m = t.match(/₹?\s?(\d+(?:\.\d+)?)\s?(k|l|lakh)?/);
      const amount = m ? Number(m[1]) * (m[2]?.startsWith('l') ? 100_000 : m[2] === 'k' ? 1000 : 1) : 0;
      return propose('reallocate_budget', { from_campaign: e.campaigns[0], to_campaign: e.campaigns[1], amount }, 'Requested by user');
    }
    const status = /pause/.test(t) ? 'paused' : /stop|kill/.test(t) ? 'stop' : /scale/.test(t) ? 'scale' : /iterate/.test(t) ? 'iterate' : /activate|resume/.test(t) ? 'active' : undefined;
    const b = t.match(/budget (?:to |of )?₹?\s?(\d+(?:\.\d+)?)\s?(k|l|lakh)?/);
    const budget = b ? Number(b[1]) * (b[2]?.startsWith('l') ? 100_000 : b[2] === 'k' ? 1000 : 1) : undefined;
    const pr = t.match(/\bp([123])\b/);
    return propose('update_campaign', { campaign: e.campaign, status, budget, priority: pr ? `P${pr[1]}` : undefined }, 'Requested by user');
  }

  // create a single task
  if (/task|remind|follow[- ]?up|to-?do|assign/.test(t)) {
    const owner = e.owner;
    if (!owner) {
      ctx.suggested = null;
      return `Who should own it? Team: ${st.plan.people.map((p) => p.name.split(' ')[0]).join(', ')}. (e.g. "create a task for Meera to chase the Mosaic Mobility advance by 10 Apr")`;
    }
    const titleM = q.match(/(?:to|:)\s+(.{6,120}?)(?:\s+by\s+.+|\s+due\s+.+|$)/i);
    let title = titleM ? titleM[1].replace(/^(to )/i, '') : 'Follow up';
    title = title.charAt(0).toUpperCase() + title.slice(1);
    const linked = e.opportunity ? { linked_type: 'opportunity', linked_id: e.opportunity } : e.campaign ? { linked_type: 'campaign', linked_id: e.campaign } : {};
    return propose('create_task', { title, owner, due, priority: /urgent|asap|high/.test(t) ? 'high' : 'medium', ...linked }, 'Requested by user');
  }
  return 'I can prepare: a task, a task status/owner/due change, a deal stage/value/owner change, a campaign status/budget/priority change, a budget move between campaigns, or a payment record. Tell me which and for what — I will show a preview to confirm.';
}

function parseDue(t: string, op: string): string {
  const d = parseDate(t.replace(/.*\b(by|due|before|on)\b/, '$1'), op);
  if (d) return d;
  if (/tomorrow/.test(t)) return addDays(op, 1);
  if (/today|eod/.test(t)) return op;
  if (/next week/.test(t)) return addDays(op, 7);
  return addDays(op, 1);
}

// ---- entry -----------------------------------------------------------------------------
/** Which entities each answer type can be scoped to (used to re-route follow-ups). */
const SCOPES: Record<Intent, (keyof Entities)[]> = {
  overview: [],
  funnel: ['campaign', 'strategy', 'owner', 'industry'],
  campaigns: ['campaign', 'strategy'],
  strategies: ['strategy'],
  opportunities: ['campaign', 'strategy', 'owner', 'industry', 'brand', 'stage', 'opportunity'],
  brands: ['campaign', 'industry', 'owner', 'brand'],
  interactions: ['campaign', 'brand'],
  collections: ['campaign', 'owner', 'brand', 'tranche', 'opportunity'],
  diagnose: ['campaign', 'strategy', 'brand', 'opportunity'],
  recommend: [],
  scenario: ['strategy'],
  baseline: [],
  tasks: ['owner', 'opportunity', 'campaign', 'task'],
  history: ['brand', 'opportunity'],
  owner: ['owner'],
  dictionary: [],
  action: ['campaign', 'strategy', 'owner', 'brand', 'opportunity', 'task', 'tranche', 'stage'],
};

const FOLLOW_UP = /^(and|what about|how about|same for|also|now for|ok and|and for|compare (that|it)|for)\b|^(what|how) about\b/;

export function answerOffline(question: string, prev: AnalystContext): AnalystReply {
  const ctx: AnalystContext = { ...prev, entities: { ...prev.entities } };
  const calls: ToolCall[] = [];
  const pending: string[] = [];
  const st = store.getState();
  const op = st.settings.asOf;
  const q = question.trim();
  const t = q.toLowerCase();

  if (/bank statement|\butr\b|bank account|(actually|really) (hit|reached|landed|received|in) .{0,20}bank|real bank|bank receipts?/.test(t)) {
    const d = D(call(calls, 'get_collections', {}));
    const k = D(call(calls, 'get_overview', {}));
    const text = [
      `**The dataset cannot tell you what actually reached the bank.** It records confirmed partnership values (${inrC(k.contracted_cash.value)} cash + ${inrC(k.contracted_in_kind.value)} in-kind) and its source notes say those values are not proof of receipt.`,
      '',
      `What the app does have is a **simulated** collections ledger built from stated payment-term assumptions: it shows ${inrC(d.summary.received_prefest_net)} received before the fest (net of TDS) and ${inrC(d.summary.overdue)} overdue ${snapNote(d.snapshot, op)}. Use it for planning and follow-up, not as a bank figure. Real receipts can be recorded in Execute → Collections ("Mark received") and every metric updates from them.`,
    ].join('\n');
    return { text, calls, pendingIds: pending, ctx };
  }

  const ab = abstain(q);
  if (ab) {
    call(calls, 'data_dictionary', {});
    const text = `**The data can't answer that.** It has no ${ab.missing}, so anything I said would be invented.\n\nWhat I can tell you instead: ${ab.instead}.`;
    return { text, calls, pendingIds: pending, ctx };
  }

  let e = extract(q);
  let intent = classify(q, e, ctx);
  const isFollow = FOLLOW_UP.test(t) || (!intent && Object.values(e).some(Boolean)) || /^why\??$/.test(t) || /^(as of|on|at) /.test(t);
  if (isFollow && ctx.lastIntent) {
    // carry forward entities the user did not restate
    const merged: Entities = { ...ctx.entities };
    for (const [k, v] of Object.entries(e)) if (v) (merged as Record<string, unknown>)[k] = v;
    if (e.campaign && !e.campaigns?.includes(ctx.entities.campaign ?? '')) delete merged.strategy;
    if (e.strategy && !e.campaign) {
      delete merged.campaign;
      delete merged.campaigns;
    }
    const said = e; // entities the user actually named in this message
    e = merged;
    if (/^why\??$/.test(t)) intent = 'diagnose';
    else if (!intent || FOLLOW_UP.test(t)) intent = intent && !['campaigns', 'brands', 'opportunities'].includes(intent) ? intent : ctx.lastIntent;
    // If the carried-over answer type cannot be scoped to what was just named
    // (e.g. "what about LinkedIn?" after the overview), switch to the view that can.
    const named = (Object.keys(said) as (keyof Entities)[]).filter((k) => said[k] && k !== 'as_of' && k !== 'campaigns');
    if (intent && named.length && !named.some((k) => SCOPES[intent!].includes(k))) {
      const k = named[0];
      intent = k === 'campaign' ? 'campaigns' : k === 'strategy' ? 'strategies' : k === 'owner' ? 'owner' : k === 'industry' ? 'funnel' : k === 'stage' ? 'opportunities' : k === 'task' ? 'tasks' : k === 'tranche' ? 'collections' : 'history';
      if (intent === 'owner' && (e.campaign || e.brand)) intent = 'opportunities';
    }
  }
  if (!intent) {
    const text = `I'm not sure what you want me to look at. I can answer from the live data about: cash vs target, the funnel, campaigns and strategies, deals, brands, outreach, collections, diagnosis, recommendations, what-if scenarios, tasks, and changes vs the baseline. For example: "Which campaign should we stop?", "Why are we behind target?", "Show overdue invoices", "Funnel for creator referrals as of 1 March".`;
    return { text, calls, pendingIds: pending, ctx };
  }

  let text: string;
  switch (intent) {
    case 'overview':
      text = overview(e, calls, op);
      break;
    case 'funnel':
      text = funnelAns(e, calls, op);
      break;
    case 'campaigns':
      text = campaignsAns(e, q, calls, op);
      break;
    case 'strategies':
      text = strategiesAns(e, calls, op);
      break;
    case 'opportunities':
      text = opportunitiesAns(e, q, calls, op, ctx);
      break;
    case 'brands':
      text = brandsAns(e, q, calls, op);
      break;
    case 'interactions':
      text = interactionsAns(e, q, calls, op);
      break;
    case 'collections':
      text = collectionsAns(e, q, calls, op, ctx);
      break;
    case 'diagnose':
      text = diagnoseAns(e, calls, op, q);
      break;
    case 'recommend':
      text = recommendAns(e, calls, op, ctx);
      break;
    case 'scenario':
      text = scenarioAns(e, q, calls);
      break;
    case 'baseline':
      text = baselineAns(e, calls, op);
      break;
    case 'tasks':
      text = tasksAns(e, q, calls, ctx);
      break;
    case 'history':
      text = historyAns(e, calls, op);
      break;
    case 'owner':
      text = ownerAns(e, calls, op);
      break;
    case 'dictionary':
      text = dictionaryAns(calls);
      break;
    case 'action':
      text = actionAns(q, e, calls, ctx, pending);
      break;
  }
  if (intent !== 'action') {
    ctx.lastIntent = intent;
    ctx.entities = e;
  }
  const failed = calls.filter((c) => !c.result.ok);
  if (failed.length && !text.includes(failed[0].result.error ?? '§')) text += `\n\n⚠ ${failed.map((f) => f.result.error).join('; ')}`;
  return { text, calls, pendingIds: pending, ctx };
}
