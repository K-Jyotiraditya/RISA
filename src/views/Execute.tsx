import { useEffect, useMemo, useState } from 'react';
import { personName, store, useAppState, useSnapshot } from '../store/store';
import type { ExecStatus, Stage, StrategyId, Task, TaskStatus } from '../engine/types';
import { ALL_STAGES } from '../engine/types';
import { oppExpectation } from '../engine/metrics';
import { inr, inrC, STAGE_LABEL } from '../engine/format';
import { addDays, fmtDate } from '../engine/time';
import { act, Empty, Modal, Prov, StatusPill } from '../ui/primitives';
import { useUi } from '../App';
import { INDUSTRIES } from '../copilot/resolve';

type Tab = 'deals' | 'collections' | 'tasks' | 'campaigns' | 'log';

function OwnerSelect({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const st = useAppState();
  return (
    <select className="input cell" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {st.plan.people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

function MoneyCell({ value, onCommit, label }: { value: number; onCommit: (v: number) => void; label: string }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    const n = Number(v);
    if (Number.isFinite(n) && n !== value) onCommit(n);
    else setV(String(value));
  };
  return (
    <input
      className="input cell num mono"
      style={{ width: 96 }}
      value={v}
      onChange={(e) => setV(e.target.value.replace(/[^\d.]/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      aria-label={label}
    />
  );
}

// ---------------------------------------------------------------- deals
function Deals({ initialCampaign }: { initialCampaign?: string }) {
  const st = useAppState();
  const snap = useSnapshot();
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [campaign, setCampaign] = useState(initialCampaign ?? '');
  const [owner, setOwner] = useState('');
  const [adding, setAdding] = useState(false);
  const rows = snap.opps
    .filter((o) => !q || o.brandName.toLowerCase().includes(q.toLowerCase()) || o.id.toLowerCase() === q.toLowerCase())
    .filter((o) => !stage || (stage === 'open' ? o.isOpen : stage === 'stalled' ? o.isOpen && o.daysInStage > st.plan.assumptions.stallDays : o.stage === stage))
    .filter((o) => !campaign || o.campaignId === campaign)
    .filter((o) => !owner || o.ownerId === owner)
    .sort((a, b) => Number(b.isOpen) - Number(a.isOpen) || b.proposedValue - a.proposedValue);
  return (
    <>
      <div className="filters">
        <input className="input" placeholder="Search by brand or deal ID" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 200 }} aria-label="Search deals" />
        <select value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Stage">
          <option value="">All stages</option>
          <option value="open">Open</option>
          <option value="stalled">Stalled</option>
          {ALL_STAGES.map((s) => (
            <option key={s} value={s}>
              {STAGE_LABEL[s]}
            </option>
          ))}
        </select>
        <select value={campaign} onChange={(e) => setCampaign(e.target.value)} aria-label="Campaign">
          <option value="">All campaigns</option>
          {snap.campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
          <option value="">All owners</option>
          {st.plan.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <span className="small muted">
          {rows.length} deals are shown, and each edit is saved as a new history entry dated {fmtDate(st.settings.asOf, true)}.
        </span>
        <span className="spacer" />
        <button className="btn sm primary" onClick={() => setAdding(true)}>
          New opportunity
        </button>
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th style={{ minWidth: 190 }}>Brand</th>
              <th style={{ minWidth: 150 }}>Campaign</th>
              <th>Owner</th>
              <th>Stage</th>
              <th className="n">Days</th>
              <th className="n">Value ₹</th>
              <th className="n">Confirmed</th>
              <th className="n">Expected cash before festival</th>
              <th>Invoices</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => {
              const trs = snap.tranches.filter((t) => t.oppId === o.id);
              const exp = oppExpectation(o, snap).preFestCash;
              return (
                <tr key={o.id}>
                  <td>
                    <div className="cell-name">
                      {o.brandName} {o.origin !== 'source' && <Prov kind="simulated" />}
                    </div>
                    <div className="cell-sub">
                      {o.id} · {o.supportType === 'cash' ? 'cash' : 'in-kind'} · {o.industry}
                      {o.laterVersionsHidden ? ` · ${o.laterVersionsHidden} later version(s) hidden` : ''}
                    </div>
                  </td>
                  <td className="small">{snap.campaignById.get(o.campaignId)?.name}</td>
                  <td>
                    <OwnerSelect
                      value={o.ownerId}
                      label={`Owner of ${o.brandName}`}
                      onChange={(v) => act(() => store.dispatch({ type: 'update_opportunity', oppId: o.id, changes: { ownerId: v } }))}
                    />
                  </td>
                  <td>
                    <select
                      className="input cell"
                      value={o.stage}
                      onChange={(e) => act(() => store.dispatch({ type: 'update_opportunity', oppId: o.id, changes: { stage: e.target.value as Stage } }))}
                      aria-label={`Stage of ${o.brandName}`}
                      style={{ color: o.isWon ? 'var(--good)' : o.isClosedLost ? 'var(--bad)' : undefined, fontWeight: 550 }}
                    >
                      {ALL_STAGES.map((s) => (
                        <option key={s} value={s}>
                          {STAGE_LABEL[s]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={`n ${o.isOpen && o.daysInStage > st.plan.assumptions.stallDays ? 'bad' : ''}`}>{Math.floor(o.daysInStage)}</td>
                  <td className="n">
                    <MoneyCell value={o.proposedValue} label={`Value of ${o.brandName}`} onCommit={(v) => act(() => store.dispatch({ type: 'update_opportunity', oppId: o.id, changes: { proposedValue: v } }))} />
                  </td>
                  <td className="n">{o.confirmedValue ? inrC(o.confirmedValue) : '—'}</td>
                  <td className="n">{exp ? inrC(exp) : '—'}</td>
                  <td className="small">
                    {trs.length
                      ? trs.map((t) => (
                          <span key={t.id} style={{ marginRight: 4 }}>
                            <StatusPill s={t.status} />
                          </span>
                        ))
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {adding && <NewOpportunity onClose={() => setAdding(false)} />}
    </>
  );
}

function NewOpportunity({ onClose }: { onClose: () => void }) {
  const st = useAppState();
  const snap = useSnapshot();
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [brandId, setBrandId] = useState(snap.brands.find((b) => !snap.opps.some((o) => o.brandId === b.id && o.isOpen))?.id ?? '');
  const [newBrand, setNewBrand] = useState({ name: '', industry: INDUSTRIES[0] });
  const [form, setForm] = useState({ campaignId: 'SC02', supportType: 'cash' as 'cash' | 'in_kind', proposedValue: 100000, ownerId: 'T01', stage: 'prospecting' as Stage });
  const submit = () => {
    const ok = act(() =>
      store.dispatch({
        type: 'create_opportunity',
        brandId: mode === 'existing' ? brandId : undefined,
        newBrand: mode === 'new' ? newBrand : undefined,
        ...form,
      }),
    );
    if (ok) onClose();
  };
  return (
    <Modal
      title="New opportunity"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={submit} disabled={mode === 'new' ? !newBrand.name.trim() : !brandId}>
            Create
          </button>
        </>
      }
    >
      <div className="row" style={{ marginBottom: 12 }}>
        <button className={`chip ${mode === 'existing' ? 'on' : ''}`} onClick={() => setMode('existing')}>
          Existing brand
        </button>
        <button className={`chip ${mode === 'new' ? 'on' : ''}`} onClick={() => setMode('new')}>
          New brand
        </button>
      </div>
      <div className="form-grid">
        {mode === 'existing' ? (
          <label className="field full">
            <span>Brand</span>
            <select className="input" value={brandId} onChange={(e) => setBrandId(e.target.value)}>
              {[...snap.brands]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {b.industry} · {b.qualStatus}
                  </option>
                ))}
            </select>
          </label>
        ) : (
          <>
            <label className="field">
              <span>Brand name</span>
              <input className="input" value={newBrand.name} onChange={(e) => setNewBrand({ ...newBrand, name: e.target.value })} />
            </label>
            <label className="field">
              <span>Industry</span>
              <select className="input" value={newBrand.industry} onChange={(e) => setNewBrand({ ...newBrand, industry: e.target.value })}>
                {INDUSTRIES.map((i) => (
                  <option key={i}>{i}</option>
                ))}
              </select>
            </label>
          </>
        )}
        <label className="field">
          <span>Campaign</span>
          <select className="input" value={form.campaignId} onChange={(e) => setForm({ ...form, campaignId: e.target.value })}>
            {snap.campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Owner</span>
          <OwnerSelect value={form.ownerId} onChange={(v) => setForm({ ...form, ownerId: v })} label="Owner" />
        </label>
        <label className="field">
          <span>Support type</span>
          <select className="input" value={form.supportType} onChange={(e) => setForm({ ...form, supportType: e.target.value as 'cash' | 'in_kind' })}>
            <option value="cash">Cash</option>
            <option value="in_kind">In-kind</option>
          </select>
        </label>
        <label className="field">
          <span>Proposed value ₹</span>
          <input className="input num" type="number" step={5000} value={form.proposedValue} onChange={(e) => setForm({ ...form, proposedValue: Number(e.target.value) })} />
        </label>
        <label className="field">
          <span>Stage</span>
          <select className="input" value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value as Stage })}>
            {ALL_STAGES.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <div className="field full">
          <span className="muted">
            The opportunity is recorded on {fmtDate(st.settings.asOf, true)}, and a confirmed cash deal automatically gets a 50% advance and 50% balance invoice plan.
          </span>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- collections
function Collections() {
  const st = useAppState();
  const snap = useSnapshot();
  const [status, setStatus] = useState('open');
  const [adding, setAdding] = useState(false);
  const rows = snap.tranches
    .filter((t) => !status || (status === 'open' ? ['invoiced', 'overdue', 'scheduled'].includes(t.status) : t.status === status))
    .sort((a, b) => (a.status === 'overdue' ? -1 : 0) - (b.status === 'overdue' ? -1 : 0) || a.dueAt.localeCompare(b.dueAt));
  const counts = snap.tranches.reduce<Record<string, number>>((acc, t) => ((acc[t.status] = (acc[t.status] ?? 0) + 1), acc), {});
  return (
    <>
      <div className="filters">
        {['open', 'overdue', 'invoiced', 'scheduled', 'received', 'void', ''].map((s) => (
          <button key={s} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
            {s ? s.charAt(0).toUpperCase() + s.slice(1) : 'All'} {s && s !== 'open' ? <span className="mono">{counts[s] ?? 0}</span> : null}
          </button>
        ))}
        <span className="small muted">
          Payments are <Prov kind="simulated" />, received amounts are net of {st.plan.assumptions.tdsRate * 100}% TDS, and Mark received records the payment on the selected date.
        </span>
        <span className="spacer" />
        <button className="btn sm" onClick={() => setAdding(true)}>
          Add invoice
        </button>
      </div>
      {rows.length ? (
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th style={{ minWidth: 170 }}>Brand</th>
                <th>Invoice</th>
                <th className="n">Amount</th>
                <th>Invoiced</th>
                <th>Due</th>
                <th>Status</th>
                <th className="n">Received (net)</th>
                <th>Owner</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td>
                    <div className="cell-name">{t.brandName}</div>
                    <div className="cell-sub">
                      {t.oppId} · {t.id}
                    </div>
                  </td>
                  <td>{t.label}</td>
                  <td className="n">{inr(t.amount)}</td>
                  <td className="small mono">{fmtDate(t.invoicedAt)}</td>
                  <td>
                    {t.status === 'received' || t.status === 'void' ? (
                      <span className="small mono">{fmtDate(t.dueAt)}</span>
                    ) : (
                      <input
                        type="date"
                        className="input cell mono"
                        value={t.dueAt}
                        onChange={(e) => e.target.value && act(() => store.dispatch({ type: 'update_tranche', trancheId: t.id, changes: { dueAt: e.target.value } }))}
                        aria-label={`Due date ${t.id}`}
                      />
                    )}
                    {!t.dueBeforeFest && t.status !== 'received' && t.status !== 'void' && <div className="tiny warn">Due after the festival opens</div>}
                  </td>
                  <td>
                    <StatusPill s={t.status} />
                    {t.daysOverdue > 0 && <span className="tiny bad mono"> {t.daysOverdue}d</span>}
                  </td>
                  <td className="n">{t.receivedAmount ? `${inr(t.receivedAmount)} · ${fmtDate(t.receivedAt)}` : '—'}</td>
                  <td className="small">{personName(st, t.ownerId)}</td>
                  <td className="right">
                    {t.status === 'received' ? (
                      <button className="btn sm ghost" onClick={() => act(() => store.dispatch({ type: 'undo_payment', trancheId: t.id }))}>
                        Undo
                      </button>
                    ) : t.status !== 'void' && t.status !== 'scheduled' ? (
                      <button className="btn sm" onClick={() => act(() => store.dispatch({ type: 'record_payment', trancheId: t.id, receivedDate: st.settings.asOf }))}>
                        Mark received
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>No invoices have this status.</Empty>
      )}
      {adding && <AddInvoice onClose={() => setAdding(false)} />}
    </>
  );
}

function AddInvoice({ onClose }: { onClose: () => void }) {
  const st = useAppState();
  const snap = useSnapshot();
  const opps = snap.opps.filter((o) => o.isWon && o.supportType === 'cash');
  const [f, setF] = useState({ oppId: opps[0]?.id ?? '', label: 'Milestone' as 'Advance' | 'Balance' | 'Full' | 'Milestone', amount: 25000, invoicedDate: st.settings.asOf, dueAt: addDays(st.settings.asOf, 10) });
  return (
    <Modal
      title="Add invoice"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!f.oppId} onClick={() => act(() => store.dispatch({ type: 'add_tranche', ...f })) && onClose()}>
            Add
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field full">
          <span>Confirmed cash deal</span>
          <select className="input" value={f.oppId} onChange={(e) => setF({ ...f, oppId: e.target.value })}>
            {opps.map((o) => (
              <option key={o.id} value={o.id}>
                {o.brandName} · {inrC(o.confirmedValue)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Label</span>
          <select className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value as typeof f.label })}>
            {['Advance', 'Balance', 'Full', 'Milestone'].map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Amount ₹</span>
          <input className="input num" type="number" value={f.amount} onChange={(e) => setF({ ...f, amount: Number(e.target.value) })} />
        </label>
        <label className="field">
          <span>Invoiced</span>
          <input className="input" type="date" value={f.invoicedDate} onChange={(e) => setF({ ...f, invoicedDate: e.target.value })} />
        </label>
        <label className="field">
          <span>Due</span>
          <input className="input" type="date" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} />
        </label>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- tasks
const COLS: { id: TaskStatus; label: string }[] = [
  { id: 'todo', label: 'To do' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'done', label: 'Done' },
];

function TaskForm({ task, onClose }: { task?: Task; onClose: () => void }) {
  const st = useAppState();
  const snap = useSnapshot();
  const [f, setF] = useState({
    title: task?.title ?? '',
    ownerId: task?.ownerId ?? 'T01',
    dueAt: task?.dueAt ?? addDays(st.settings.asOf, 2),
    priority: task?.priority ?? ('medium' as Task['priority']),
    status: task?.status ?? ('todo' as TaskStatus),
    linked: task?.linked ? `${task.linked.type}:${task.linked.id}` : '',
    detail: task?.detail ?? '',
  });
  const save = () => {
    const [lt, lid] = f.linked.split(':');
    const linked = lt && lid ? { type: lt as 'opportunity' | 'campaign', id: lid } : null;
    const ok = act(() => {
      if (task) store.dispatch({ type: 'update_task', taskId: task.id, changes: { title: f.title, ownerId: f.ownerId, dueAt: f.dueAt, priority: f.priority, status: f.status } });
      else store.dispatch({ type: 'create_task', title: f.title, ownerId: f.ownerId, dueAt: f.dueAt, priority: f.priority, linked, detail: f.detail });
    });
    if (ok) onClose();
  };
  return (
    <Modal
      title={task ? `Edit ${task.id}` : 'New task'}
      onClose={onClose}
      footer={
        <>
          {task && (
            <button className="btn danger" onClick={() => act(() => store.dispatch({ type: 'delete_task', taskId: task.id })) && onClose()}>
              Delete
            </button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save} disabled={!f.title.trim()}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field full">
          <span>Title</span>
          <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus />
        </label>
        <label className="field">
          <span>Owner</span>
          <OwnerSelect value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} label="Owner" />
        </label>
        <label className="field">
          <span>Due</span>
          <input className="input" type="date" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} />
        </label>
        <label className="field">
          <span>Priority</span>
          <select className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Task['priority'] })}>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </label>
        {task ? (
          <label className="field">
            <span>Status</span>
            <select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as TaskStatus })}>
              {COLS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="field">
            <span>Linked to</span>
            <select className="input" value={f.linked} onChange={(e) => setF({ ...f, linked: e.target.value })}>
              <option value="">Nothing</option>
              <optgroup label="Campaigns">
                {snap.campaigns.map((c) => (
                  <option key={c.id} value={`campaign:${c.id}`}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Open deals">
                {snap.opps
                  .filter((o) => o.isOpen || o.isWon)
                  .map((o) => (
                    <option key={o.id} value={`opportunity:${o.id}`}>
                      {o.brandName} ({o.id})
                    </option>
                  ))}
              </optgroup>
            </select>
          </label>
        )}
        {!task && (
          <label className="field full">
            <span>Detail</span>
            <textarea className="input" rows={2} value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} />
          </label>
        )}
      </div>
    </Modal>
  );
}

function Tasks() {
  const st = useAppState();
  const [owner, setOwner] = useState('');
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const op = st.settings.asOf;
  const tasks = st.plan.tasks.filter((t) => !owner || t.ownerId === owner);
  const linkLabel = (t: Task) => {
    if (!t.linked) return null;
    if (t.linked.type === 'campaign') return st.source.campaigns.find((c) => c.sponsor_campaign_id === t.linked!.id)?.campaign_name;
    if (t.linked.type === 'opportunity') return st.source.opportunities.find((o) => o.opportunity_id === t.linked!.id)?.brand_name;
    if (t.linked.type === 'strategy') return st.plan.strategies.find((s) => s.id === t.linked!.id)?.name;
    return t.linked.id;
  };
  return (
    <>
      <div className="filters">
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
          <option value="">Everyone</option>
          {st.plan.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <span className="small muted">
          {tasks.filter((t) => t.status !== 'done' && t.dueAt < op).length} tasks are past their due date as of {fmtDate(op, true)}.
        </span>
        <span className="spacer" />
        <button className="btn sm primary" onClick={() => setEditing('new')}>
          New task
        </button>
      </div>
      <div className="board">
        {COLS.map((c) => {
          const list = tasks.filter((t) => t.status === c.id).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
          return (
            <div key={c.id}>
              <div className="col-head">
                <span>{c.label}</span>
                <span className="mono">{list.length}</span>
              </div>
              {list.map((t) => {
                const overdue = t.status !== 'done' && t.dueAt < op;
                return (
                  <div key={t.id} className={`card ${overdue ? 'overdue' : ''}`}>
                    <div className="title">{t.title}</div>
                    <div className="meta">
                      <span>{personName(st, t.ownerId)}</span>
                      <span className={`mono ${overdue ? 'bad' : ''}`}>due {fmtDate(t.dueAt)}</span>
                      <span className={`pill ${t.priority === 'high' ? 'bad' : t.priority === 'medium' ? 'warn' : 'neutral'}`}>{t.priority}</span>
                    </div>
                    {linkLabel(t) && <div className="meta" style={{ marginTop: 4 }}>↳ {linkLabel(t)}</div>}
                    <div className="row" style={{ marginTop: 8 }}>
                      <select
                        className="input cell"
                        value={t.status}
                        onChange={(e) => act(() => store.dispatch({ type: 'update_task', taskId: t.id, changes: { status: e.target.value as TaskStatus } }))}
                        aria-label={`Status of ${t.title}`}
                      >
                        {COLS.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                      <span className="tiny muted">{t.createdBy === 'copilot' ? 'Created by the analyst' : t.createdBy === 'decision_queue' ? 'Created from the decision queue' : t.createdBy === 'user' ? 'Created by you' : t.id}</span>
                      <span className="spacer" />
                      <button className="btn sm ghost" onClick={() => setEditing(t)}>
                        Edit
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {editing && <TaskForm task={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- campaigns
function Campaigns({ highlight }: { highlight?: string }) {
  const st = useAppState();
  const snap = useSnapshot();
  const [adding, setAdding] = useState(false);
  const statuses: ExecStatus[] = ['planned', 'active', 'scale', 'iterate', 'paused', 'stop'];
  return (
    <>
      <div className="filters">
        <span className="small muted">
          Campaign names and owners come from the dataset, while strategy, budget, spend, status and targets are <Prov kind="simulated" /> planning fields.
        </span>
        <span className="spacer" />
        <button className="btn sm primary" onClick={() => setAdding(true)}>
          New campaign
        </button>
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th style={{ minWidth: 190 }}>Campaign</th>
              <th>Strategy</th>
              <th>Owner</th>
              <th>Status</th>
              <th>Priority</th>
              <th className="n">Budget ₹</th>
              <th className="n">Committed spend ₹</th>
              <th className="n">Cash target ₹</th>
              <th>Window</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {snap.campaigns.map((c) => {
              const p = c.plan;
              if (!p) return null;
              return (
                <tr key={c.id} style={highlight === c.id ? { outline: '2px solid var(--accent)', outlineOffset: -2 } : undefined}>
                  <td>
                    <div className="cell-name">
                      {c.name} {c.origin !== 'source' && <Prov kind="simulated" />}
                    </div>
                    <div className="cell-sub">
                      {c.id} · {c.channel}
                    </div>
                  </td>
                  <td>
                    <select className="input cell" value={p.strategyId} onChange={(e) => act(() => store.dispatch({ type: 'edit_campaign', campaignId: c.id, changes: { strategyId: e.target.value as StrategyId } }))} aria-label="Strategy">
                      {st.plan.strategies.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.id} {s.short}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <OwnerSelect value={c.ownerId} label="Owner" onChange={(v) => act(() => store.dispatch({ type: 'update_campaign', campaignId: c.id, changes: { ownerId: v } }))} />
                  </td>
                  <td>
                    <select className="input cell" value={p.status} onChange={(e) => act(() => store.dispatch({ type: 'update_campaign', campaignId: c.id, changes: { status: e.target.value as ExecStatus } }))} aria-label="Status">
                      {statuses.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select className="input cell" value={p.priority} onChange={(e) => act(() => store.dispatch({ type: 'update_campaign', campaignId: c.id, changes: { priority: e.target.value as 'P1' } }))} aria-label="Priority">
                      {['P1', 'P2', 'P3'].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td className="n">
                    <MoneyCell value={p.budget} label="Budget" onCommit={(v) => act(() => store.dispatch({ type: 'update_campaign', campaignId: c.id, changes: { budget: v } }))} />
                  </td>
                  <td className="n">
                    <MoneyCell value={p.committedSpend} label="Committed spend" onCommit={(v) => act(() => store.dispatch({ type: 'edit_campaign', campaignId: c.id, changes: { committedSpend: v } }))} />
                  </td>
                  <td className="n">
                    <MoneyCell value={p.cashTarget} label="Cash target" onCommit={(v) => act(() => store.dispatch({ type: 'edit_campaign', campaignId: c.id, changes: { cashTarget: v } }))} />
                  </td>
                  <td className="small mono nowrap">
                    {fmtDate(c.plannedStart)} – {fmtDate(c.plannedEnd)}
                  </td>
                  <td className="right">
                    {c.origin === 'user' || c.origin === 'copilot' ? (
                      <button className="btn sm ghost danger" onClick={() => act(() => store.dispatch({ type: 'delete_campaign', campaignId: c.id }))}>
                        Delete
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {adding && <NewCampaign onClose={() => setAdding(false)} />}
    </>
  );
}

function NewCampaign({ onClose }: { onClose: () => void }) {
  const st = useAppState();
  const [f, setF] = useState({ name: '', channel: 'introduction', ownerId: 'T01', strategyId: 'S1' as StrategyId, budget: 20000, cashTarget: 200000, plannedStart: st.settings.asOf, plannedEnd: '2025-04-10', objective: '' });
  return (
    <Modal
      title="New campaign"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!f.name.trim()} onClick={() => act(() => store.dispatch({ type: 'create_campaign', ...f, status: 'active' })) && onClose()}>
            Create
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field full">
          <span>Name</span>
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
        </label>
        <label className="field">
          <span>Strategy</span>
          <select className="input" value={f.strategyId} onChange={(e) => setF({ ...f, strategyId: e.target.value as StrategyId })}>
            {st.plan.strategies.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Channel</span>
          <select className="input" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>
            {['introduction', 'web_inbound', 'email', 'linkedin', 'event', 'anchor', 'collections'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Owner</span>
          <OwnerSelect value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} label="Owner" />
        </label>
        <label className="field">
          <span>Budget ₹</span>
          <input className="input num" type="number" value={f.budget} onChange={(e) => setF({ ...f, budget: Number(e.target.value) })} />
        </label>
        <label className="field">
          <span>Cash target before the festival (₹)</span>
          <input className="input num" type="number" value={f.cashTarget} onChange={(e) => setF({ ...f, cashTarget: Number(e.target.value) })} />
        </label>
        <label className="field">
          <span>Start</span>
          <input className="input" type="date" value={f.plannedStart} onChange={(e) => setF({ ...f, plannedStart: e.target.value })} />
        </label>
        <label className="field">
          <span>End</span>
          <input className="input" type="date" value={f.plannedEnd} onChange={(e) => setF({ ...f, plannedEnd: e.target.value })} />
        </label>
        <label className="field full">
          <span>Objective</span>
          <input className="input" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} />
        </label>
      </div>
    </Modal>
  );
}

function Log() {
  const st = useAppState();
  if (!st.audit.length) return <Empty>No changes have been made yet, and every edit from you, the decision queue or the analyst will be listed here.</Empty>;
  return (
    <div className="table-wrap">
      <table className="t">
        <thead>
          <tr>
            <th>Time</th>
            <th>Made by</th>
            <th>Action</th>
            <th>Change</th>
          </tr>
        </thead>
        <tbody>
          {st.audit.map((a) => (
            <tr key={a.id}>
              <td className="small mono nowrap">{a.at.replace('T', ' ').slice(0, 19)}</td>
              <td>
                <span className={`pill ${a.actor === 'copilot' ? 'accent' : a.actor === 'decision_queue' ? 'warn' : 'neutral'}`}>{a.actor === 'copilot' ? 'Analyst' : a.actor === 'decision_queue' ? 'Decision queue' : a.actor === 'user' ? 'You' : 'System'}</span>
              </td>
              <td className="small mono">{a.action}</td>
              <td className="small">{a.summary}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Execute() {
  const st = useAppState();
  const snap = useSnapshot();
  const { params, go } = useUi();
  const tab = (params.tab as Tab) ?? 'deals';
  const counts = useMemo(
    () => ({
      deals: snap.opps.filter((o) => o.isOpen).length,
      collections: snap.tranches.filter((t) => t.status === 'overdue').length,
      tasks: st.plan.tasks.filter((t) => t.status !== 'done').length,
      campaigns: snap.campaigns.length,
      log: st.audit.length,
    }),
    [snap, st],
  );
  const tabs: { id: Tab; label: string; hint: string }[] = [
    { id: 'deals', label: 'Deals', hint: 'open' },
    { id: 'collections', label: 'Collections', hint: 'overdue' },
    { id: 'tasks', label: 'Tasks', hint: 'open' },
    { id: 'campaigns', label: 'Campaigns', hint: '' },
    { id: 'log', label: 'Change log', hint: '' },
  ];
  return (
    <>
      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => go('execute', { tab: t.id })}>
            {t.label}
            <span className="n" title={t.hint}>
              {counts[t.id]}
            </span>
          </button>
        ))}
      </div>
      {tab === 'deals' && <Deals key={params.campaign ?? ''} initialCampaign={params.campaign} />}
      {tab === 'collections' && <Collections />}
      {tab === 'tasks' && <Tasks />}
      {tab === 'campaigns' && <Campaigns highlight={params.edit} />}
      {tab === 'log' && <Log />}
    </>
  );
}
