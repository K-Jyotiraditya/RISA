import { useMemo, useSyncExternalStore } from 'react';
import raw from '../data/source.json';
import type { AppState, Origin, SourceData } from '../engine/types';
import { buildBaseline } from '../engine/enrichment';
import { buildSnapshot, type Snapshot } from '../engine/snapshot';
import { kpis, type Kpis } from '../engine/metrics';
import { applyAction, type Mutation, type MutationResult } from './mutations';
import { isIsoDate } from '../engine/time';

// ---------------------------------------------------------------------------
// Single source of truth. The immutable BASELINE (provided dataset + generated
// planning layer) is rebuilt from source.json on every load and never edited.
// LIVE state = baseline + every change, persisted to localStorage. Reset copies
// the baseline back; export/import move the live state as JSON.
// ---------------------------------------------------------------------------

const KEY = 'scc.live-state.v3';
const CANDIDATE = 'Shachi Agarwal';

type Listener = () => void;

function safeGet(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function safeSet(v: string): boolean {
  try {
    localStorage.setItem(KEY, v);
    return true;
  } catch {
    return false;
  }
}

export interface ChangeEvent {
  result: MutationResult;
  before: Kpis;
  after: Kpis;
}

class Store {
  baseline: AppState;
  state: AppState;
  persisted = true;
  private listeners = new Set<Listener>();
  private snapCache = new Map<string, Snapshot>();
  private changeListeners = new Set<(e: ChangeEvent) => void>();

  constructor() {
    this.baseline = Object.freeze(buildBaseline(raw as unknown as SourceData, CANDIDATE)) as AppState;
    const saved = safeGet();
    let state: AppState | null = null;
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as AppState;
        if (parsed.schemaVersion === this.baseline.schemaVersion && parsed.source && parsed.plan) state = parsed;
      } catch {
        state = null;
      }
    }
    // A saved state keeps its own copy of the name; unless someone typed one, use the current default.
    if (state && !state.settings.candidateNameEdited) state = { ...state, settings: { ...state.settings, candidateName: CANDIDATE } };
    this.state = state ?? structuredClone(this.baseline);
  }

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getState = () => this.state;

  onChange(l: (e: ChangeEvent) => void) {
    this.changeListeners.add(l);
    return () => this.changeListeners.delete(l);
  }

  private commit(next: AppState) {
    this.state = next;
    this.snapCache.clear();
    this.persisted = safeSet(JSON.stringify(next));
    this.listeners.forEach((l) => l());
  }

  snapshot(asOf = this.state.settings.asOf, which: 'live' | 'baseline' = 'live'): Snapshot {
    const st = which === 'live' ? this.state : this.baseline;
    const key = `${which}|${asOf}`;
    let s = this.snapCache.get(key);
    if (!s) {
      s = buildSnapshot(st, asOf);
      if (this.snapCache.size > 24) this.snapCache.clear();
      this.snapCache.set(key, s);
    }
    return s;
  }

  /** Apply a validated mutation; returns the result plus KPI deltas for the "what changed" readout. */
  dispatch(m: Mutation, actor: Origin | 'decision_queue' = 'user'): ChangeEvent {
    const before = kpis(this.snapshot());
    const result = applyAction(this.state, m, actor);
    this.commit(result.state);
    const after = kpis(this.snapshot());
    const ev = { result, before, after };
    this.changeListeners.forEach((l) => l(ev));
    return ev;
  }

  /** Apply several mutations as one commit (used by decision-queue "Apply"). */
  dispatchMany(ms: Mutation[], actor: Origin | 'decision_queue'): ChangeEvent {
    const before = kpis(this.snapshot());
    let st = this.state;
    const summaries: string[] = [];
    let last: MutationResult | null = null;
    for (const m of ms) {
      last = applyAction(st, m, actor);
      st = last.state;
      summaries.push(last.summary);
    }
    this.commit(st);
    const after = kpis(this.snapshot());
    const ev = { result: { state: st, summary: summaries.join(' · '), entity: last?.entity }, before, after };
    this.changeListeners.forEach((l) => l(ev));
    return ev;
  }

  setAsOf(date: string) {
    if (!isIsoDate(date)) return;
    this.commit({ ...this.state, settings: { ...this.state.settings, asOf: date } });
  }

  setCandidate(name: string) {
    this.commit({ ...this.state, settings: { ...this.state.settings, candidateName: name, candidateNameEdited: true } });
  }

  reset() {
    const asOf = this.state.settings.asOf;
    const next = structuredClone(this.baseline);
    next.settings.asOf = asOf;
    next.audit = [{ id: `AU-reset-${Date.now()}`, at: new Date().toISOString(), actor: 'user', action: 'reset', summary: 'Live data reset to the original baseline' }];
    this.commit(next);
  }

  exportJson(): string {
    return JSON.stringify(this.state);
  }

  importJson(text: string) {
    const parsed = JSON.parse(text) as AppState;
    if (!parsed?.source?.opportunities || !parsed?.plan?.strategies) throw new Error('Not a command-center state file');
    if (parsed.schemaVersion !== this.baseline.schemaVersion) throw new Error(`Schema version ${parsed.schemaVersion} does not match ${this.baseline.schemaVersion}`);
    this.commit(parsed);
  }
}

export const store = new Store();

export function useAppState(): AppState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

export function useSnapshot(asOf?: string, which: 'live' | 'baseline' = 'live'): Snapshot {
  const st = useAppState();
  const date = asOf ?? st.settings.asOf;
  return useMemo(() => store.snapshot(date, which), [st, date, which]);
}

export function usePeople() {
  const st = useAppState();
  return st.plan.people;
}

export function personName(st: AppState, id: string | null | undefined): string {
  return st.plan.people.find((p) => p.id === id)?.name ?? id ?? '—';
}
