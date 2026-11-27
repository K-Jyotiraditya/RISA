import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react';
import { store, useAppState, useSnapshot } from './store/store';
import { fmtDateLong } from './engine/time';
import { decisionQueue } from './engine/metrics';
import { ChangeToast } from './ui/primitives';
import { CopilotPanel } from './copilot/CopilotPanel';
import Measure from './views/Measure';
import Diagnose from './views/Diagnose';
import Decide from './views/Decide';
import Execute from './views/Execute';

const Strategy = lazy(() => import('./views/Strategy'));
const DataView = lazy(() => import('./views/DataView'));

export type View = 'measure' | 'diagnose' | 'decide' | 'execute' | 'strategy' | 'data';

const NAV: { id: View; label: string; icon: string }[] = [
  { id: 'measure', label: 'Measure', icon: 'M3 3v18h18M7 15l4-4 3 3 5-6' },
  { id: 'diagnose', label: 'Diagnose', icon: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3' },
  { id: 'decide', label: 'Decide', icon: 'M12 3v18M5 8h14M5 16h14' },
  { id: 'execute', label: 'Execute', icon: 'M4 6h16M4 12h10M4 18h7M17 15l2 2 4-4' },
];
const NAV2: { id: View; label: string; icon: string }[] = [
  { id: 'strategy', label: 'Strategy · 3 slides', icon: 'M3 5h18v12H3zM8 21h8M12 17v4' },
  { id: 'data', label: 'Data & baseline', icon: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3' },
];

const PRESETS: { label: string; date: string; title: string }[] = [
  { label: 'Launch', date: '2025-01-15', title: 'Sponsor launch plan (records start)' },
  { label: 'T-6w', date: '2025-03-01', title: 'Six weeks out: anchor LOI gate' },
  { label: 'Revised plan', date: '2025-03-15', title: 'Targets revised to 55 qualified / 28 confirmed' },
  { label: 'T-14', date: '2025-03-29', title: 'Balance invoices go out' },
  { label: 'Fest eve', date: '2025-04-11', title: 'Last day pre-fest cash can move (default)' },
  { label: 'Latest', date: '2025-04-20', title: 'Last recorded day' },
];

interface UiCtx {
  view: View;
  go: (v: View, params?: Record<string, string>) => void;
  params: Record<string, string>;
  compare: boolean;
}
export const Ui = createContext<UiCtx>({ view: 'measure', go: () => {}, params: {}, compare: false });
export const useUi = () => useContext(Ui);

function parseHash(): { view: View; params: Record<string, string> } {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [v, q] = h.split('?');
  const view = (['measure', 'diagnose', 'decide', 'execute', 'strategy', 'data'].includes(v) ? v : 'measure') as View;
  return { view, params: Object.fromEntries(new URLSearchParams(q ?? '')) };
}

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

function readPref(k: string, d: boolean) {
  try {
    const v = localStorage.getItem(k);
    return v === null ? d : v === '1';
  } catch {
    return d;
  }
}
function writePref(k: string, v: boolean) {
  try {
    localStorage.setItem(k, v ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export default function App() {
  const st = useAppState();
  const snap = useSnapshot();
  const [{ view, params }, setRoute] = useState(parseHash);
  const [copilot, setCopilot] = useState(() => readPref('scc.copilot', true));
  const [compare, setCompare] = useState(false);
  const isPrint = params.print === '1';

  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = (v: View, p?: Record<string, string>) => {
    const q = p && Object.keys(p).length ? `?${new URLSearchParams(p).toString()}` : '';
    window.location.hash = `/${v}${q}`;
  };
  const toggleCopilot = () => {
    setCopilot((c) => {
      writePref('scc.copilot', !c);
      return !c;
    });
  };

  const queueCount = decisionQueue(snap).filter((q) => q.severity === 'high').length;
  const overdueTasks = st.plan.tasks.filter((t) => t.status !== 'done' && t.dueAt < st.settings.asOf).length;
  const d = snap.daysToFest;
  const tLabel = snap.isPostFest ? (snap.cutoff > snap.festEnd ? `Fest +${Math.floor((snap.cutoff - snap.festEnd) / 86_400_000) + 1}d` : 'Fest live') : d < 1 ? `T-${Math.ceil(d * 24)}h` : `T-${Math.ceil(d)}d`;
  const title = [...NAV, ...NAV2].find((n) => n.id === view)?.label.split(' ·')[0] ?? '';

  if (isPrint && view === 'strategy')
    return (
      <Suspense fallback={null}>
        <Strategy print />
      </Suspense>
    );

  return (
    <Ui.Provider value={{ view, go, params, compare }}>
      <div className={`shell ${copilot ? 'with-copilot' : ''}`}>
        <nav className="rail" aria-label="Workspaces">
          <div className="brand">
            <div className="brand-mark">₹</div>
            <div>
              <div className="brand-name">Sponsorship Command Center</div>
              <div className="brand-sub">CampusFest · Bengaluru</div>
            </div>
          </div>
          {NAV.map((n) => (
            <button key={n.id} className={`nav-item ${view === n.id ? 'active' : ''}`} onClick={() => go(n.id)}>
              <Icon d={n.icon} />
              {n.label}
              {n.id === 'decide' && queueCount > 0 && <span className="count" title="High-severity decisions">{queueCount}</span>}
              {n.id === 'execute' && overdueTasks > 0 && <span className="count" title="Overdue tasks">{overdueTasks}</span>}
            </button>
          ))}
          <div className="nav-sep" />
          {NAV2.map((n) => (
            <button key={n.id} className={`nav-item ${view === n.id ? 'active' : ''}`} onClick={() => go(n.id)}>
              <Icon d={n.icon} />
              {n.label}
            </button>
          ))}
          <div className="rail-foot">
            North star: sponsorship cash received before the fest opens {fmtDateLong('2025-04-12')}, 10:00 IST.
            <div style={{ marginTop: 8 }}>
              <span className="tag">data</span> dataset · <span className="tag sim">sim</span> simulated · <span className="tag asm">assump</span> assumption
            </div>
          </div>
        </nav>

        <main className="main">
          <header className="topbar">
            <div className="page-title">{title}</div>
            <div className="spacer" />
            <div className="asof" title="Operating date: every number is computed as of the end of this day (IST). Records after it are excluded.">
              <span className="small muted">As of</span>
              <input
                type="date"
                value={st.settings.asOf}
                min="2025-01-15"
                max="2025-04-20"
                onChange={(e) => e.target.value && store.setAsOf(e.target.value)}
                aria-label="Operating date"
              />
              <span className="row preset-chips" style={{ gap: 6 }}>
                {PRESETS.map((p) => (
                  <button key={p.date} className={`chip ${st.settings.asOf === p.date ? 'on' : ''}`} title={p.title} onClick={() => store.setAsOf(p.date)}>
                    {p.label}
                  </button>
                ))}
              </span>
              <select className="input cell preset-select" value={PRESETS.some((p) => p.date === st.settings.asOf) ? st.settings.asOf : ''} onChange={(e) => e.target.value && store.setAsOf(e.target.value)} aria-label="Jump to a milestone">
                <option value="">Jump to…</option>
                {PRESETS.map((p) => (
                  <option key={p.date} value={p.date}>
                    {p.label} · {p.date.slice(5)}
                  </option>
                ))}
              </select>
            </div>
            <span className={`tminus ${!snap.isPostFest && d <= 14 ? 'hot' : ''}`}>{tLabel}</span>
            <button className={`chip ${compare ? 'on' : ''}`} onClick={() => setCompare((c) => !c)} title="Show deltas of live data versus the original baseline">
              vs baseline
            </button>
            <button className={`btn sm ${copilot ? '' : 'primary'}`} onClick={toggleCopilot} aria-pressed={copilot}>
              {copilot ? 'Hide analyst' : 'Analyst'}
            </button>
          </header>
          <div className="content">
            {view === 'measure' && <Measure />}
            {view === 'diagnose' && <Diagnose />}
            {view === 'decide' && <Decide />}
            {view === 'execute' && <Execute />}
            <Suspense fallback={<div className="muted">Loading…</div>}>
              {view === 'strategy' && <Strategy />}
              {view === 'data' && <DataView />}
            </Suspense>
          </div>
        </main>
        {copilot && <CopilotPanel onClose={toggleCopilot} view={view} />}
      </div>
      <ChangeToast />
    </Ui.Provider>
  );
}
