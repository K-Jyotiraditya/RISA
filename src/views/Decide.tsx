import { useMemo, useState } from 'react';
import { store, useAppState, useSnapshot } from '../store/store';
import { decisionQueue, type ActionSpec, type DecisionItem } from '../engine/metrics';
import { runModel, scenarioFrom, type Scenario } from '../engine/model';
import type { StrategyId, Thresholds } from '../engine/types';
import { inrC, pct } from '../engine/format';
import { BarList } from '../ui/charts';
import { act, Prov, Section, VerdictPill } from '../ui/primitives';
import { calibratedScenario } from '../copilot/tools';

const BET_LABEL: Record<string, string> = {
  double_down: 'Double down',
  scale: 'Scale',
  must_do: 'Must-do',
  gated_test: 'Gated test',
  deprioritize: 'Deprioritize',
};

function describe(a: ActionSpec, name: (id: string) => string): string {
  switch (a.type) {
    case 'update_campaign':
      return `${name(a.campaignId)} → ${Object.entries(a.changes).map(([k, v]) => `${k} ${typeof v === 'number' ? inrC(v) : v}`).join(', ')}`;
    case 'reallocate_budget':
      return `Move ${inrC(a.amount)} ${name(a.fromCampaignId)} → ${name(a.toCampaignId)}`;
    case 'create_task':
      return `Task: ${a.title}`;
    default:
      return a.type;
  }
}

function Queue() {
  const st = useAppState();
  const snap = useSnapshot();
  const items = useMemo(() => decisionQueue(snap), [snap]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const name = (id: string) => snap.campaignById.get(id)?.name ?? id;
  const visible = items.filter((i) => !dismissed.includes(i.id));
  const apply = (it: DecisionItem, only?: 'tasks') => {
    const acts = only === 'tasks' ? it.actions.filter((a) => a.type === 'create_task') : it.actions;
    act(() => store.dispatchMany(acts, 'decision_queue'));
  };
  if (!visible.length)
    return <div className="panel pad muted small">No campaign, invoice or forecast has crossed a threshold on this date.</div>;
  return (
    <div className="panel">
      {visible.map((it) => (
        <div className="dq-item" key={it.id}>
          <div className={`dq-sev ${it.severity}`} />
          <div>
            <div className="row-wrap">
              <span className="dq-title">{it.title}</span>
              {it.verdict && <VerdictPill v={it.verdict} />}
            </div>
            <ul className="dq-evidence">
              {it.evidence.slice(0, 4).map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
            <div className="dq-rec">{it.recommendation}</div>
            <div className="tiny muted" style={{ marginTop: 4 }}>
              Changes on apply: {it.actions.map((a) => describe(a, name)).join('; ')}
            </div>
          </div>
          <div className="dq-actions">
            <button className="btn sm primary" onClick={() => apply(it)}>
              Apply {it.actions.length > 1 ? `${it.actions.length} changes` : ''}
            </button>
            {it.kind === 'threshold' && (
              <button
                className="btn sm"
                onClick={() =>
                  act(() =>
                    store.dispatch(
                      {
                        type: 'create_task',
                        title: `Review: ${it.title}`,
                        ownerId: snap.campaignById.get(it.entity?.id ?? '')?.ownerId ?? 'T01',
                        dueAt: st.settings.asOf,
                        priority: it.severity === 'high' ? 'high' : 'medium',
                        linked: it.entity ? { type: 'campaign', id: it.entity.id } : null,
                        detail: it.evidence.join('; '),
                      },
                      'decision_queue',
                    ),
                  )
                }
              >
                Create review task
              </button>
            )}
            <button className="btn sm ghost" onClick={() => setDismissed([...dismissed, it.id])}>
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

type Field = 'budget' | 'convRate' | 'proposalRate' | 'closeRate' | 'avgDeal' | 'collectRate';

function Simulator() {
  const st = useAppState();
  const snap = useSnapshot();
  const strategies = st.plan.strategies;
  const [mode, setMode] = useState<'base' | 'stretch' | 'live'>('base');
  const init = (m: typeof mode): Scenario => (m === 'live' ? calibratedScenario(snap).scenario : scenarioFrom(strategies, m));
  const [sc, setSc] = useState<Scenario>(() => init('base'));
  const [move, setMove] = useState<{ from: StrategyId; to: StrategyId; amount: number }>({ from: 'S5', to: 'S1', amount: 25_000 });
  const res = useMemo(() => runModel(strategies, sc, st.plan.assumptions), [strategies, sc, st.plan.assumptions]);
  const base = useMemo(() => runModel(strategies, scenarioFrom(strategies, 'base'), st.plan.assumptions), [strategies, st.plan.assumptions]);
  const setP = (id: StrategyId, k: Field | 'enabled', v: number | boolean) => setSc({ ...sc, [id]: { ...sc[id], [k]: v } });
  const T = res.totals;
  const tg = st.plan.targets;
  const changed = strategies.filter((s) => (['budget', 'convRate', 'proposalRate', 'closeRate', 'avgDeal', 'collectRate'] as Field[]).some((k) => sc[s.id][k] !== s.base[k]));
  const pctInput = (id: StrategyId, k: Field) => (
    <input
      className="input cell num"
      style={{ width: 62 }}
      type="number"
      step={1}
      min={0}
      max={100}
      value={Math.round(sc[id][k] * 1000) / 10}
      onChange={(e) => setP(id, k, Math.max(0, Math.min(100, Number(e.target.value))) / 100)}
      aria-label={`${id} ${k}`}
    />
  );
  const moneyInput = (id: StrategyId, k: Field, step = 5000) => (
    <input className="input cell num" style={{ width: 88 }} type="number" step={step} min={0} value={Math.round(sc[id][k])} onChange={(e) => setP(id, k, Math.max(0, Number(e.target.value)))} aria-label={`${id} ${k}`} />
  );

  return (
    <div className="panel pad">
      <div className="row-wrap" style={{ marginBottom: 12 }}>
        <span className="small muted">Start from</span>
        {(['base', 'stretch', 'live'] as const).map((m) => (
          <button
            key={m}
            className={`chip ${mode === m ? 'on' : ''}`}
            onClick={() => {
              setMode(m);
              setSc(init(m));
            }}
            title={m === 'live' ? 'This option replaces model rates with observed dataset rates wherever there are enough records.' : undefined}
          >
            {m === 'live' ? 'Observed rates' : m === 'base' ? 'Base case' : 'Stretch case'}
          </button>
        ))}
        <span className="spacer" />
        <span className="small muted">Move budget from</span>
        <select className="input cell" value={move.from} onChange={(e) => setMove({ ...move, from: e.target.value as StrategyId })} aria-label="From strategy">
          {strategies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.id}
            </option>
          ))}
        </select>
        <span className="small muted">to</span>
        <select className="input cell" value={move.to} onChange={(e) => setMove({ ...move, to: e.target.value as StrategyId })} aria-label="To strategy">
          {strategies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.id}
            </option>
          ))}
        </select>
        <input className="input cell num" type="number" step={5000} style={{ width: 90 }} value={move.amount} onChange={(e) => setMove({ ...move, amount: Number(e.target.value) })} aria-label="Amount" />
        <button
          className="btn sm"
          onClick={() => {
            const amt = Math.min(move.amount, sc[move.from].budget);
            if (move.from === move.to || amt <= 0) return;
            setSc({ ...sc, [move.from]: { ...sc[move.from], budget: sc[move.from].budget - amt }, [move.to]: { ...sc[move.to], budget: sc[move.to].budget + amt } });
          }}
        >
          Move budget
        </button>
      </div>
      <div className="table-wrap" style={{ border: 0 }}>
        <table className="t">
          <thead>
            <tr>
              <th>On</th>
              <th>Strategy</th>
              <th className="n">Budget ₹</th>
              <th className="n">Conv %</th>
              <th className="n">Proposal %</th>
              <th className="n">Close %</th>
              <th className="n">Avg deal ₹</th>
              <th className="n">Collect %</th>
              <th className="n">Prospects</th>
              <th className="n">Signed</th>
              <th className="n" title="This is the cash each strategy adds on its own, and the cash desk row shows the extra cash its faster collection adds.">Contribution</th>
              <th className="n">RACE</th>
            </tr>
          </thead>
          <tbody>
            {strategies.map((s) => {
              const r = res.rows.find((x) => x.id === s.id)!;
              const desk = s.id === 'S3';
              return (
                <tr key={s.id} style={{ opacity: sc[s.id].enabled ? 1 : 0.5 }}>
                  <td>
                    <input type="checkbox" checked={sc[s.id].enabled} onChange={(e) => setP(s.id, 'enabled', e.target.checked)} aria-label={`Enable ${s.name}`} />
                  </td>
                  <td>
                    <div className="row">
                      <span className="swatch" style={{ background: `var(--strat-${s.id})` }} />
                      <span className="cell-name">
                        {s.id} {s.short}
                      </span>
                    </div>
                  </td>
                  <td className="n">{moneyInput(s.id, 'budget')}</td>
                  <td className="n">{desk ? '—' : pctInput(s.id, 'convRate')}</td>
                  <td className="n">{desk ? '—' : pctInput(s.id, 'proposalRate')}</td>
                  <td className="n">{desk ? '—' : pctInput(s.id, 'closeRate')}</td>
                  <td className="n">{desk ? '—' : moneyInput(s.id, 'avgDeal', 10000)}</td>
                  <td className="n" title={desk ? 'The cash desk adds this many percentage points to the collection rate of every other strategy.' : undefined}>
                    {desk ? <span className="row" style={{ justifyContent: 'flex-end' }}>+{pctInput(s.id, 'collectRate')}</span> : pctInput(s.id, 'collectRate')}
                  </td>
                  <td className="n">{desk ? '—' : r.prospects.toFixed(0)}</td>
                  <td className="n">{desk ? '—' : r.signed.toFixed(1)}</td>
                  <td className="n">{desk ? `+${inrC(r.contribution)}` : inrC(r.contribution)}</td>
                  <td className="n">{r.race === null ? '—' : r.race.toFixed(2)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="hr" />
      <div className="row-wrap" style={{ gap: 28, alignItems: 'flex-end' }}>
        <div>
          <div className="small muted">Projected cash before the festival</div>
          <div style={{ fontSize: 26, fontWeight: 620 }}>
            {inrC(T.cash)}{' '}
            <span className={`mono small ${T.cash >= base.totals.cash ? 'good' : 'bad'}`}>
              {T.cash >= base.totals.cash ? '+' : '−'}
              {inrC(Math.abs(T.cash - base.totals.cash))} vs base
            </span>
          </div>
          <div className="small ink2 mono">
            base target {inrC(tg.cashBase)} · stretch {inrC(tg.cashStretch)} · {pct(T.cash / tg.cashBase)} of base
          </div>
        </div>
        <div className="stack small">
          <span className="muted">Contracted cash</span>
          <b className="mono">{inrC(T.contracted)}</b>
        </div>
        <div className="stack small">
          <span className="muted">Cash per rupee of budget</span>
          <b className="mono">{T.roi?.toFixed(1)}×</b>
        </div>
        <div className="stack small" style={{ minWidth: 170 }}>
          <span className="muted">
            Budget {inrC(T.budget)} / {inrC(st.plan.assumptions.totalBudget)}
          </span>
          <div className="minibar">
            <i style={{ width: `${Math.min(100, T.budgetUtilization * 100)}%`, background: T.budgetUtilization > 1 ? 'var(--bad)' : 'var(--accent)' }} />
          </div>
          <span className={`mono ${T.budgetUtilization > 1 ? 'bad' : ''}`}>{pct(T.budgetUtilization)}</span>
        </div>
        <div className="stack small" style={{ minWidth: 170 }}>
          <span className="muted">
            Team hours {Math.round(T.hours)} / {st.plan.assumptions.teamHoursAvailable}
          </span>
          <div className="minibar">
            <i style={{ width: `${Math.min(100, T.hoursUtilization * 100)}%`, background: T.hoursUtilization > 1 ? 'var(--bad)' : 'var(--accent)' }} />
          </div>
          <span className={`mono ${T.hoursUtilization > 1 ? 'bad' : ''}`}>{pct(T.hoursUtilization)}</span>
        </div>
        <span className="spacer" />
        <button className="btn sm" onClick={() => setSc(init(mode))}>
          Reset
        </button>
        <button
          className="btn sm primary"
          disabled={!changed.length}
          title="Save these values as the base case, which re-ranks the strategies and updates the plan comparison."
          onClick={() =>
            act(() =>
              store.dispatchMany(
                changed.map((s) => ({
                  type: 'set_strategy_params' as const,
                  strategyId: s.id,
                  mode: 'base' as const,
                  changes: { budget: sc[s.id].budget, convRate: sc[s.id].convRate, proposalRate: sc[s.id].proposalRate, closeRate: sc[s.id].closeRate, avgDeal: sc[s.id].avgDeal, collectRate: sc[s.id].collectRate },
                })),
                'user',
              ),
            )
          }
        >
          Save as base case{changed.length ? ` (${changed.length})` : ''}
        </button>
      </div>
      {(T.budgetUtilization > 1 || T.hoursUtilization > 1) && (
        <div className="small bad" style={{ marginTop: 8 }}>
          This plan is not executable because {T.budgetUtilization > 1 && T.hoursUtilization > 1 ? 'both the budget and the team hours exceed what is available' : T.budgetUtilization > 1 ? 'the budget exceeds the total available' : 'the team hours exceed the available capacity'}.
        </div>
      )}
      <div className="tiny muted" style={{ marginTop: 8 }}>
        Prospects equal the budget divided by the cost per prospect up to each pool's size, every value here is a planning assumption, and the calibrated option uses observed dataset rates wherever there are enough records.
      </div>
    </div>
  );
}

function TargetsAndThresholds() {
  const st = useAppState();
  const [t, setT] = useState(st.plan.targets);
  const [th, setTh] = useState<Thresholds>(st.plan.thresholds);
  const rows: [keyof Thresholds, string, 'pct' | 'num' | 'x'][] = [
    ['stopMinProposals', 'Stop: min proposals before judging close rate', 'num'],
    ['stopMaxSignedRate', 'Stop: proposal → signed below', 'pct'],
    ['stopMinTouches', 'Stop: min touches before judging conversation rate', 'num'],
    ['stopMaxConvRate', 'Stop: conversation rate below', 'pct'],
    ['stopMinSpendShare', 'Stop: budget spent at least', 'pct'],
    ['stopMaxCashRoi', 'Stop: contracted cash per ₹ spent below', 'x'],
    ['scaleMinSigned', 'Scale: min signed deals', 'num'],
    ['scaleMinSignedRate', 'Scale: proposal → signed at least', 'pct'],
    ['scaleMinCashRoi', 'Scale: contracted cash per ₹ spent at least', 'x'],
    ['iterateMaxStalledShare', 'Iterate: stalled share of open deals above', 'pct'],
    ['advanceClearanceScale', 'Cash desk: advance clearance scale line', 'pct'],
    ['advanceClearanceEscalate', 'Cash desk: escalate below', 'pct'],
    ['coverageStop', 'Coverage alarm (T-21 onward) below', 'pct'],
  ];
  const dirty = JSON.stringify(t) !== JSON.stringify(st.plan.targets) || JSON.stringify(th) !== JSON.stringify(st.plan.thresholds);
  return (
    <div className="panel pad">
      <div className="row-wrap" style={{ gap: 16, marginBottom: 14 }}>
        <label className="field">
          <span>Base cash target (₹)</span>
          <input className="input num" type="number" step={50000} value={t.cashBase} onChange={(e) => setT({ ...t, cashBase: Number(e.target.value) })} />
        </label>
        <label className="field">
          <span>Stretch cash target (₹)</span>
          <input className="input num" type="number" step={50000} value={t.cashStretch} onChange={(e) => setT({ ...t, cashStretch: Number(e.target.value) })} />
        </label>
        <span className="small muted" style={{ maxWidth: 380 }}>
          These cash targets come from the strategy model, while the dataset's targets for qualified brands and confirmed partnerships cannot be edited.
        </span>
      </div>
      <div className="grid-2-even" style={{ gap: '6px 28px' }}>
        {rows.map(([k, label, kind]) => (
          <label key={k} className="row" style={{ justifyContent: 'space-between', borderBottom: '1px solid var(--line)', padding: '4px 0' }}>
            <span className="small ink2">{label}</span>
            <span className="row">
              <input
                className="input cell num"
                style={{ width: 72 }}
                type="number"
                step={kind === 'pct' ? 1 : kind === 'x' ? 0.5 : 1}
                value={kind === 'pct' ? Math.round(th[k] * 100) : th[k]}
                onChange={(e) => setTh({ ...th, [k]: kind === 'pct' ? Number(e.target.value) / 100 : Number(e.target.value) })}
              />
              <span className="small muted" style={{ width: 14 }}>
                {kind === 'pct' ? '%' : kind === 'x' ? '×' : ''}
              </span>
            </span>
          </label>
        ))}
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button
          className="btn sm"
          disabled={!dirty}
          onClick={() => {
            setT(st.plan.targets);
            setTh(st.plan.thresholds);
          }}
        >
          Revert
        </button>
        <button
          className="btn sm primary"
          disabled={!dirty}
          onClick={() =>
            act(() =>
              store.dispatchMany(
                [
                  { type: 'set_targets', changes: { cashBase: t.cashBase, cashStretch: t.cashStretch } },
                  { type: 'set_thresholds', changes: th },
                ],
                'user',
              ),
            )
          }
        >
          Save changes
        </button>
      </div>
    </div>
  );
}

export default function Decide() {
  const st = useAppState();
  const model = useMemo(() => runModel(st.plan.strategies, scenarioFrom(st.plan.strategies, 'base'), st.plan.assumptions), [st.plan]);
  const ranked = [...model.rows].sort((a, b) => a.rank - b.rank);
  return (
    <>
      <Section title="Decision queue" note="These items crossed a threshold in the current data, and the thresholds can be edited further down this page.">
        <Queue />
      </Section>

      <div className="grid-2" style={{ marginTop: 6 }}>
        <Section title="Strategy ranking" note="Strategies are ranked by risk-adjusted cash per rupee of budget and team time.">
          <div className="panel pad">
            <BarList
              rows={ranked.map((r) => {
                const s = st.plan.strategies.find((x) => x.id === r.id)!;
                return { label: `${r.rank}. ${s.name}`, value: r.race ?? 0, color: `var(--strat-${s.id})`, note: `${BET_LABEL[s.bet]}, ${inrC(r.contribution)} ${s.id === 'S3' ? 'added by faster collection' : 'before the festival'}, confidence ${pct(s.confidence)}` };
              })}
              format={(n) => n.toFixed(2)}
            />
          </div>
        </Section>
        <Section title="Strategy decisions">
          <div className="table-wrap">
            <table className="t">
              <tbody>
                {st.plan.strategies.map((s) => (
                  <tr key={s.id}>
                    <td style={{ width: 120 }}>
                      <span className={`pill ${s.bet === 'deprioritize' ? 'bad' : s.bet === 'gated_test' ? 'warn' : s.bet === 'must_do' ? 'accent' : 'good'}`}>{BET_LABEL[s.bet]}</span>
                    </td>
                    <td>
                      <div className="cell-name">{s.name}</div>
                      <div className="cell-sub">{s.playbook.scale}</div>
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <span className="pill bad">Rejected</span>
                  </td>
                  <td>
                    <div className="cell-name">In-kind barter, pay-per-performance retainers, ticket revenue share</div>
                    <div className="cell-sub">None of these options brings in cash before the festival opens.</div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Section>
      </div>

      <Section title="Scenario and budget simulator" note="Every value in this simulator is a planning assumption.">
        <Simulator />
      </Section>

      <Section title="Targets and thresholds" note="Saved changes update every verdict, alert and analyst answer.">
        <TargetsAndThresholds />
      </Section>
    </>
  );
}
