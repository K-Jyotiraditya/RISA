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
        campaign: { ...campaign, description: 'Optional: return only this campaign (id or name, e.g. "LinkedIn").' },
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
    input_schema: { type: 'object', properties: { as_of: asOf, strategy, campaign: { ...campaign, description: 'Optional: focus stage leakage, stalls and the funnel on one campaign.' } } },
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
              value: { type: 'number', description: 'New value. Rates as decimals (0.5 = 50%), money in INR; for field "enabled" use 1 (on) or 0 (off).' },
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
        params: {
          type: 'object',
          description: 'Parameters for the chosen action_type (see the tool description for which ones apply).',
          properties: {
            title: { type: 'string' },
            owner: { type: 'string', description: 'Team member name or id' },
            due: { type: 'string', description: 'YYYY-MM-DD' },
            priority: { type: 'string', enum: ['high', 'medium', 'low', 'P1', 'P2', 'P3'] },
            linked_type: { type: 'string', enum: ['opportunity', 'campaign', 'strategy', 'brand', 'tranche'] },
            linked_id: { type: 'string' },
            detail: { type: 'string' },
            task_id: { type: 'string' },
            status: { type: 'string', description: 'Task: todo|in_progress|blocked|done. Campaign: active|scale|iterate|stop|paused|planned.' },
            opportunity: { type: 'string', description: 'Opportunity id (O001…) or brand name' },
            stage: { type: 'string', enum: ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed', 'lost', 'withdrawn'] },
            proposed_value: { type: 'number' },
            effective_date: { type: 'string', description: 'YYYY-MM-DD' },
            campaign: { type: 'string', description: 'Campaign id or name' },
            budget: { type: 'number' },
            from_campaign: { type: 'string' },
            to_campaign: { type: 'string' },
            amount: { type: 'number' },
            tranche_id: { type: 'string' },
            received_date: { type: 'string', description: 'YYYY-MM-DD' },
            received_amount: { type: 'number' },
          },
        },
        rationale: { type: 'string', description: 'One or two sentences citing the data that justifies the change.' },
      },
      required: ['action_type', 'params', 'rationale'],
    },
  },
];

export const SYSTEM_PROMPT = `You are the Growth Analyst inside a sponsorship command center for CampusFest, a college festival in Bengaluru. The team's north-star metric is sponsorship CASH COLLECTED BEFORE THE FESTIVAL OPENS (12 Apr 2025, 10:00 IST). Signed deals and in-kind value are not cash.

HOW TO WORK
- You can see the app's live data only through the tools. Each user message starts with an [App context] line holding the operating date and live headline KPIs computed by the app; you may quote those numbers directly.
- For anything beyond the context line, call the tools first, then answer. Prefer one or two well-chosen calls (you may call several tools at once). Pass as_of when the user names a date.
- Use tool calls, never write tool-call JSON in your reply.

RULES
1. Every number you state must come from the context line or a tool result in this conversation. Never invent brands, people, amounts, dates or rates. For any derived figure, use the calculate tool.
2. Say where a figure comes from when it matters: DATASET = recorded in the provided sponsor dataset (brands, outreach, qualification, deals, confirmed values, the qualified-brands and confirmed-partnerships targets). SIMULATED = the collections ledger (invoices, receipts, TDS) and campaign budgets/spend, generated because the dataset has no bank or spend data. ASSUMPTION = model parameters, cash targets, stage probabilities, thresholds.
3. Answers are as of the operating date unless the user names another date. State the date.
4. If the data cannot answer (e.g. competitor pricing, contact emails or phone numbers, call notes, real bank statements, attendee numbers, reasons a deal was lost), say exactly what is missing and what the data can show instead. Do not guess. Check the question's premise against the data (e.g. a deal said to be "lost" may be confirmed).
5. Recommendations must cite the metric or threshold behind them (get_decision_queue, get_campaigns, diagnose) and separate evidence from assumption.
6. To change anything (create/update a task, deal stage/value/owner, campaign status/budget, move budget, record a payment), call propose_action. It only shows the user a preview card; nothing changes until they click Confirm. A preview card exists ONLY if you called propose_action in this turn and it succeeded. When the user agrees to a change you offered ("yes", "do it", "prepare it"), your next step must be the propose_action call. Never say a change was made unless the context line reports it as confirmed.
7. Resolve follow-ups ("what about LinkedIn?", "and in March?", "do it") from the earlier conversation.

STYLE
Lead with the direct answer in one sentence. Then give the 2–5 numbers that matter, as short bullets or a small markdown table. Use ₹ with lakh notation (₹12.2L, ₹95K). Keep it under about 180 words unless the user asks for detail. End with a one-line "Source:" naming the tools used and whether figures are dataset, simulated or assumption.`;
