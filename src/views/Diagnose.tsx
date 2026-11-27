import { useMemo, useState } from 'react';
import { store, useAppState, useSnapshot, personName } from '../store/store';
import { collections, engagementLadder, stageLeakage, strategyMetrics, varianceDrivers, type Filter } from '../engine/metrics';
import { inrC, pct, STAGE_LABEL } from '../engine/format';
import { addDays } from '../engine/time';
import { SegmentedBar, Waterfall } from '../ui/charts';
import { act, Prov, Section, VerdictPill } from '../ui/primitives';
import { useUi } from '../App';

export default function Diagnose() {
  const st = useAppState();
  const snap = useSnapshot();
  const { params } = useUi();
  const [f, setF] = useState<Filter>(() => (params.campaign ? { campaignId: params.campaign } : {}));
  const v = useMemo(() => varianceDrivers(snap), [snap]);
  const leaks = useMemo(() => stageLeakage(snap, f), [snap, f]);
  const ladder = useMemo(() => engagementLadder(snap, f), [snap, f]);
  const col = useMemo(() => collections(snap), [snap]);
  const sms = useMemo(() => strategyMetrics(snap), [snap]);
  const worst = [...v.drivers].sort((a, b) => a.effect - b.effect);
  const worstLeak = [...leaks].sort((a, b) => b.stalledValue - a.stalledValue)[0];
  const stalled = snap.opps
    .filter((o) => o.isOpen && o.daysInStage > st.plan.assumptions.stallDays && (!f.campaignId || o.campaignId === f.campaignId) && (!f.strategyId || o.strategyId === f.strategyId))
    .sort((a, b) => b.proposedValue - a.proposedValue);
  const maxLadder = Math.max(1, ladder[0].count);
  const gap = v.actualCash - v.planCash;
  const due = addDays(st.settings.asOf, 1);

  return (
    <>
      <div className="panel pad" style={{ borderLeft: '3px solid var(--bad)' }}>
        <div style={{ fontSize: 15, fontWeight: 600 }}>
          Cash collected before the festival is {inrC(Math.abs(gap))} {gap < 0 ? 'behind' : 'ahead of'} the plan to date, and the two largest causes are {worst[0].label.toLowerCase()} ({inrC(worst[0].effect)}) and {worst[1].label.toLowerCase()} ({inrC(worst[1].effect)}).
        </div>
        <div className="small ink2" style={{ marginTop: 6 }}>
          {`Signed proposals by strategy are ${sms
            .filter((m) => m.proposals > 0)
            .map((m) => `${m.signed} of ${m.proposals} for ${m.strategy.short.toLowerCase()}`)
            .join(', ')}`}
          {worstLeak && worstLeak.stalledValue > 0 ? `; the largest stall is at the ${STAGE_LABEL[worstLeak.stage].toLowerCase()} stage with ${worstLeak.stalled} deals worth ${inrC(worstLeak.stalledValue)}` : ''}
          {`; and ${inrC(col.signedCash - col.receivedPreFest / (1 - st.plan.assumptions.tdsRate))} of signed cash has not been received.`}
        </div>
      </div>

      <div className="grid-2-even" style={{ marginTop: 22 }}>
        <Section title="Cash gap by driver" note="The plan uses model assumptions, the actual rates come from the dataset, and the cash figures are simulated.">
          <div className="panel pad">
            <Waterfall plan={v.planCash} actual={v.actualCash} drivers={v.drivers} />
            <div className="tiny muted" style={{ marginTop: 10 }}>
              Each driver's effect is found by replacing its planned value with the actual value one factor at a time, so the effects add up exactly to the gap, and you can hover over a row to see both values.
            </div>
          </div>
        </Section>
        <Section title="Signed cash compared with collected cash" note={`Total signed cash is ${inrC(col.signedCash)}, and collection status comes from the simulated payment ledger.`}>
          <div className="panel pad">
            <SegmentedBar
              total={col.signedCash}
              segments={[
                { label: 'Received before the festival', value: col.receivedPreFest / (1 - st.plan.assumptions.tdsRate), color: 'var(--seg-received)' },
                { label: 'Received after the festival opened', value: (col.receivedTotal - col.receivedPreFest) / (1 - st.plan.assumptions.tdsRate), color: 'var(--seg-after)' },
                { label: 'Invoiced and not yet due', value: col.invoicedOpen, color: 'var(--seg-open)', dark: true },
                { label: 'Not yet invoiced', value: col.scheduled, color: 'var(--seg-sched)' },
                { label: 'Overdue', value: col.overdue, color: 'var(--seg-overdue)' },
              ]}
            />
            <div className="row-wrap small ink2" style={{ marginTop: 14, gap: 18 }}>
              <span>
                Advance clearance <b className="mono">{pct(col.advanceClearance)}</b> <span className="muted">(the scale threshold is {pct(st.plan.thresholds.advanceClearanceScale)})</span>
              </span>
              <span>
                Median days from invoice to payment <b className="mono">{col.medianDaysToCash?.toFixed(1) ?? '—'}</b>
              </span>
              <span>
                Due after the festival <b className="mono">{inrC(col.dueAfterFest)}</b>
              </span>
              <span>
                Voided <b className="mono">{inrC(col.voided)}</b>
              </span>
            </div>
          </div>
        </Section>
      </div>

      <Section
        title="Deal stage progression and waiting time"
        note="Stage history comes from the dataset."
        right={
          <div className="filters" style={{ margin: 0 }}>
            <select value={f.strategyId ?? ''} onChange={(e) => setF({ strategyId: e.target.value || undefined })} aria-label="Strategy">
              <option value="">All strategies</option>
              {st.plan.strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} {s.short}
                </option>
              ))}
            </select>
            <select value={f.campaignId ?? ''} onChange={(e) => setF({ campaignId: e.target.value || undefined })} aria-label="Campaign">
              <option value="">All campaigns</option>
              {snap.campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        }
      >
        <div className="grid-2">
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Stage</th>
                  <th className="n">Entered</th>
                  <th>Moved forward</th>
                  <th className="n">Lost at this stage</th>
                  <th className="n">Still open</th>
                  <th className="n">Stalled over {st.plan.assumptions.stallDays} days</th>
                  <th className="n">Average days in stage</th>
                  <th className="n">Median wait of open deals</th>
                </tr>
              </thead>
              <tbody>
                {leaks.map((l) => (
                  <tr key={l.stage}>
                    <td className="cell-name">{STAGE_LABEL[l.stage]}</td>
                    <td className="n">{l.entered}</td>
                    <td>
                      <div className="row">
                        <div className="minibar" style={{ flex: 1 }}>
                          <i style={{ width: `${(l.advanceRate ?? 0) * 100}%` }} />
                        </div>
                        <span className="mono small">{pct(l.advanceRate)}</span>
                      </div>
                    </td>
                    <td className="n">{l.lost || '—'}</td>
                    <td className="n">{l.stillOpen || '—'}</td>
                    <td className={`n ${l.stalled ? 'bad' : ''}`}>{l.stalled ? `${l.stalled} · ${inrC(l.stalledValue)}` : '—'}</td>
                    <td className="n">{l.meanDwell === null ? '—' : `${l.meanDwell.toFixed(1)} days`}</td>
                    <td className={`n ${l.medianOpenDwell && l.meanDwell && l.medianOpenDwell > 3 * l.meanDwell ? 'bad' : ''}`}>{l.medianOpenDwell === null ? '—' : `${l.medianOpenDwell.toFixed(0)} days`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="panel pad">
            <div className="small" style={{ fontWeight: 600, marginBottom: 8 }}>
              Brand engagement by step <Prov kind="dataset" />
            </div>
            {ladder.map((s, i) => (
              <div key={s.key} style={{ display: 'grid', gridTemplateColumns: '96px minmax(0,1fr) 72px', gap: 10, alignItems: 'center', padding: '3px 0' }}>
                <span className="small ink2">{s.label}</span>
                <div style={{ height: 12, position: 'relative' }}>
                  <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${(s.count / maxLadder) * 100}%`, background: 'var(--accent)', opacity: 0.35 + 0.65 * (i / (ladder.length - 1)), borderRadius: '0 3px 3px 0' }} />
                </div>
                <span className="mono small right">
                  {s.count}
                  {i > 0 && ladder[i - 1].count ? <span className="muted"> {pct(s.count / ladder[i - 1].count)}</span> : null}
                </span>
              </div>
            ))}
          </div>
        </div>
      </Section>

      <Section title="Observed and assumed rates by strategy" note="Observed rates come from the dataset, and model rates are planning assumptions.">
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Strategy</th>
                <th className="n">Prospects</th>
                <th className="n">Conversation, observed / model</th>
                <th className="n">Proposal, observed / model</th>
                <th className="n">Close, observed / model</th>
                <th className="n">Average deal, observed / model</th>
                <th className="n">Cash before festival / plan</th>
                <th>Current verdict</th>
              </tr>
            </thead>
            <tbody>
              {sms.map((m) => {
                const o = m.observed;
                const b = m.strategy.base;
                const cmp = (x: number | null, y: number, fmt: (n: number) => string) => (
                  <>
                    <span className={x !== null && x < y * 0.8 ? 'bad' : x !== null && x >= y ? 'good' : ''}>{x === null ? '—' : fmt(x)}</span>
                    <span className="muted"> / {fmt(y)}</span>
                  </>
                );
                return (
                  <tr key={m.strategy.id}>
                    <td>
                      <div className="row">
                        <span className="swatch" style={{ background: `var(--strat-${m.strategy.id})` }} />
                        <span className="cell-name">
                          {m.strategy.id} {m.strategy.name}
                        </span>
                      </div>
                    </td>
                    <td className="n">{m.strategy.id === 'S3' ? '—' : m.prospects}</td>
                    <td className="n">{m.strategy.id === 'S3' ? '—' : cmp(o.convRate, b.convRate, (n) => pct(n))}</td>
                    <td className="n">{m.strategy.id === 'S3' ? '—' : cmp(o.proposalRate, b.proposalRate, (n) => pct(n))}</td>
                    <td className="n">{m.strategy.id === 'S3' ? '—' : cmp(o.closeRate, b.closeRate, (n) => pct(n))}</td>
                    <td className="n">{m.strategy.id === 'S3' ? '—' : cmp(o.avgDeal, b.avgDeal, (n) => inrC(n))}</td>
                    <td className="n">{m.strategy.id === 'S3' ? `+${pct(b.collectRate)} points of collection` : `${inrC(m.cashPreFest)} / ${inrC(m.planCash)}`}</td>
                    <td>
                      <VerdictPill v={m.verdict} title={m.reasons.join('\n')} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Stalled deals" note={`These open deals have stayed in one stage for more than ${st.plan.assumptions.stallDays} days and are sorted by value.`}>
        {stalled.length ? (
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Brand</th>
                  <th>Stage</th>
                  <th className="n">Days in stage</th>
                  <th className="n">Value</th>
                  <th>Campaign</th>
                  <th>Owner</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {stalled.slice(0, 10).map((o) => {
                  const hasTask = st.plan.tasks.some((t) => t.status !== 'done' && t.linked?.id === o.id);
                  return (
                    <tr key={o.id}>
                      <td>
                        <span className="cell-name">{o.brandName}</span> <span className="muted small">{o.id}</span>
                      </td>
                      <td>{STAGE_LABEL[o.stage]}</td>
                      <td className="n bad">{Math.floor(o.daysInStage)}</td>
                      <td className="n">{inrC(o.proposedValue)}</td>
                      <td className="small">{snap.campaignById.get(o.campaignId)?.name}</td>
                      <td className="small">{o.ownerName}</td>
                      <td className="right">
                        {hasTask ? (
                          <span className="pill neutral">Task already open</span>
                        ) : (
                          <button
                            className="btn sm"
                            onClick={() =>
                              act(() =>
                                store.dispatch({
                                  type: 'create_task',
                                  title: `Final offer or close-out — ${o.brandName} (${inrC(o.proposedValue)})`,
                                  ownerId: o.ownerId || 'T01',
                                  dueAt: due,
                                  priority: 'medium',
                                  linked: { type: 'opportunity', id: o.id },
                                  detail: `${STAGE_LABEL[o.stage]} for ${Math.floor(o.daysInStage)} days`,
                                }),
                              )
                            }
                          >
                            Create task for {personName(st, o.ownerId).split(' ')[0]}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="panel pad muted small">No open deal in this selection has stayed in one stage for more than {st.plan.assumptions.stallDays} days.</div>
        )}
      </Section>
    </>
  );
}
