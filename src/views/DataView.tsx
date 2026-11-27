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
    ['Cash collected before the festival', kb.cashPreFest, kl.cashPreFest, inrC],
    ['Contracted cash', kb.contractedCash, kl.contractedCash, inrC],
    ['Signed deals', kb.signed, kl.signed, String],
    ['Weighted pipeline', kb.weightedPipeline, kl.weightedPipeline, inrC],
    ['Projected cash before the festival', kb.projected.total, kl.projected.total, inrC],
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
        <Section title="Original data compared with current data">
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th className="n">Original data</th>
                  <th className="n">Current data</th>
                  <th className="n">Difference</th>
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
              Export current data (JSON)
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
              Reset to original data
            </button>
          </div>
          {!store.persisted && <div className="small bad" style={{ marginTop: 8 }}>Browser storage is blocked, so changes will be lost when the page is closed.</div>}
        </Section>

        <Section title="Data quality">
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

    </>
  );
}
