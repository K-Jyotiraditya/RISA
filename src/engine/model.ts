import type { Assumptions, FunnelParams, Strategy, StrategyId } from './types';

// ---------------------------------------------------------------------------
// Deterministic strategy funnel model (Slide 1 + Slide 2 + the simulator).
//
//   prospects   = min(maxProspects, budget / costPerProspect)
//   signed      = prospects x convRate x proposalRate x closeRate
//   contracted  = signed x avgDeal
//   cashPreFest = contracted x min(0.98, collectRate + deskUplift)
//
// S3 (Cash Acceleration Desk) adds no deals; its collectRate field is the
// percentage-point uplift it applies to every other strategy, scaled by how much
// of its planned budget is funded (capped at 100%). Its contribution is reported
// as incremental cash.
//
// Prioritization: Risk-Adjusted Cash Efficiency (RACE)
//   RACE = (additive pre-fest cash contribution x confidence) / (budget + hours x hourCost)
// (contribution = cash without the desk uplift, so the desk's effect is not double counted)
// i.e. risk-adjusted rupees collected per rupee of money + team time.
// ---------------------------------------------------------------------------

export type Scenario = Record<StrategyId, FunnelParams & { enabled: boolean }>;

export interface StrategyResult {
  id: StrategyId;
  name: string;
  enabled: boolean;
  prospects: number;
  conversations: number;
  proposals: number;
  signed: number;
  contracted: number;
  collectRate: number;
  cash: number; // pre-fest cash from this strategy's deals incl. the desk uplift (S3: its incremental uplift)
  contribution: number; // additive contribution: standalone cash without the desk (S3: the uplift); rows sum to the total
  budget: number;
  hours: number;
  cost: number; // budget + hours x hourCost
  roi: number | null; // cash / budget
  race: number | null; // risk-adjusted cash per rupee of resources
  rank: number;
}

export interface ModelResult {
  rows: StrategyResult[];
  totals: {
    prospects: number;
    conversations: number;
    proposals: number;
    signed: number;
    contracted: number;
    cash: number;
    budget: number;
    hours: number;
    budgetUtilization: number;
    hoursUtilization: number;
    roi: number | null;
    deskUplift: number;
    blendedCollectRate: number | null;
  };
}

export function scenarioFrom(strategies: Strategy[], mode: 'base' | 'stretch'): Scenario {
  const s = {} as Scenario;
  for (const st of strategies) s[st.id] = { ...(mode === 'base' ? st.base : st.stretch), enabled: true };
  return s;
}

export function prospectsFor(st: Strategy, budget: number): number {
  if (st.costPerProspect <= 0) return 0;
  return Math.min(st.maxProspects, budget / st.costPerProspect);
}

export function runModel(strategies: Strategy[], scenario: Scenario, a: Assumptions): ModelResult {
  const desk = strategies.find((s) => s.id === 'S3');
  const deskParams = scenario.S3;
  const deskUplift =
    desk && deskParams?.enabled && desk.base.budget > 0
      ? deskParams.collectRate * Math.min(1, deskParams.budget / desk.base.budget)
      : 0;

  const rows: StrategyResult[] = [];
  let cashWithoutDesk = 0;
  let cashWithDesk = 0;
  for (const st of strategies) {
    const p = scenario[st.id];
    if (st.id === 'S3') continue;
    const enabled = p.enabled;
    const prospects = enabled ? prospectsFor(st, p.budget) : 0;
    const conversations = prospects * p.convRate;
    const proposals = conversations * p.proposalRate;
    const signed = proposals * p.closeRate;
    const contracted = signed * p.avgDeal;
    const collectRate = Math.min(0.98, p.collectRate + deskUplift);
    const cash = contracted * collectRate;
    const standalone = contracted * Math.min(0.98, p.collectRate);
    cashWithoutDesk += standalone;
    cashWithDesk += cash;
    const budget = enabled ? p.budget : 0;
    const hours = enabled ? st.hoursFixed + st.hoursPerProspect * prospects : 0;
    const cost = budget + hours * a.hourCostInr;
    rows.push({
      id: st.id,
      name: st.name,
      enabled,
      prospects,
      conversations,
      proposals,
      signed,
      contracted,
      collectRate,
      cash,
      contribution: standalone,
      budget,
      hours,
      cost,
      roi: budget > 0 ? cash / budget : null,
      race: cost > 0 ? (standalone * st.confidence) / cost : null,
      rank: 0,
    });
  }
  if (desk) {
    const p = scenario.S3;
    const budget = p.enabled ? p.budget : 0;
    const hours = p.enabled ? desk.hoursFixed : 0;
    const cost = budget + hours * a.hourCostInr;
    const cash = cashWithDesk - cashWithoutDesk;
    rows.push({
      id: 'S3',
      name: desk.name,
      enabled: p.enabled,
      prospects: 0,
      conversations: 0,
      proposals: 0,
      signed: 0,
      contracted: 0,
      collectRate: deskUplift,
      cash,
      contribution: cash,
      budget,
      hours,
      cost,
      roi: budget > 0 ? cash / budget : null,
      race: cost > 0 ? (cash * desk.confidence) / cost : null,
      rank: 0,
    });
  }
  // rank by RACE
  [...rows]
    .sort((x, y) => (y.race ?? -1) - (x.race ?? -1))
    .forEach((r, i) => {
      r.rank = i + 1;
    });
  rows.sort((x, y) => strategies.findIndex((s) => s.id === x.id) - strategies.findIndex((s) => s.id === y.id));

  const sumBy = (k: keyof StrategyResult) => rows.reduce((acc, r) => acc + ((r[k] as number) || 0), 0);
  const contracted = sumBy('contracted');
  const budget = sumBy('budget');
  return {
    rows,
    totals: {
      prospects: sumBy('prospects'),
      conversations: sumBy('conversations'),
      proposals: sumBy('proposals'),
      signed: sumBy('signed'),
      contracted,
      cash: cashWithDesk,
      budget,
      hours: sumBy('hours'),
      budgetUtilization: budget / a.totalBudget,
      hoursUtilization: sumBy('hours') / a.teamHoursAvailable,
      roi: budget > 0 ? cashWithDesk / budget : null,
      deskUplift,
      blendedCollectRate: contracted > 0 ? cashWithDesk / contracted : null,
    },
  };
}

/** Round a target to a clean planning number (nearest ₹50K). */
export function roundTarget(n: number): number {
  return Math.round(n / 50_000) * 50_000;
}
