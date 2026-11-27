import { useMemo, useState } from 'react';
import { useAppState, useSnapshot } from '../store/store';
import { inrC, STAGE_LABEL } from '../engine/format';
import { fmtDate, ms } from '../engine/time';

interface Item {
  at: string;
  kind: 'won' | 'lost' | 'stage' | 'payment' | 'new';
  text: string;
  amount?: number;
}

const DOT: Record<Item['kind'], string> = {
  won: 'var(--good)',
  lost: 'var(--bad)',
  stage: 'var(--ink-3)',
  payment: 'var(--accent)',
  new: 'var(--warn)',
};

/** Recent dated records up to the operating date, plus edits made in the app. */
export function ActivityLog() {
  const st = useAppState();
  const snap = useSnapshot();
  const [tab, setTab] = useState<'records' | 'edits'>('records');

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const o of snap.opps) {
      let prev: string | null = null;
      for (const v of o.versions) {
        if (v.stage !== prev) {
          if (prev === null) out.push({ at: v.at, kind: 'new', text: `New opportunity: ${o.brandName}`, amount: v.proposed });
          else if (v.stage === 'partner_confirmed') out.push({ at: v.at, kind: 'won', text: `${o.brandName} confirmed as a partner`, amount: v.confirmed });
          else if (v.stage === 'lost' || v.stage === 'withdrawn') out.push({ at: v.at, kind: 'lost', text: `${o.brandName} marked ${STAGE_LABEL[v.stage].toLowerCase()}`, amount: v.proposed });
          else out.push({ at: v.at, kind: 'stage', text: `${o.brandName} moved to ${STAGE_LABEL[v.stage].toLowerCase()}`, amount: v.proposed });
        }
        prev = v.stage;
      }
    }
    for (const t of snap.tranches) if (t.status === 'received' && t.receivedAt) out.push({ at: t.receivedAt, kind: 'payment', text: `Payment received from ${t.brandName} (${t.label.toLowerCase()})`, amount: t.receivedAmount ?? t.amount });
    return out.sort((a, b) => ms(b.at) - ms(a.at)).slice(0, 40);
  }, [snap]);

  return (
    <div className="widget span-rows-2">
      <div className="widget-head">
        <span className="widget-title">Recent activity</span>
        <div className="seg-toggle" role="tablist" aria-label="Activity source">
          <button role="tab" aria-selected={tab === 'records'} className={tab === 'records' ? 'on' : ''} onClick={() => setTab('records')}>
            Records
          </button>
          <button role="tab" aria-selected={tab === 'edits'} className={tab === 'edits' ? 'on' : ''} onClick={() => setTab('edits')}>
            Edits {st.audit.length ? `(${st.audit.length})` : ''}
          </button>
        </div>
      </div>
      {tab === 'records' ? (
        items.length ? (
          <ul className="activity">
            {items.map((it, i) => (
              <li key={i}>
                <span className="dot" style={{ background: DOT[it.kind] }} />
                <span className="activity-text">{it.text}</span>
                {it.amount ? <span className="activity-amt">{inrC(it.amount)}</span> : <span />}
                <span className="activity-date">{fmtDate(it.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">No deal or payment records exist on or before this date.</p>
        )
      ) : st.audit.length ? (
        <ul className="activity">
          {st.audit.slice(0, 40).map((a) => (
            <li key={a.id}>
              <span className="dot" style={{ background: a.actor === 'copilot' ? 'var(--accent)' : a.actor === 'decision_queue' ? 'var(--warn)' : 'var(--ink-3)' }} />
              <span className="activity-text">{a.summary}</span>
              <span />
              <span className="activity-date">{a.at.slice(11, 16)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">No edits have been made yet, and every change you or the analyst make will be listed here.</p>
      )}
    </div>
  );
}
