import { useMemo } from 'react';
import { useSnapshot } from '../store/store';
import { kpis, type Kpis } from '../engine/metrics';
import { inrC, pct } from '../engine/format';
import { Prov } from './primitives';
import { useUi } from '../App';

function Delta({ now, was }: { now: number; was: number }) {
  const d = now - was;
  if (Math.round(d) === 0) return null;
  return (
    <span className={`kpi-delta ${d > 0 ? 'good' : 'bad'}`} title="Difference from the original, unedited data.">
      {d > 0 ? '+' : '−'}
      {inrC(Math.abs(d))}
    </span>
  );
}

function Card({ label, kind, value, delta, sub, children }: { label: string; kind: 'dataset' | 'simulated' | 'assumption' | 'derived'; value: string; delta?: React.ReactNode; sub: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="metric-card">
      <div className="metric-label">
        <span>{label}</span>
        <Prov kind={kind} />
      </div>
      <div className="metric-value">
        {value}
        {delta}
      </div>
      <div className="metric-sub">{sub}</div>
      {children}
    </div>
  );
}

/** Four headline figures shown at the top of every workspace. */
export function SummaryBar() {
  const snap = useSnapshot();
  const baseSnap = useSnapshot(undefined, 'baseline');
  const { compare } = useUi();
  const k: Kpis = useMemo(() => kpis(snap), [snap]);
  const kb: Kpis | undefined = useMemo(() => (compare ? kpis(baseSnap) : undefined), [compare, baseSnap]);
  const scale = Math.max(k.targetStretch, k.projected.total, k.cashPreFest) * 1.04;
  const w = (v: number) => `${Math.min(100, (v / scale) * 100)}%`;
  const gap = k.gapToBase;
  return (
    <section className="summary-wrap" aria-label="Key figures">
      <div className="summary">
        <Card
          label="Cash collected before the festival"
          kind="simulated"
          value={inrC(k.cashPreFest)}
          delta={kb && <Delta now={k.cashPreFest} was={kb.cashPreFest} />}
          sub={`${pct(k.progressBase)} of the ${inrC(k.targetBase)} base target`}
        >
          <div className="bullet" role="img" aria-label={`Collected ${inrC(k.cashPreFest)}, projected ${inrC(k.projected.total)}, base target ${inrC(k.targetBase)}, stretch target ${inrC(k.targetStretch)}`}>
            <div className="fill proj" style={{ width: w(k.projected.total) }} />
            <div className="fill" style={{ width: w(k.cashPreFest) }} />
            <div className="tick" style={{ left: w(k.targetBase) }} title={`Base target ${inrC(k.targetBase)}`} />
            <div className="tick stretch" style={{ left: w(k.targetStretch) }} title={`Stretch target ${inrC(k.targetStretch)}`} />
          </div>
          <div className="bullet-legend">
            <span>
              <i style={{ background: 'var(--accent)' }} />
              Collected
            </span>
            <span>
              <i style={{ background: 'var(--accent-soft)' }} />
              Projected
            </span>
            <span>
              <i style={{ background: 'var(--ink)', width: 2 }} />
              Base {inrC(k.targetBase)}
            </span>
            <span>
              <i style={{ background: 'var(--ink-4)', width: 2 }} />
              Stretch {inrC(k.targetStretch)}
            </span>
          </div>
        </Card>
        <Card
          label="Projected cash before the festival"
          kind="derived"
          value={inrC(k.projected.total)}
          delta={kb && <Delta now={k.projected.total} was={kb.projected.total} />}
          sub={
            <span className={gap < 0 ? 'bad' : 'good'}>
              {inrC(Math.abs(gap))} {gap < 0 ? 'below' : 'above'} the base target
            </span>
          }
        />
        <Card
          label="Contracted cash"
          kind="dataset"
          value={inrC(k.contractedCash)}
          delta={kb && <Delta now={k.contractedCash} was={kb.contractedCash} />}
          sub={`${k.signedCashCount} cash deals, plus ${inrC(k.contractedInKind)} in-kind`}
        />
        <Card
          label="Overdue invoices"
          kind="simulated"
          value={inrC(k.overdueAmount)}
          delta={kb && <Delta now={k.overdueAmount} was={kb.overdueAmount} />}
          sub={`${k.overdueCount} invoice${k.overdueCount === 1 ? '' : 's'} past the due date`}
        />
      </div>
      <p className="legend-note">
        Each figure is labelled as <Prov kind="dataset" /> when it is recorded in the provided data, <Prov kind="simulated" /> when it is generated because the data has no payments or spend, and <Prov kind="assumption" /> or <Prov kind="derived" /> when it depends on a planning input you can edit.
      </p>
    </section>
  );
}
