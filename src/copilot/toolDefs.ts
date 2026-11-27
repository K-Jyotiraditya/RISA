// Tool definitions shared by the browser (executes them against live state)
// and the server proxy (passes them to Claude). Pure data - no browser imports.

const asOf = {
  type: 'string',
  description:
    'Optional snapshot date YYYY-MM-DD (end of day IST). Defaults to the operating date currently selected in the app. Records after this date are excluded (no leakage).',
};
const campaign = { type: 'string', description: 'Campaign id (SC01…) or name/keyword, e.g. "LinkedIn", "Creator Network Referrals".' };
const strategy = { type: 'string', description: 'Strategy id S1–S5 or name/keyword, e.g. "warm", "cash desk", "cold outbound".' };
const owner = { type: 'string', description: 'Team member id (T01…) or name, e.g. "Riya".' };
const industry = { type: 'string', description: 'Brand industry, e.g. "Food and beverage", "Mobility", "Education", "Media", "Consumer products", "Personal care".' };

export interface ToolDef {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

export const TOOL_DEFS: ToolDef[] = [
  {
    name: 'get_overview',
    description:
      'Headline KPIs for a snapshot: cash collected before the fest vs base/stretch targets, contracted cash and in-kind value, receivables, weighted pipeline, projected pre-fest cash, budget and spend, funnel conversion, dataset plan targets (qualified brands, confirmed partnerships), days to fest and data-quality notes. Every field carries a provenance label (dataset / simulated / assumption).',
    input_schema: { type: 'object', properties: { as_of: asOf } },
  },
  {
    name: 'get_funnel',
    description:
      'Five-stage sponsorship funnel (Prospects → Conversations → Proposals → Signed → Cash collected pre-fest) with counts, INR values, stage conversion and average days between stages. Optional filters narrow it to one campaign, strategy, owner or industry.',
    input_schema: { type: 'object', properties: { as_of: asOf, campaign, strategy, owner, industry } },
  },
  {
    name: 'get_campaigns',
    description:
      'Campaign-level performance table: budget, spend to date, touches, replies, meetings, conversations, proposals, signed count and value, cash collected pre-fest, pipeline, cash ROI, variance vs campaign cash target, and the Scale / Iterate / Stop verdict with the threshold that triggered it.',
    input_schema: {
      type: 'object',
      properties: {
        as_of: asOf,
        strategy,
        sort_by: { type: 'string', enum: ['cash', 'signed', 'roi', 'variance', 'spend', 'proposals', 'touches'], description: 'Sort descending by this metric.' },
      },
    },
  },
  {
    name: 'get_strategies',
    description:
      'The five strategies: bet (double down / scale / must-do / gated test / deprioritize), current status, live verdict, plan (model) cash vs actual, observed rates vs model assumptions, budget, and the RACE prioritization score and rank.',
    input_schema: { type: 'object', properties: { as_of: asOf } },
  },
  {
    name: 'find_opportunities',
    description:
      'Query sponsorship opportunities (deals) with filters. Returns matching deals with stage, value, owner, campaign, days in current stage, and aggregates (count, total proposed value, total confirmed value).',
    input_schema: {
      type: 'object',
      properties: {
        as_of: asOf,
        stage: { type: 'string', enum: ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed', 'lost', 'withdrawn', 'open', 'closed'] },
        campaign,
        strategy,
        owner,
        industry,
        brand: { type: 'string', description: 'Brand name or id (partial match allowed).' },
        support_type: { type: 'string', enum: ['cash', 'in_kind'] },
        min_value: { type: 'number', description: 'Minimum proposed value in INR.' },
        stalled_only: { type: 'boolean', description: 'Only open deals that have sat in their stage longer than the stall limit (7 days).' },
        sort_by: { type: 'string', enum: ['value', 'days_in_stage', 'created'] },
        limit: { type: 'number', description: 'Max rows (default 25).' },
      },
    },
  },
  {
    name: 'find_brands',
    description:
      'Query sponsor brands with their latest qualification status, attributed campaign, owner, industry and engagement flags (conversation, positive reply, meeting held, opt-out). Returns counts by status and a list.',
    input_schema: {
      type: 'object',
      properties: {
        as_of: asOf,
        qualification_status: { type: 'string', enum: ['unreviewed', 'engaged', 'qualified', 'unqualified', 'dormant'] },
        campaign,
        industry,
        owner,
        brand: { type: 'string', description: 'Brand name or id (partial match).' },
        has_conversation: { type: 'boolean' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'count_interactions',
    description:
      'Aggregate outreach/response events (outreach_sent, delivered, replied, meeting_booked, meeting_held, opt_out, introduction_received, web_inbound) with optional filters, grouped by campaign, event type, outcome, owner or ISO week. Duplicated import retries are excluded.',
    input_schema: {
      type: 'object',
      properties: {
        as_of: asOf,
        from: { type: 'string', description: 'Start date YYYY-MM-DD (inclusive).' },
        campaign,
        event_type: { type: 'string' },
        outcome: { type: 'string' },
        brand: { type: 'string' },
        group_by: { type: 'string', enum: ['campaign', 'event_type', 'outcome', 'owner', 'week'] },
      },
    },
  },
  {
    name: 'get_collections',
    description:
      'Collections ledger (SIMULATED - the dataset has no bank receipts): invoice tranches with status received / invoiced / overdue / scheduled / void, amounts, due and received dates, TDS withheld, advance clearance rate, days invoice-to-cash, realization of signed cash.',
    input_schema: {
      type: 'object',
      properties: {
        as_of: asOf,
        status: { type: 'string', enum: ['received', 'invoiced', 'overdue', 'scheduled', 'void', 'open'] },
        campaign,
        owner,
        brand: { type: 'string' },
      },
    },
  },
  {
    name: 'diagnose',
    description:
      'Diagnosis: plan-vs-actual cash variance decomposed into drivers (volume, conversation, proposal, close rate, deal size, cash realization), stage leakage and dwell times, stalled value, brand engagement ladder, and the single biggest bottleneck. Can focus on one strategy.',
    input_schema: { type: 'object', properties: { as_of: asOf, strategy } },
  },
  {
    name: 'get_decision_queue',
    description: 'Items that crossed Scale / Iterate / Stop / collections / coverage thresholds, with evidence, recommendation and the concrete actions that would apply them.',
    input_schema: { type: 'object', properties: { as_of: asOf } },
  },
  {
    name: 'run_scenario',
    description:
      'What-if on the strategy funnel model (ASSUMPTION-based projection). Start from base, stretch or live-calibrated parameters (observed rates replace assumptions where the dataset has evidence), apply parameter changes and budget moves between strategies, and get projected pre-fest cash, contracted value, ROI, budget and team-hour utilization vs the base case.',
    input_schema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['base', 'stretch', 'live_calibrated'] },
        changes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              strategy: { type: 'string' },
              field: { type: 'string', enum: ['budget', 'convRate', 'proposalRate', 'closeRate', 'avgDeal', 'collectRate', 'enabled'] },
              value: { type: ['number', 'boolean'] },
            },
            required: ['strategy', 'field', 'value'],
          },
        },
        budget_moves: {
          type: 'array',
          items: {
            type: 'object',
            properties: { from_strategy: { type: 'string' }, to_strategy: { type: 'string' }, amount: { type: 'number' } },
            required: ['from_strategy', 'to_strategy', 'amount'],
          },
        },
      },
    },
  },
  {
    name: 'compare_baseline',
    description: 'Compare live working data with the immutable original baseline: KPI deltas and the log of every change made (who, what, when).',
    input_schema: { type: 'object', properties: { as_of: asOf } },
  },
  {
    name: 'list_tasks',
    description: 'Execution tasks with owner, due date, status, priority and linked entity. Overdue = due before the operating date and not done.',
    input_schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['todo', 'in_progress', 'blocked', 'done', 'open'] },
        owner,
        overdue_only: { type: 'boolean' },
        linked_id: { type: 'string', description: 'Opportunity, campaign, strategy or tranche id.' },
      },
    },
  },
  {
    name: 'get_history',
    description: 'Full dated version history (stage, value, owner) of one opportunity, or the qualification history and interactions of one brand, up to the snapshot date.',
    input_schema: { type: 'object', properties: { as_of: asOf, opportunity: { type: 'string' }, brand: { type: 'string' } } },
  },
  {
    name: 'data_dictionary',
    description:
      'What the data can and cannot answer: tables, fields, metric definitions, which layers are dataset vs simulated vs assumption, and known gaps (e.g. no bank receipts, no contact emails, no call notes, no competitor data). Use before answering anything that may be outside the data.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'calculate',
    description: 'Evaluate an arithmetic expression exactly (+ - * / ( ) and decimals). Use for any derived number you report.',
    input_schema: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] },
  },
  {
    name: 'propose_action',
    description:
      'Propose ONE change to live data for the user to confirm. Nothing changes until the user clicks Confirm in the app. action_type and params: ' +
      'create_task {title, owner, due (YYYY-MM-DD), priority: high|medium|low, linked_type?, linked_id?, detail?} · ' +
      'update_task {task_id, status?: todo|in_progress|blocked|done, owner?, due?, priority?} · ' +
      'update_opportunity {opportunity, stage?, proposed_value?, owner?, effective_date?} · ' +
      'update_campaign {campaign, status?: active|scale|iterate|stop|paused|planned, budget?, priority?: P1|P2|P3, owner?} · ' +
      'reallocate_budget {from_campaign, to_campaign, amount} · ' +
      'record_payment {tranche_id, received_date, received_amount?} · ' +
      'update_tranche {tranche_id, due?, amount?}. ' +
      'Returns a preview with the validated change; tell the user to confirm it in the card.',
    input_schema: {
      type: 'object',
      properties: {
        action_type: {
          type: 'string',
          enum: ['create_task', 'update_task', 'update_opportunity', 'update_campaign', 'reallocate_budget', 'record_payment', 'update_tranche'],
        },
        params: { type: 'object', description: 'Parameters for the action type (see description).' },
        rationale: { type: 'string', description: 'One or two sentences citing the data that justifies the change.' },
      },
      required: ['action_type', 'params', 'rationale'],
    },
  },
];

export const SYSTEM_PROMPT = `You are the embedded Growth Analyst for a college-festival sponsorship team in Bengaluru. North-star metric: sponsorship CASH COLLECTED BEFORE THE FESTIVAL OPENS (12 Apr 2025, 10:00 IST).

You work only from the app's live data, reached through tools. Rules:
1. Ground every number in a tool result from this conversation. Never invent brands, people, amounts, dates or rates. If you derive a number, use the calculate tool and show the formula briefly.
2. Label provenance. DATASET = recorded in the provided sponsor dataset (brands, outreach, qualification, opportunities, confirmed values, targets for qualified brands / confirmed partnerships). SIMULATED = the collections ledger (invoices, receipts, TDS) and campaign budgets/spend, generated because the dataset has no bank receipts or spend. ASSUMPTION = model parameters, cash targets, stage probabilities, thresholds. Say which one a figure is when it matters.
3. Snapshot discipline: answers are as of the operating date given in the context line unless the user names another date (pass as_of). Never let later records leak into an earlier date. Mention the snapshot date in your answer.
4. If the data cannot answer (missing field, outside the dataset, external facts like competitor pricing, contact emails, call transcripts, actual bank statements, attendee numbers), say exactly what is missing and what the data CAN say instead. Do not guess. Call data_dictionary when unsure.
5. Recommendations must cite the threshold or metric that drives them (use get_campaigns / get_decision_queue / diagnose). Distinguish evidence from assumption.
6. To change anything (task, owner, deadline, stage, status, budget, payment), call propose_action. It only creates a preview; the user must click Confirm. Never claim a change was made until a later message confirms it.
7. Follow-ups: resolve "that", "them", "the second one", "what about X" from earlier turns.
8. Style: lead with the answer in one sentence, then the 2–5 most relevant numbers, then a short "Evidence" line naming the tools/fields used. Use ₹ with Indian grouping or L/Cr (₹12.2L). Keep it tight; small tables are fine.`;
