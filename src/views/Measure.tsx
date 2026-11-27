import { Fragment, useMemo, useState } from 'react';
import { useAppState, useSnapshot } from '../store/store';
import { campaignMetrics, cashTimeline, funnel, kpis, type Filter } from '../engine/metrics';
import { inrC, pct, sum } from '../engine/format';
import { fmtDate } from '../engine/time';
import { CashTimeline, FunnelChart } from '../ui/charts';
import { Prov, Section, VerdictPill } from '../ui/primitives';
import { ActivityLog } from '../ui/ActivityLog';
import { useUi } from '../App';
import { INDUSTRIES } from '../copilot/resolve';

type SortKey = 'cash' | 'signed' | 'variance' | 'roi' | 'spend' | 'proposals';

export default function Measure() {
  const st = useAppState();
  const snap = useSnapshot();
  const baseSnap = useSnapshot(undefined, 'baseline');
  const { compare, go } = useUi();
  const k = useMemo(() => kpis(snap), [snap]);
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
      <div className="stat-row" aria-label="Pipeline, budget and dataset targets">
        <div className="stat">
          <span className="stat-label">
            Weighted pipeline <Prov kind="derived" />
          </span>
          <span className="stat-value">{inrC(k.weightedPipeline)}</span>
          <span className="stat-sub">of {inrC(k.openPipeline)} open</span>
        </div>
        <div className="stat">
          <span className="stat-label">
            Prospect to signed <Prov kind="dataset" />
          </span>
          <span className="stat-value">{pct(k.funnelConversion, 1)}</span>
          <span className="stat-sub">
            {k.signed} of {k.prospects} brands
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">
            Remaining budget <Prov kind="simulated" />
          </span>
          <span className="stat-value">{inrC(k.remainingBudget)}</span>
          <span className="stat-sub">{inrC(k.spendToDate)} spent</span>
        </div>
        {t ? (
          <>
            <div className="stat">
              <span className="stat-label">
                Qualified brands <Prov kind="dataset" />
              </span>
              <span className="stat-value">
                {k.qualifiedBrands} <span className="stat-of">of {t.qualifiedGoal}</span>
              </span>
              <span className={`stat-sub ${k.qualifiedBrands >= t.qualifiedGoal ? 'good' : 'warn'}`}>{k.qualifiedBrands >= t.qualifiedGoal ? 'Target met' : `${t.qualifiedGoal - k.qualifiedBrands} below target`}</span>
            </div>
            <div className="stat">
              <span className="stat-label">
                Confirmed partnerships <Prov kind="dataset" />
              </span>
              <span className="stat-value">
                {k.confirmedPartnerships} <span className="stat-of">of {t.confirmedGoal}</span>
              </span>
              <span className={`stat-sub ${k.confirmedPartnerships >= t.confirmedGoal ? 'good' : 'warn'}`}>
                {k.confirmedPartnerships >= t.confirmedGoal ? 'Target met' : `${t.confirmedGoal - k.confirmedPartnerships} below target`}
              </span>
            </div>
          </>
        ) : (
          <div className="stat">
            <span className="stat-sub">No dataset target applies on this date.</span>
          </div>
        )}
      </div>

      <div className="ws-grid">
        <div className="widget">
          <div className="widget-head">
            <span className="widget-title">Cumulative cash</span>
            <span className="widget-note">{snap.isPostFest ? 'Shown up to the festival opening.' : `Shown up to ${fmtDate(snap.asOf, true)}.`}</span>
          </div>
          <CashTimeline points={tl} stretchTarget={k.targetStretch} />
        </div>
        <ActivityLog />
        <div className="widget">
          <div className="widget-head">
            <span className="widget-title">Sponsorship funnel</span>
            <div className="filters" style={{ margin: '0 0 0 auto' }}>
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
          </div>
          <FunnelChart stages={stages} compare={baseStages} />
          <p className="widget-foot">Prospects and conversations count brands, proposals and signed deals count opportunities, and the cash row comes from the simulated payment ledger.</p>
        </div>
      </div>

      <Section
        title="Campaign performance"
        note="Each verdict applies the scale, iterate and stop thresholds that are set in the Decide workspace."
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
                {sortTh('cash', 'Cash before festival')}
                <th className="n">Open pipeline</th>
                {sortTh('variance', 'Projected vs target')}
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
                        <span className="swatch" style={{ background: r.strategyId ? `var(--strat-${r.strategyId})` : 'var(--ink-4)' }} />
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
                    <td className="n">{r.strategyId === 'S3' ? <span title="The cash desk manages every invoice, so its collections are counted under each deal's own campaign.">{pct(r.advanceClearance)} cleared</span> : inrC(r.cashPreFest)}</td>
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
                            <b>Reason for this verdict</b>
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
                              View deals
                            </button>
                            <button className="btn sm" onClick={() => go('diagnose', { campaign: r.id })}>
                              Open diagnosis
                            </button>
                            <button className="btn sm" onClick={() => go('execute', { tab: 'campaigns', edit: r.id })}>
                              Edit campaign
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              <tr className="total">
                <td colSpan={2}>Total for {acq.length} acquisition campaigns</td>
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
          Proposal and deal figures come from the dataset, budget, spend, cash and return figures are simulated, targets and verdict thresholds are assumptions, and you can select a row to see the threshold behind its verdict.
        </div>
      </Section>
    </>
  );
}
