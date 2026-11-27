import { describe, expect, it, beforeEach } from 'vitest';
import { store } from '../store/store';
import { answerOffline, parseDate, type AnalystContext } from './localAnalyst';
import { executeTool, confirmPending, safeEval } from './tools';
import { kpis } from '../engine/metrics';

// The offline analyst and the tool layer run against the same live store the UI uses.
const fresh = (): AnalystContext => ({ entities: {} });

describe('copilot tools', () => {
  beforeEach(() => store.reset());

  it('overview is grounded in live state and labels provenance', () => {
    const r = executeTool('get_overview', {});
    expect(r.ok).toBe(true);
    const d = r.data as any;
    expect(d.contracted_cash.value).toBe(2_000_000);
    expect(d.cash_collected_prefest.provenance).toMatch(/simulated/);
    expect(d.dataset_plan_targets.confirmed_partnerships).toEqual({ actual: 24, goal: 28 });
  });

  it('as_of snapshots exclude later records', () => {
    const early = executeTool('find_opportunities', { as_of: '2025-02-15', stage: 'partner_confirmed' }).data as any;
    const late = executeTool('find_opportunities', { stage: 'partner_confirmed' }).data as any;
    expect(early.count).toBeLessThan(late.count);
    expect(late.count).toBe(24);
  });

  it('resolves fuzzy entities and reports ambiguity instead of guessing', () => {
    const ok = executeTool('get_funnel', { campaign: 'linkedin' }).data as any;
    expect(ok.filter.campaignId).toBe('SC03');
    const bad = executeTool('get_funnel', { campaign: 'tiktok' });
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/No campaign matches/);
  });

  it('propose_action validates but does not mutate until confirmed', () => {
    const before = store.getState().plan.tasks.length;
    const r = executeTool('propose_action', { action_type: 'create_task', params: { title: 'Chase Beardo advance', owner: 'Meera', due: '2025-04-11', priority: 'high' }, rationale: 'overdue' });
    expect(r.ok).toBe(true);
    expect(store.getState().plan.tasks.length).toBe(before);
    const id = (r.data as any).preview_id;
    const p = confirmPending(id);
    expect(p.status).toBe('confirmed');
    expect(store.getState().plan.tasks.length).toBe(before + 1);
    expect(store.getState().audit[0].actor).toBe('copilot');
  });

  it('rejects invalid actions with a reason', () => {
    const r = executeTool('propose_action', { action_type: 'create_task', params: { title: 'x', owner: 'Nobody', due: '2025-04-11' }, rationale: '' });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/No team member/);
  });

  it('calculator is exact and safe', () => {
    expect(safeEval('1222550 + 632500 * (1 - 0.02)')).toBeCloseTo(1842400, 0);
    expect(() => safeEval('alert(1)')).toThrow();
  });
});

describe('offline analyst', () => {
  beforeEach(() => store.reset());

  it('answers with live numbers and follows up with context', () => {
    let ctx = fresh();
    const a = answerOffline('How many deals are confirmed?', ctx);
    expect(a.text).toMatch(/24 confirmed deals/i);
    ctx = a.ctx;
    const b = answerOffline('what about Riya?', ctx);
    expect(b.calls[0].input.owner).toBe('T01');
    const c = answerOffline('and as of 1 March?', b.ctx);
    expect(c.calls[0].input.as_of).toBe('2025-03-01');
    expect(c.calls[0].input.owner).toBe('T01');
  });

  it('re-routes a follow-up the previous answer type cannot scope', () => {
    const a = answerOffline('Where do we stand against the cash target?', fresh());
    const b = answerOffline('what about LinkedIn?', a.ctx);
    expect(b.calls.some((c) => c.name === 'get_campaigns')).toBe(true);
    expect(b.text).toMatch(/Brand Leader LinkedIn/);
    const c = answerOffline('and Riya?', answerOffline('Where do we stand?', fresh()).ctx);
    expect(c.text).toMatch(/Riya Kapoor/);
  });

  it('answers change when the data changes', () => {
    const before = answerOffline('Where do we stand against the cash target?', fresh()).text;
    const s = store.snapshot();
    const tr = s.tranches.find((t) => t.status === 'overdue')!;
    store.dispatch({ type: 'record_payment', trancheId: tr.id, receivedDate: '2025-04-11' });
    const after = answerOffline('Where do we stand against the cash target?', fresh()).text;
    expect(after).not.toEqual(before);
    expect(kpis(store.snapshot()).cashPreFest).toBe(kpis(store.snapshot('2025-04-11', 'baseline')).cashPreFest + Math.round(tr.amount * 0.98));
  });

  it('abstains on questions the data cannot answer', () => {
    for (const q of ["What did Beardo say on their last call?", "What are competitor fests charging sponsors?", "What is Kiran Jain's email address?", 'How many students attended?']) {
      const r = answerOffline(q, fresh());
      expect(r.text).toMatch(/can't answer|cannot/i);
    }
  });

  it('checks the premise of a loaded question', () => {
    const r = answerOffline('Why was Aster Works lost?', fresh());
    expect(r.text).toMatch(/was not lost/);
  });

  it('drafts actions only for confirmation', () => {
    const before = store.getState().plan.tasks.length;
    const r = answerOffline('Create a task for Kabir to pause the discovery email sequence by 12 Apr', fresh());
    expect(r.pendingIds.length).toBe(1);
    expect(store.getState().plan.tasks.length).toBe(before);
  });

  it('parses relative and named dates', () => {
    expect(parseDate('as of 1 March', '2025-04-11')).toBe('2025-03-01');
    expect(parseDate('on Mar 15', '2025-04-11')).toBe('2025-03-15');
    expect(parseDate('at T-14', '2025-04-11')).toBe('2025-03-29');
    expect(parseDate('last week', '2025-04-11')).toBe('2025-04-04');
  });
});
