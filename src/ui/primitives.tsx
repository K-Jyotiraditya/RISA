import { useEffect, useState, type ReactNode } from 'react';
import type { Verdict } from '../engine/metrics';
import { store, type ChangeEvent } from '../store/store';
import { kpiDelta } from '../copilot/tools';

export function Prov({ kind }: { kind: 'dataset' | 'simulated' | 'assumption' | 'derived' }) {
  const map = {
    dataset: ['Dataset', '', 'This figure is recorded in the provided sponsor dataset.'],
    simulated: ['Simulated', 'sim', 'This figure is simulated because the dataset has no payment, budget or spend records.'],
    assumption: ['Assumption', 'asm', 'This figure is a planning assumption, such as a model parameter, target or threshold.'],
    derived: ['Derived', 'asm', 'This figure is calculated from dataset values and planning assumptions.'],
  } as const;
  const [label, cls, title] = map[kind];
  return (
    <span className={`tag ${cls}`} title={title}>
      {label}
    </span>
  );
}

const VERDICT_STYLE: Record<Verdict, [string, string]> = {
  scale: ['good', 'Scale'],
  on_track: ['good', 'On track'],
  iterate: ['warn', 'Iterate'],
  hold: ['neutral', 'Hold'],
  stop: ['bad', 'Stop'],
  escalate: ['bad', 'Escalate'],
};

export function VerdictPill({ v, title }: { v: Verdict; title?: string }) {
  const [cls, label] = VERDICT_STYLE[v];
  return (
    <span className={`pill ${cls}`} title={title}>
      {label}
    </span>
  );
}

export function StatusPill({ s }: { s: string | null }) {
  if (!s) return <span className="muted">—</span>;
  const cls = s === 'scale' || s === 'received' || s === 'done' || s === 'partner_confirmed' ? 'good' : s === 'stop' || s === 'paused' || s === 'overdue' || s === 'lost' || s === 'blocked' ? 'bad' : s === 'iterate' || s === 'in_progress' || s === 'negotiating' ? 'warn' : s === 'active' || s === 'invoiced' ? 'accent' : 'neutral';
  const label = s.replace('_', ' ').replace('partner confirmed', 'confirmed');
  return <span className={`pill ${cls}`}>{label.charAt(0).toUpperCase() + label.slice(1)}</span>;
}

export function Section({ title, note, right, children }: { title?: string; note?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      {(title || right) && (
        <div className="section-head">
          {title && <div className="section-title">{title}</div>}
          {note && <div className="section-note">{note}</div>}
          <div className="spacer" />
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <h3>{title}</h3>
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Global toast that shows the summary and KPI deltas of every committed change. */
export function ChangeToast() {
  const [ev, setEv] = useState<ChangeEvent | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const off = store.onChange((e) => {
      setErr(null);
      setEv(e);
    });
    const onErr = (e: Event) => setErr((e as CustomEvent<string>).detail);
    window.addEventListener('scc-error', onErr);
    return () => {
      off();
      window.removeEventListener('scc-error', onErr);
    };
  }, []);
  useEffect(() => {
    if (!ev && !err) return;
    const t = setTimeout(() => {
      setEv(null);
      setErr(null);
    }, 6500);
    return () => clearTimeout(t);
  }, [ev, err]);
  if (err)
    return (
      <div className="toast error" role="alert">
        {err}
      </div>
    );
  if (!ev) return null;
  const d = kpiDelta(ev.before, ev.after);
  return (
    <div className="toast" role="status">
      <div>{ev.result.summary}</div>
      {d.length > 0 && (
        <div className="delta">
          {d.map((x) => (
            <div key={x.label}>
              {x.label}: {x.before} → {x.after}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function reportError(e: unknown) {
  window.dispatchEvent(new CustomEvent('scc-error', { detail: e instanceof Error ? e.message : String(e) }));
}

/** Run a store mutation and surface validation errors in the toast. */
export function act(fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch (e) {
    reportError(e);
    return false;
  }
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="muted small" style={{ padding: '18px 4px' }}>{children}</div>;
}
