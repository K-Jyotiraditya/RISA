import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react';
import { store, useAppState, useSnapshot } from './store/store';
import { decisionQueue } from './engine/metrics';
import { ChangeToast } from './ui/primitives';
import { SummaryBar } from './ui/SummaryBar';
import { CopilotPanel } from './copilot/CopilotPanel';
import Measure from './views/Measure';
import Diagnose from './views/Diagnose';
import Decide from './views/Decide';
import Execute from './views/Execute';

const Strategy = lazy(() => import('./views/Strategy'));
const DataView = lazy(() => import('./views/DataView'));

export type View = 'measure' | 'diagnose' | 'decide' | 'execute' | 'strategy' | 'data';

const NAV: { id: View; label: string; title: string; icon: string }[] = [
  { id: 'measure', label: 'Measure', title: 'Measure performance', icon: 'M3 3v18h18M7 15l4-4 3 3 5-6' },
  { id: 'diagnose', label: 'Diagnose', title: 'Diagnose performance', icon: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3' },
  { id: 'decide', label: 'Decide', title: 'Support decisions', icon: 'M12 3v18M5 8h14M5 16h14' },
  { id: 'execute', label: 'Execute', title: 'Manage execution', icon: 'M4 6h16M4 12h10M4 18h7M17 15l2 2 4-4' },
];
const NAV2: { id: View; label: string; title: string; icon: string }[] = [
  { id: 'strategy', label: 'Strategy', title: 'Strategy slides', icon: 'M3 5h18v12H3zM8 21h8M12 17v4' },
  { id: 'data', label: 'Data', title: 'Data and baseline', icon: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3' },
];

const PRESETS: { label: string; date: string; title: string }[] = [
  { label: 'Campaign start', date: '2025-01-15', title: 'The first day with records (15 Jan 2025).' },
  { label: '6 weeks before', date: '2025-03-01', title: 'Six weeks before the festival, when the anchor sponsor deadline passes (1 Mar 2025).' },
  { label: 'Targets revised', date: '2025-03-15', title: 'The day the dataset targets changed to 55 qualified brands and 28 confirmed partnerships (15 Mar 2025).' },
  { label: '2 weeks before', date: '2025-03-29', title: 'Two weeks before the festival, when balance invoices are sent (29 Mar 2025).' },
  { label: 'Festival eve', date: '2025-04-11', title: 'The last day on which cash can still arrive before the festival opens (11 Apr 2025).' },
  { label: 'Last record', date: '2025-04-20', title: 'The last day covered by the dataset (20 Apr 2025).' },
];

function readTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem('scc.theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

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
  const [theme, setTheme] = useState(readTheme);
  const isPrint = params.print === '1';

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('scc.theme', theme);
    } catch {
      /* storage blocked: the theme still applies for this visit */
    }
  }, [theme]);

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
  const daysAfter = Math.floor((snap.cutoff - snap.festEnd) / 86_400_000) + 1;
  const tLabel = snap.isPostFest
    ? snap.cutoff > snap.festEnd
      ? `Festival ended ${daysAfter} day${daysAfter === 1 ? '' : 's'} ago`
      : 'Festival in progress'
    : d < 1
      ? `Festival opens in ${Math.ceil(d * 24)} hours`
      : `Festival opens in ${Math.ceil(d)} days`;
  const title = [...NAV, ...NAV2].find((n) => n.id === view)?.title ?? '';
  const withSummary = view === 'measure' || view === 'diagnose' || view === 'decide' || view === 'execute';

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
          <div className="brand" title="Sponsorship Command Center for CampusFest, Bengaluru">
            <div className="brand-mark" aria-label="Sponsorship Command Center">
              ₹
            </div>
          </div>
          {NAV.map((n) => (
            <button key={n.id} className={`nav-item ${view === n.id ? 'active' : ''}`} onClick={() => go(n.id)} title={n.title} aria-current={view === n.id ? 'page' : undefined}>
              <Icon d={n.icon} />
              {n.label}
              {n.id === 'decide' && queueCount > 0 && (
                <span className="count" title={`${queueCount} high-priority decisions are waiting.`}>
                  {queueCount}
                </span>
              )}
              {n.id === 'execute' && overdueTasks > 0 && (
                <span className="count" title={`${overdueTasks} tasks are past their due date.`}>
                  {overdueTasks}
                </span>
              )}
            </button>
          ))}
          <div className="nav-sep" />
          {NAV2.map((n) => (
            <button key={n.id} className={`nav-item ${view === n.id ? 'active' : ''}`} onClick={() => go(n.id)} title={n.title} aria-current={view === n.id ? 'page' : undefined}>
              <Icon d={n.icon} />
              {n.label}
            </button>
          ))}
          <div className="rail-foot">
            <button className="nav-item" onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} title={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'}>
              <Icon d={theme === 'dark' ? 'M12 3v2M12 19v2M5.6 5.6 7 7M17 17l1.4 1.4M3 12h2M19 12h2M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z' : 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'} />
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
        </nav>

        <main className="main">
          <header className="topbar">
            <div className="page-title">{title}</div>
            <div className="spacer" />
            <div className="asof" title="Every number is calculated as of the end of this day (IST), and records after it are excluded.">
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
                <option value="">Jump to a date</option>
                {PRESETS.map((p) => (
                  <option key={p.date} value={p.date}>
                    {p.label} ({Number(p.date.slice(8))} {['Jan', 'Feb', 'Mar', 'Apr'][Number(p.date.slice(5, 7)) - 1]})
                  </option>
                ))}
              </select>
            </div>
            <span className={`tminus ${!snap.isPostFest && d <= 14 ? 'hot' : ''}`}>{tLabel}</span>
            <button className={`chip ${compare ? 'on' : ''}`} onClick={() => setCompare((c) => !c)} aria-pressed={compare} title="Show how each figure differs from the original, unedited data.">
              Compare with baseline
            </button>
            <button className={`btn sm ${copilot ? '' : 'primary'}`} onClick={toggleCopilot} aria-pressed={copilot}>
              {copilot ? 'Hide analyst' : 'Show analyst'}
            </button>
          </header>
          <div className="content">
            {withSummary && <SummaryBar />}
            {view === 'measure' && <Measure />}
            {view === 'diagnose' && <Diagnose />}
            {view === 'decide' && <Decide />}
            {view === 'execute' && <Execute />}
            <Suspense fallback={<div className="muted">This page is loading.</div>}>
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
