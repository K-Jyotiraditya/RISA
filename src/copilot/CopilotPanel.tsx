import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { store, useAppState } from '../store/store';
import { answerOffline, type AnalystContext, type ToolCall } from './localAnalyst';
import { askLLM, llmStatus, LlmError, type Attempt, type ChatMsg as LlmMsg, type LlmStatus } from './llmClient';
import { confirmPending, pendingActions, type PendingAction } from './tools';
import { fmtDate } from '../engine/time';
import { kpis } from '../engine/metrics';
import { inrC, pct } from '../engine/format';

interface ChatMsg {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  calls?: ToolCall[];
  pendingIds?: string[];
  mode?: 'llm' | 'fallback';
  via?: string;
  note?: string;
  attempts?: Attempt[];
}

/** Live headline KPIs sent with every question so simple ones need no tool call. */
function liveContext(view: string, outcomes: string[]): string {
  const s = store.snapshot();
  const k = kpis(s);
  const parts = [
    `operating date ${s.asOf} (end of day IST)`,
    s.isPostFest ? 'the fest has opened' : `${k.daysToFest.toFixed(1)} days until the fest opens (2025-04-12 10:00 IST)`,
    `cash collected pre-fest ${inrC(k.cashPreFest)} (simulated) vs base target ${inrC(k.targetBase)} / stretch ${inrC(k.targetStretch)} (assumption), ${pct(k.progressBase)} of base`,
    `projected pre-fest cash ${inrC(k.projected.total)}`,
    `contracted cash ${inrC(k.contractedCash)} across ${k.signedCashCount} deals + ${inrC(k.contractedInKind)} in-kind (dataset)`,
    `${k.signed} signed of ${k.prospects} prospects; overdue invoices ${inrC(k.overdueAmount)} (${k.overdueCount}, simulated)`,
    k.datasetTarget ? `dataset targets: qualified brands ${k.qualifiedBrands}/${k.datasetTarget.qualifiedGoal}, confirmed partnerships ${k.confirmedPartnerships}/${k.datasetTarget.confirmedGoal}` : '',
    `budget spent ${inrC(k.spendToDate)} of ${inrC(k.totalBudget)} (simulated)`,
    `user is viewing the ${view} workspace`,
    outcomes.length ? `since your last reply the user ${outcomes.join('; ')}` : '',
  ];
  return parts.filter(Boolean).join('; ');
}

const SUGGESTIONS = [
  'Where do we stand against the cash target?',
  'Why are we behind plan?',
  'Which campaigns should we stop, and where should the budget go?',
  'Show overdue invoices',
  'What if we move ₹30K from cold outbound to the warm network?',
  'What did Beardo say on their last call?',
];

// ---- minimal markdown: paragraphs, bullets, numbered lists, tables, **bold**, _em_, `code`
function inline(s: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|(?<![\w])_[^_]+_(?![\w]))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(<strong key={`${key}-${i++}`}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={`${key}-${i++}`}>{t.slice(1, -1)}</code>);
    else out.push(<em key={`${key}-${i++}`}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*\|/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      blocks.push(
        <table key={k++}>
          <thead>
            <tr>
              {head.map((c, j) => (
                <th key={j}>{inline(c, `h${j}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri}>
                {r.map((c, j) => (
                  <td key={j}>{inline(c, `c${ri}-${j}`)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }
    if (/^\s*[-•]\s+/.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-•]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-•]\s+/, ''));
      blocks.push(
        <ul key={k++}>
          {items.map((t, j) => (
            <li key={j}>{inline(t, `u${j}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    if (/^\s*\d+\.\s+/.test(l)) {
      const items: string[] = [];
      while (i < lines.length && (/^\s*\d+\.\s+/.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
        if (/^\s*\d+\.\s+/.test(lines[i])) items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        else items[items.length - 1] += '\n' + lines[i].trim();
        i++;
      }
      blocks.push(
        <ol key={k++}>
          {items.map((t, j) => (
            <li key={j}>
              {t.split('\n').map((x, xi) => (
                <Fragment key={xi}>
                  {xi > 0 && <br />}
                  {inline(x, `o${j}-${xi}`)}
                </Fragment>
              ))}
            </li>
          ))}
        </ol>,
      );
      continue;
    }
    if (!l.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(\||[-•]\s|\d+\.\s)/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={k++}>{inline(para.join(' '), `p${k}`)}</p>);
  }
  return <>{blocks}</>;
}

function Evidence({ calls }: { calls: ToolCall[] }) {
  if (!calls.length) return null;
  const prov = [...new Set(calls.flatMap((c) => c.result.provenance))];
  return (
    <details className="cp-evidence">
      <summary>
        Data used: {calls.length} tool call{calls.length === 1 ? '' : 's'} ({prov.join(', ') || 'derived'})
      </summary>
      <ul>
        {calls.map((c, i) => (
          <li key={i}>
            <code>
              {c.name}({Object.entries(c.input).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ')})
            </code>
            {!c.result.ok && <span className="bad"> — {c.result.error}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ActionCard({ id, onDone }: { id: string; onDone: (p: PendingAction) => void }) {
  const [, force] = useState(0);
  const p = pendingActions.get(id);
  if (!p) return null;
  return (
    <div className={`cp-card ${p.status}`}>
      <div className="row">
        <span className="cp-card-title">{p.title}</span>
        <span className="spacer" />
        <span className={`pill ${p.status === 'confirmed' ? 'good' : p.status === 'pending' ? 'warn' : 'neutral'}`}>{p.status === 'pending' ? 'Waiting for confirmation' : p.status === 'confirmed' ? 'Confirmed' : p.status === 'cancelled' ? 'Cancelled' : 'Failed'}</span>
      </div>
      <ul>
        {p.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {p.rationale && <div className="small ink2">Reason: {p.rationale}</div>}
      {p.status === 'pending' && (
        <div className="row" style={{ marginTop: 8 }}>
          <button
            className="btn sm primary"
            onClick={() => {
              const r = confirmPending(id);
              force((n) => n + 1);
              onDone(r);
            }}
          >
            Confirm
          </button>
          <button
            className="btn sm"
            onClick={() => {
              p.status = 'cancelled';
              force((n) => n + 1);
              onDone(p);
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {p.status === 'confirmed' && (
        <div className="small" style={{ marginTop: 6 }}>
          <div>Applied: {p.resultSummary}</div>
          {p.delta && p.delta.length > 0 && (
            <div className="mono tiny" style={{ marginTop: 4 }}>
              {p.delta.map((d) => (
                <div key={d.label}>
                  {d.label}: {d.before} → {d.after}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {p.status === 'failed' && <div className="small bad">Could not apply: {p.resultSummary}</div>}
    </div>
  );
}

export function CopilotPanel({ onClose, view }: { onClose: () => void; view: string }) {
  const st = useAppState();
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [status, setStatus] = useState<LlmStatus | null>(null);
  const [ctx, setCtx] = useState<AnalystContext>({ entities: {} });
  const [history, setHistory] = useState<LlmMsg[]>([]);
  const [outcomes, setOutcomes] = useState<string[]>([]);
  const [settings, setSettings] = useState(false);
  const [lastModel, setLastModel] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const seq = useRef(1);

  useEffect(() => {
    llmStatus().then(setStatus);
  }, []);
  useEffect(() => {
    body.current?.scrollTo({ top: body.current.scrollHeight, behavior: 'smooth' });
  }, [msgs, busy]);

  const push = (m: Omit<ChatMsg, 'id'>) => setMsgs((xs) => [...xs, { ...m, id: seq.current++ }]);

  // Rule-based fallback, used only when no LLM key is configured or every free model failed.
  const runFallback = (q: string, note: string, attempts?: Attempt[]) => {
    const r = answerOffline(q, ctx);
    setCtx(r.ctx);
    push({ role: 'assistant', text: r.text, calls: r.calls, pendingIds: r.pendingIds, mode: 'fallback', note, attempts });
  };

  const send = async (raw?: string) => {
    const q = (raw ?? input).trim();
    if (!q || busy) return;
    setInput('');
    push({ role: 'user', text: q });
    if (!status?.configured) {
      runFallback(q, 'No LLM key is configured on the server, so this answer comes from the rule-based fallback.');
      return;
    }
    setBusy(true);
    try {
      const turn = await askLLM(history, q, liveContext(view, outcomes), setProgress);
      // keep follow-up context compact: earlier turns keep only the question and the final answer
      setHistory((h) => [...h, { role: 'user' as const, content: q }, { role: 'assistant' as const, content: turn.text }].slice(-12));
      setOutcomes([]);
      setLastModel(turn.model ?? null);
      push({ role: 'assistant', text: turn.text, calls: turn.calls, pendingIds: turn.pendingIds, mode: 'llm', via: `${turn.provider} · ${turn.model}`, attempts: turn.skipped });
    } catch (e) {
      const attempts = e instanceof LlmError ? e.attempts : [];
      runFallback(q, `The free models could not answer (${e instanceof Error ? e.message : String(e)}). Showing the rule-based fallback instead.`, attempts);
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const onActionDone = (p: PendingAction) => {
    setOutcomes((o) => [...o, p.status === 'confirmed' ? `CONFIRMED "${p.title}" → ${p.resultSummary}` : p.status === 'cancelled' ? `CANCELLED "${p.title}"` : `FAILED "${p.title}": ${p.resultSummary}`]);
  };

  return (
    <aside className="copilot" aria-label="Growth analyst">
      <div className="cp-head">
        <span className="cp-title">Analyst</span>
        <span
          className={`cp-mode ${status?.configured ? 'live' : ''}`}
          title={status?.configured ? `Free models are tried in this order: ${status.route?.join(', ')}.` : 'No model key is set on the server, so answers come from the rule-based fallback.'}
        >
          {status === null ? 'Checking model' : status.configured ? (lastModel ? `Model: ${lastModel.split('/').pop()?.replace(':free', '')}` : `${status.route?.length} free models`) : 'No model key'}
        </span>
        <span className="tiny muted">as of {fmtDate(st.settings.asOf)}</span>
        <span className="spacer" />
        <button className="btn ghost sm" onClick={() => setSettings((s) => !s)} aria-expanded={settings} title="Show the model order">
          ⚙
        </button>
        <button className="btn ghost sm" onClick={onClose} title="Close analyst" aria-label="Close analyst">
          ✕
        </button>
      </div>
      {settings && (
        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', background: 'var(--canvas)' }} className="small">
          {status?.configured ? (
            <>
              <div className="muted" style={{ marginBottom: 4 }}>
                Models are tried in this order, and a model that is rate-limited or failing is skipped.
              </div>
              <ol style={{ margin: '0 0 6px', paddingLeft: 18 }} className="mono tiny">
                {status.route?.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ol>
            </>
          ) : (
            <div className="muted" style={{ marginBottom: 6 }}>
              No LLM key is set on the server. Add OPENROUTER_API_KEY, GEMINI_API_KEY or GROQ_API_KEY to <code>.env</code> (local) or the hosting project's environment variables, then reload. Keys stay on the server and are never sent to this page.
            </div>
          )}
          <div className="row" style={{ marginTop: 8 }}>
            <button
              className="btn sm ghost"
              onClick={() => {
                setMsgs([]);
                setHistory([]);
                setCtx({ entities: {} });
                setOutcomes([]);
              }}
            >
              Clear conversation
            </button>
          </div>
        </div>
      )}
      <div className="cp-body" ref={body}>
        {!msgs.length && (
          <div>
            <p className="small ink2" style={{ marginTop: 0 }}>
              Ask a question and a language model will answer it from the data in this app as of the selected date, label each figure as dataset, simulated or assumption, say when the data cannot answer, and prepare any change for you to confirm.
            </p>
            <div className="cp-suggest">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m) =>
          m.role === 'user' ? (
            <div className="cp-msg" key={m.id}>
              <div className="cp-user">{m.text}</div>
            </div>
          ) : (
            <div className="cp-msg cp-ai" key={m.id}>
              {m.note && <div className="tiny warn" style={{ marginBottom: 6 }}>{m.note}</div>}
              <Markdown text={m.text} />
              {m.pendingIds?.map((id) => (
                <ActionCard key={id} id={id} onDone={onActionDone} />
              ))}
              {m.calls && <Evidence calls={m.calls} />}
              {m.via && <div className="tiny muted" style={{ marginTop: 4 }}>Answered by {m.via.split(' · ')[1]} through {m.via.split(' · ')[0] === 'openrouter' ? 'OpenRouter' : m.via.split(' · ')[0] === 'groq' ? 'Groq' : 'Gemini'}.</div>}
              {m.attempts && m.attempts.length > 0 && (
                <details className="cp-evidence">
                  <summary>{m.mode === 'llm' ? `Models skipped (${m.attempts.length})` : `Model attempts (${m.attempts.length})`}</summary>
                  <ul>
                    {m.attempts.map((a, i) => (
                      <li key={i}>
                        <code>
                          {a.provider}:{a.model}
                        </code>{' '}
                        → {String(a.status)}
                        {a.detail ? ` (${a.detail})` : ''}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          ),
        )}
        {busy && (
          <div className="cp-msg small muted">
            <span className="dots">{progress || 'Thinking'}</span>
          </div>
        )}
      </div>
      <div className="cp-input">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Ask a question about cash, campaigns, deals or invoices, or ask for a task to be created."
          aria-label="Ask the analyst"
        />
        <div className="row" style={{ marginTop: 6 }}>
          <span className="tiny muted">Press Enter to send, and note that no change is made until you confirm it.</span>
          <span className="spacer" />
          <button className="btn sm primary" onClick={() => send()} disabled={busy || !input.trim()}>
            Send
          </button>
        </div>
      </div>
    </aside>
  );
}

