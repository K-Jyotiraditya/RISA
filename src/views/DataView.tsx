import { useMemo, useRef } from 'react';
import { store, useAppState, useSnapshot } from '../store/store';
import { kpis } from '../engine/metrics';
import { inrC } from '../engine/format';
import { act, Prov, reportError, Section } from '../ui/primitives';

export default function DataView() {
  const st = useAppState();
  const live = useSnapshot();
  const base = useSnapshot(undefined, 'baseline');
  const kl = useMemo(() => kpis(live), [live]);
  const kb = useMemo(() => kpis(base), [base]);
  const file = useRef<HTMLInputElement>(null);
  const src = st.source;
  const rows: [string, number | string, number | string, (n: number) => string][] = [
    ['Cash collected pre-fest', kb.cashPreFest, kl.cashPreFest, inrC],
    ['Contracted cash', kb.contractedCash, kl.contractedCash, inrC],
    ['Signed deals', kb.signed, kl.signed, String],
    ['Weighted pipeline', kb.weightedPipeline, kl.weightedPipeline, inrC],
    ['Projected pre-fest cash', kb.projected.total, kl.projected.total, inrC],
    ['Overdue receivables', kb.overdueAmount, kl.overdueAmount, inrC],
    ['Allocated budget', kb.allocatedBudget, kl.allocatedBudget, inrC],
    ['Qualified brands', kb.qualifiedBrands, kl.qualifiedBrands, String],
    ['Base cash target', kb.targetBase, kl.targetBase, inrC],
  ];
  const download = () => {
    const blob = new Blob([store.exportJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `command-center-live-${st.settings.asOf}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const q = live.quality;
  const userRows = (arr: { _origin?: string }[]) => arr.filter((r) => r._origin && r._origin !== 'source' && r._origin !== 'seed').length;

  return (
    <>
      <div className="grid-2">
        <Section title="Baseline vs live" note={`as of ${st.settings.asOf}`}>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th className="n">Original baseline</th>
                  <th className="n">Live</th>
                  <th className="n">Δ</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, b, l, f]) => {
                  const d = (l as number) - (b as number);
                  return (
                    <tr key={label}>
                      <td>{label}</td>
                      <td className="n">{f(b as number)}</td>
                      <td className="n">{f(l as number)}</td>
                      <td className={`n ${d > 0 ? 'good' : d < 0 ? 'bad' : 'muted'}`}>{Math.round(d) === 0 ? '—' : `${d > 0 ? '+' : '−'}${f(Math.abs(d))}`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="row-wrap" style={{ marginTop: 12 }}>
            <button className="btn" onClick={download}>
              Export live state (JSON)
            </button>
            <button className="btn" onClick={() => file.current?.click()}>
              Import JSON
            </button>
            <input
              ref={file}
              type="file"
              accept="application/json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  store.importJson(await f.text());
                } catch (err) {
                  reportError(err);
                }
                e.target.value = '';
              }}
            />
            <span className="spacer" />
            <button
              className="btn danger"
              onClick={() => {
                if (window.confirm(`Reset live data to the original baseline? ${st.audit.length} logged change(s) will be discarded. Export first if you want to keep them.`)) act(() => store.reset());
              }}
            >
              Reset to baseline
            </button>
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>
            The baseline is rebuilt from the provided workbook on every load and never edited. Live state is saved in this browser's localStorage{store.persisted ? '' : ' — WARNING: storage is blocked, changes will be lost on reload'}. {st.audit.length} change(s) logged.
          </div>
        </Section>

        <Section title="Data quality" note="applied before any metric">
          <div className="panel pad small">
            <div className="stack" style={{ gap: 8 }}>
              <div>
                Import-retry duplicates removed by stable ID: <b className="mono">{q.duplicates.interactions}</b> interactions, <b className="mono">{q.duplicates.qualification}</b> qualification, <b className="mono">{q.duplicates.opportunity_history}</b> opportunity versions
                {q.conflicts ? <span className="bad"> · {q.conflicts} conflicting payloads</span> : ''}
              </div>
              <div>
                Excluded because they happen after {st.settings.asOf}: <b className="mono">{q.excludedAfterCutoff.interactions}</b> interactions, <b className="mono">{q.excludedAfterCutoff.qualification}</b> qualification versions, <b className="mono">{q.excludedAfterCutoff.opportunity_history}</b> deal versions, <b className="mono">{q.excludedAfterCutoff.brands}</b> brands
              </div>
              <div>Latest full-state version ≤ cutoff is used per brand and per opportunity; histories are never summed.</div>
              <div>
                Live edits stored as new source-table rows: <b className="mono">{q.userRecords}</b> (opportunity versions {userRows(src.opportunity_history)}, opportunities {userRows(src.opportunities)}, brands {userRows(src.brands)})
              </div>
            </div>
          </div>
        </Section>
      </div>

      <Section title="What each layer is">
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Layer</th>
                <th>Contents</th>
                <th className="n">Rows</th>
                <th>Use</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <Prov kind="dataset" /> Sponsor dataset
                </td>
                <td className="small">brands, contacts, campaigns (6), interactions, qualification history, opportunities, stage history, targets, activations</td>
                <td className="n small">
                  {src.brands.length} / {src.contacts.length} / {src.interactions.length} / {src.qualification.length} / {src.opportunities.length} / {src.opportunity_history.length}
                </td>
                <td className="small">Every funnel count, stage, confirmed value and dataset target</td>
              </tr>
              <tr>
                <td>
                  <Prov kind="simulated" /> Collections ledger
                </td>
                <td className="small">Advance / balance invoices for confirmed cash deals, due dates, receipts net of TDS</td>
                <td className="n small">{st.plan.tranches.length}</td>
                <td className="small">Cash collected, receivables, overdue, realization. The dataset states confirmed value is not proof of bank receipt.</td>
              </tr>
              <tr>
                <td>
                  <Prov kind="simulated" /> Budgets & plan
                </td>
                <td className="small">Campaign budgets, committed spend (accrues pro-rata), hours, status, priority, two planned campaigns (SC07, SC08), seeded tasks</td>
                <td className="n small">{st.plan.campaignPlans.length} plans · {st.plan.tasks.length} tasks</td>
                <td className="small">Spend, ROI, remaining budget, execution</td>
              </tr>
              <tr>
                <td>
                  <Prov kind="assumption" /> Model & rules
                </td>
                <td className="small">Strategy funnel parameters, cash targets, stage probabilities, Scale/Iterate/Stop thresholds, TDS 2%, payment terms</td>
                <td className="n small">5 strategies</td>
                <td className="small">Targets, projections, verdicts, simulator (editable in Decide)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Source notes" note="from the workbook's Read me sheet">
        <div className="panel pad small ink2">
          {[
            'CampusFest is a fictional two-day event (12–13 Apr 2025); records cover 15 Jan–20 Apr 2025; brands, contacts and outreach are synthetic.',
            'Each selected date means the end of that day in Asia/Kolkata. A later response or partner outcome must not leak into earlier snapshots.',
            'Identical rows with the same stable ID are import retries and are de-duplicated.',
            'Campaign association is observational; a positive reply alone does not establish qualification or a confirmed partnership.',
            'Any partnership value is a reported amount in INR and is not proof of bank receipt.',
          ].map((t) => (
            <div key={t} style={{ marginBottom: 6 }}>
              · {t}
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}
