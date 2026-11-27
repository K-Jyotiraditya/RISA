import { Fragment, useMemo, useState } from 'react';
import { useAppState, useSnapshot } from '../store/store';
import { campaignMetrics, cashTimeline, funnel, kpis, type Filter, type Kpis } from '../engine/metrics';
import { inrC, pct, sum } from '../engine/format';
import { fmtDate } from '../engine/time';
import { CashTimeline, FunnelChart } from '../ui/charts';
import { Prov, Section, VerdictPill } from '../ui/primitives';
import { useUi } from '../App';
import { INDUSTRIES } from '../copilot/resolve';

function Delta({ a, b, money = true, invert = false }: { a: number; b: number; money?: boolean; invert?: boolean }) {
  const d = a - b;
  if (Math.round(d) === 0) return null;
  const good = invert ? d < 0 : d > 0;
  return (
    <span className={`kpi-delta ${good ? 'good' : 'bad'}`} title="Live minus original baseline">
      {d > 0 ? '+' : '−'}
      {money ? inrC(Math.abs(d)) : Math.abs(d)}
    </span>
  );
}

export function KpiStrip({ k, base }: { k: Kpis; base?: Kpis }) {
  const maxScale = Math.max(k.targetStretch, k.projected.total, k.cashPreFest) * 1.04;
  const w = (v: number) => `${Math.min(100, (v / maxScale) * 100)}%`;
  return (
    <div className="kpis">
      <div className="kpi hero">
        <div className="kpi-label">
          Cash collected before fest <Prov kind="simulated" />
        </div>
        <div className="kpi-value">
          {inrC(k.cashPreFest)}
          {base && <Delta a={k.cashPreFest} b={base.cashPreFest} />}
        </div>
        <div className="kpi-sub">
          {pct(k.progressBase)} of base {inrC(k.targetBase)} · stretch {inrC(k.targetStretch)}
        </div>
        <div className="bullet" role="img" aria-label={`Collected ${inrC(k.cashPreFest)}, projected ${inrC(k.projected.total)}, base ${inrC(k.targetBase)}, stretch ${inrC(k.targetStretch)}`}>
          <div className="fill proj" style={{ width: w(k.projected.total) }} />
          <div className="fill" style={{ width: w(k.cashPreFest) }} />
          <div className="tick" style={{ left: w(k.targetBase) }} title={`Base ${inrC(k.targetBase)}`} />
          <div className="tick stretch" style={{ left: w(k.targetStretch) }} title={`Stretch ${inrC(k.targetStretch)}`} />
        </div>
        <div className="bullet-legend">
          <span>
            <i style={{ background: 'var(--accent)' }} />
            collected
          </span>
          <span>
            <i style={{ background: 'var(--accent-soft)' }} />
            projected
          </span>
          <span>
            <i style={{ background: 'var(--ink)', width: 2 }} />
            base
          </span>
          <span>
            <i style={{ background: 'var(--ink-4)', width: 2 }} />
            stretch <Prov kind="assumption" />
          </span>
        </div>
      </div>
      <div className="kpi">
        <div className="kpi-label">
          Contracted cash <Prov kind="dataset" />
        </div>
        <div className="kpi-value">
          {inrC(k.contractedCash)}
          {base && <Delta a={k.contractedCash} b={base.contractedCash} />}
        </div>
        <div className="kpi-sub">
          {k.signedCashCount} cash deals · +{inrC(k.contractedInKind)} in-kind
        </div>
      </div>
      <div className="kpi">
        <div className="kpi-label">
          Projected pre-fest <Prov kind="derived" />
        </div>
        <div className="kpi-value">
          {inrC(k.projected.total)}
          {base && <Delta a={k.projected.total} b={base.projected.total} />}
        </div>
        <div className={`kpi-sub ${k.gapToBase < 0 ? 'bad' : 'good'}`}>
          {k.gapToBase < 0 ? '−' : '+'}
          {inrC(Math.abs(k.gapToBase))} vs base
        </div>
      </div>
      <div className="kpi">
        <div className="kpi-label">
          Weighted pipeline <Prov kind="derived" />
        </div>
        <div className="kpi-value">
          {inrC(k.weightedPipeline)}
          {base && <Delta a={k.weightedPipeline} b={base.weightedPipeline} />}
        </div>
        <div className="kpi-sub">open {inrC(k.openPipeline)}</div>
      </div>
      <div className="kpi">
        <div className="kpi-label">
          Funnel conversion <Prov kind="dataset" />
        </div>
        <div className="kpi-value">{pct(k.funnelConversion, 1)}</div>
        <div className="kpi-sub">
          {k.signed}/{k.prospects} · prop→signed {pct(k.proposalToSigned)}
        </div>
      </div>
      <div className="kpi">
        <div className="kpi-label">
          Remaining budget <Prov kind="simulated" />
        </div>
        <div className="kpi-value">
          {inrC(k.remainingBudget)}
          {base && <Delta a={k.remainingBudget} b={base.remainingBudget} />}
        </div>
        <div className="kpi-sub">
          {inrC(k.spendToDate)} of {inrC(k.totalBudget)} spent
        </div>
      </div>
    </div>
  );
}

type SortKey = 'cash' | 'signed' | 'variance' | 'roi' | 'spend' | 'proposals';

export default function Measure() {
  const st = useAppState();
  const snap = useSnapshot();
  const baseSnap = useSnapshot(undefined, 'baseline');
  const { compare, go } = useUi();
  const k = useMemo(() => kpis(snap), [snap]);
  const kb = useMemo(() => (compare ? kpis(baseSnap) : undefined), [compare, baseSnap]);
  const [f, setF] = useState<Filter>({});
  const stages = useMemo(() => funnel(snap, f), [snap, f]);
  const baseStages = useMemo(() => (compare ? funnel(baseSnap, f) : undefined), [compare, baseSnap, f]);
  const tl = useMemo(() => cashTimeline(snap), [snap]);
  const rows = useMemo(() => campaignMetrics(snap), [snap]);
  const [tf, setTf] = useState<{ strategy?: string; owner?: string; verdict?: string }>({});
  const [sort, setSort] = useState<SortKey>('cash');
  const [open, setOpen] = useState<string | null>(null);

  const filtered = rows
    .filter((r) => (!tf.strategy || r.strategyId === tf.strategy) && (!tf.owner || r.ownerId === tf.owner) && (!tf.verdict || r.verdict === tf.verdict))
    .sort((a, b) => {
      const v = (r: (typeof rows)[number]) => ({ cash: r.cashPreFest, signed: r.signed, variance: r.variance, roi: r.cashRoi ?? -1, spend: r.spendToDate, proposals: r.proposals })[sort];
      return v(b) - v(a);
    });
  const acq = filtered.filter((r) => r.strategyId !== 'S3');
  const t = k.datasetTarget;
  const owners = st.plan.people.filter((p) => rows.some((r) => r.ownerId === p.id));
  const sortTh = (key: SortKey, label: string) => (
    <th className={`n sortable`} onClick={() => setSort(key)} aria-sort={sort === key ? 'descending' : 'none'}>
      {label}
      {sort === key ? ' ↓' : ''}
    </th>
  );

  return (
    <>
      <KpiStrip k={k} base={kb} />
      <div className="row-wrap small" style={{ marginTop: 10, color: 'var(--ink-2)' }}>
        {t ? (
          <>
            <span>
              Dataset plan <span className="muted">({t.version}, from {fmtDate(t.effectiveAt)})</span> <Prov kind="dataset" />
            </span>
            <span>
              Qualified brands <b className="mono">{k.qualifiedBrands}</b>/<span className="mono">{t.qualifiedGoal}</span>{' '}
              <span className={`pill ${k.qualifiedBrands >= t.qualifiedGoal ? 'good' : 'warn'}`}>{k.qualifiedBrands >= t.qualifiedGoal ? 'met' : `${t.qualifiedGoal - k.qualifiedBrands} short`}</span>
            </span>
            <span>
              Confirmed partnerships <b className="mono">{k.confirmedPartnerships}</b>/<span className="mono">{t.confirmedGoal}</span>{' '}
              <span className={`pill ${k.confirmedPartnerships >= t.confirmedGoal ? 'good' : 'warn'}`}>
                {k.confirmedPartnerships >= t.confirmedGoal ? 'met' : `${t.confirmedGoal - k.confirmedPartnerships} short`}
              </span>
            </span>
          </>
        ) : (
          <span className="muted">No dataset target version is in effect yet on this date.</span>
        )}
        <span className="spacer" />
        <span className="muted">
          Overdue receivables <b className="mono bad">{inrC(k.overdueAmount)}</b> ({k.overdueCount})
        </span>
      </div>

      <div className="grid-2" style={{ marginTop: 22 }}>
        <Section
          title="Funnel"
          note={<>brands → opportunities → cash · cash stage <Prov kind="simulated" /></>}
          right={
            <div className="filters" style={{ margin: 0 }}>
              <select value={f.strategyId ?? ''} onChange={(e) => setF({ ...f, strategyId: e.target.value || undefined, campaignId: undefined })} aria-label="Filter funnel by strategy">
                <option value="">All strategies</option>
                {st.plan.strategies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} {s.short}
                  </option>
                ))}
              </select>
              <select value={f.campaignId ?? ''} onChange={(e) => setF({ ...f, campaignId: e.target.value || undefined, strategyId: undefined })} aria-label="Filter funnel by campaign">
                <option value="">All campaigns</option>
                {snap.campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select value={f.industry ?? ''} onChange={(e) => setF({ ...f, industry: e.target.value || undefined })} aria-label="Filter funnel by industry">
                <option value="">All industries</option>
                {INDUSTRIES.map((i) => (
                  <option key={i}>{i}</option>
                ))}
              </select>
            </div>
          }
        >
          <div className="panel pad">
            <FunnelChart stages={stages} compare={baseStages} />
          </div>
        </Section>
        <Section title="Cash over time" note={snap.isPostFest ? 'up to fest opening' : `to ${fmtDate(snap.asOf)}`}>
          <div className="panel pad">
            <CashTimeline points={tl} stretchTarget={k.targetStretch} />
          </div>
        </Section>
      </div>

      <Section
        title="Campaigns"
        note="Scale / Iterate / Stop verdicts apply the thresholds set in Decide"
        right={
          <div className="filters" style={{ margin: 0 }}>
            <select value={tf.strategy ?? ''} onChange={(e) => setTf({ ...tf, strategy: e.target.value || undefined })} aria-label="Filter campaigns by strategy">
              <option value="">All strategies</option>
              {st.plan.strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} {s.short}
                </option>
              ))}
            </select>
            <select value={tf.owner ?? ''} onChange={(e) => setTf({ ...tf, owner: e.target.value || undefined })} aria-label="Filter campaigns by owner">
              <option value="">All owners</option>
              {owners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select value={tf.verdict ?? ''} onChange={(e) => setTf({ ...tf, verdict: e.target.value || undefined })} aria-label="Filter campaigns by verdict">
              <option value="">Any verdict</option>
              {['scale', 'iterate', 'stop', 'escalate', 'hold', 'on_track'].map((v) => (
                <option key={v} value={v}>
                  {v.replace('_', ' ')}
                </option>
              ))}
            </select>
          </div>
        }
      >
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Campaign</th>
                <th>Owner</th>
                <th className="n">Budget</th>
                {sortTh('spend', 'Spent')}
                {sortTh('proposals', 'Proposals')}
                {sortTh('signed', 'Signed')}
                <th className="n">Signed cash</th>
                {sortTh('cash', 'Cash pre-fest')}
                <th className="n">Open pipeline</th>
                {sortTh('variance', 'Proj. vs target')}
                {sortTh('roi', 'Cash ROI')}
                <th>Verdict</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <Fragment key={r.id}>
                  <tr onClick={() => setOpen(open === r.id ? null : r.id)} style={{ cursor: 'pointer' }} className={open === r.id ? 'expanded' : ''}>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        <span className="swatch" style={{ background: st.plan.strategies.find((s) => s.id === r.strategyId)?.color ?? '#cbd5e1' }} />
                        <div>
                          <div className="cell-name">
                            {r.name} {r.origin !== 'source' && <Prov kind="simulated" />}
                          </div>
                          <div className="cell-sub">
                            {r.id} · {r.channel} · {r.strategyId} · {r.status}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="nowrap">{r.ownerName}</td>
                    <td className="n">{inrC(r.budget)}</td>
                    <td className="n">{inrC(r.spendToDate)}</td>
                    <td className="n">{r.strategyId === 'S3' ? '—' : r.proposals}</td>
                    <td className="n">{r.strategyId === 'S3' ? '—' : `${r.signed}${r.signedRate !== null ? ` · ${pct(r.signedRate)}` : ''}`}</td>
                    <td className="n">{r.strategyId === 'S3' ? '—' : inrC(r.signedCash)}</td>
                    <td className="n">{r.strategyId === 'S3' ? <span title="The desk manages every invoice; its cash is attributed to the deals' campaigns">{pct(r.advanceClearance)} clr</span> : inrC(r.cashPreFest)}</td>
                    <td className="n">{r.strategyId === 'S3' ? '—' : `${inrC(r.openValue)}${r.stalledCount ? ` · ${r.stalledCount}⚠` : ''}`}</td>
                    <td className={`n ${r.variance < 0 ? 'bad' : 'good'}`}>{r.strategyId === 'S3' ? '—' : `${r.variance < 0 ? '−' : '+'}${inrC(Math.abs(r.variance))}`}</td>
                    <td className="n">{r.cashRoi === null || r.strategyId === 'S3' ? '—' : `${r.cashRoi.toFixed(1)}×`}</td>
                    <td>
                      <VerdictPill v={r.verdict} title={r.reasons.join('\n')} />
                    </td>
                  </tr>
                  {open === r.id && (
                    <tr className="expanded">
                      <td colSpan={12}>
                        <div className="row-wrap small" style={{ alignItems: 'flex-start', gap: 28 }}>
                          <div className="stack" style={{ maxWidth: 520 }}>
                            <b>Why {r.verdict.replace('_', ' ')}</b>
                            {r.reasons.map((x) => (
                              <span key={x} className="ink2">
                                · {x}
                              </span>
                            ))}
                          </div>
                          <div className="stack">
                            <b>Activity</b>
                            <span className="ink2 mono">
                              {r.touches} touches · {r.positiveReplies} positive replies · {r.meetings} meetings · {r.optOuts} opt-outs
                            </span>
                            <span className="ink2 mono">
                              {r.conversations}/{r.prospects} brands in conversation ({pct(r.convRate)}) · {r.qualified} qualified
                            </span>
                            <span className="ink2 mono">
                              target {inrC(r.cashTarget)} · projected {inrC(r.projectedCash)} · receivable {inrC(r.receivable)}
                            </span>
                          </div>
                          <div className="spacer" />
                          <div className="row">
                            <button className="btn sm" onClick={() => go('execute', { tab: 'deals', campaign: r.id })}>
                              Deals
                            </button>
                            <button className="btn sm" onClick={() => go('diagnose', { campaign: r.id })}>
                              Diagnose
                            </button>
                            <button className="btn sm" onClick={() => go('execute', { tab: 'campaigns', edit: r.id })}>
                              Edit
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              <tr className="total">
                <td colSpan={2}>Acquisition campaigns ({acq.length})</td>
                <td className="n">{inrC(sum(acq.map((r) => r.budget)))}</td>
                <td className="n">{inrC(sum(acq.map((r) => r.spendToDate)))}</td>
                <td className="n">{sum(acq.map((r) => r.proposals))}</td>
                <td className="n">{sum(acq.map((r) => r.signed))}</td>
                <td className="n">{inrC(sum(acq.map((r) => r.signedCash)))}</td>
                <td className="n">{inrC(sum(acq.map((r) => r.cashPreFest)))}</td>
                <td className="n">{inrC(sum(acq.map((r) => r.openValue)))}</td>
                <td className="n">{inrC(sum(acq.map((r) => r.variance)))}</td>
                <td className="n" />
                <td />
              </tr>
            </tbody>
          </table>
        </div>
        <div className="tiny muted" style={{ marginTop: 6 }}>
          Proposals, signed counts and values: dataset. Budget, spend, cash and ROI (contracted cash ÷ spend to date): simulated. Targets and verdict thresholds: assumptions. Click a row for the triggering threshold.
        </div>
      </Section>
    </>
  );
}
