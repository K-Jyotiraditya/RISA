import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type Anthropic from '@anthropic-ai/sdk';
import { useAppState } from '../store/store';
import { answerOffline, type AnalystContext, type ToolCall } from './localAnalyst';
import { askClaude, getSessionKey, llmStatus, setSessionKey } from './llmClient';
import { confirmPending, pendingActions, type PendingAction } from './tools';
import { fmtDate } from '../engine/time';

interface ChatMsg {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  calls?: ToolCall[];
  pendingIds?: string[];
  mode?: 'claude' | 'offline';
  note?: string;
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
        Evidence · {calls.length} tool call{calls.length === 1 ? '' : 's'} · {prov.join(', ') || 'derived'}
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
        <span className={`pill ${p.status === 'confirmed' ? 'good' : p.status === 'pending' ? 'warn' : 'neutral'}`}>{p.status === 'pending' ? 'needs confirmation' : p.status}</span>
      </div>
      <ul>
        {p.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {p.rationale && <div className="small ink2">Why: {p.rationale}</div>}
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
  const [status, setStatus] = useState<{ configured: boolean; model?: string }>({ configured: false });
  const [mode, setMode] = useState<'claude' | 'offline'>('offline');
  const [ctx, setCtx] = useState<AnalystContext>({ entities: {} });
  const [history, setHistory] = useState<Anthropic.Beta.BetaMessageParam[]>([]);
  const [outcomes, setOutcomes] = useState<string[]>([]);
  const [settings, setSettings] = useState(false);
  const [keyDraft, setKeyDraft] = useState(getSessionKey());
  const body = useRef<HTMLDivElement>(null);
  const seq = useRef(1);

  const refreshStatus = async () => {
    const s = await llmStatus();
    setStatus(s);
    setMode(s.configured ? 'claude' : 'offline');
  };
  useEffect(() => {
    refreshStatus();
  }, []);
  useEffect(() => {
    body.current?.scrollTo({ top: body.current.scrollHeight, behavior: 'smooth' });
  }, [msgs, busy]);

  const push = (m: Omit<ChatMsg, 'id'>) => setMsgs((xs) => [...xs, { ...m, id: seq.current++ }]);

  const runOffline = (q: string, note?: string) => {
    const r = answerOffline(q, ctx);
    setCtx(r.ctx);
    push({ role: 'assistant', text: r.text, calls: r.calls, pendingIds: r.pendingIds, mode: 'offline', note });
  };

  const send = async (raw?: string) => {
    const q = (raw ?? input).trim();
    if (!q || busy) return;
    setInput('');
    push({ role: 'user', text: q });
    if (mode === 'claude' && status.configured) {
      setBusy(true);
      try {
        const context = `operating date ${st.settings.asOf} (end of day IST); fest opens 2025-04-12 10:00 IST; workspace: ${view}${outcomes.length ? `; since your last reply the user ${outcomes.join('; ')}` : ''}`;
        const turn = await askClaude(history, q, context, setProgress);
        setHistory(turn.messages);
        setOutcomes([]);
        push({ role: 'assistant', text: turn.text, calls: turn.calls, pendingIds: turn.pendingIds, mode: 'claude' });
      } catch (e) {
        runOffline(q, `Claude unavailable (${e instanceof Error ? e.message : String(e)}); answered by the offline analyst.`);
      } finally {
        setBusy(false);
        setProgress('');
      }
    } else runOffline(q);
  };

  const onActionDone = (p: PendingAction) => {
    setOutcomes((o) => [...o, p.status === 'confirmed' ? `CONFIRMED "${p.title}" → ${p.resultSummary}` : p.status === 'cancelled' ? `CANCELLED "${p.title}"` : `FAILED "${p.title}": ${p.resultSummary}`]);
  };

  return (
    <aside className="copilot" aria-label="Growth analyst">
      <div className="cp-head">
        <span className="cp-title">Analyst</span>
        <span className={`cp-mode ${mode === 'claude' ? 'live' : ''}`} title={mode === 'claude' ? `Claude (${status.model}) with tool calls over live data` : 'Deterministic analyst over the same tools; no LLM'}>
          {mode === 'claude' ? `Claude · ${status.model?.replace('claude-', '')}` : 'Offline analyst'}
        </span>
        <span className="tiny muted">as of {fmtDate(st.settings.asOf)}</span>
        <span className="spacer" />
        <button className="btn ghost sm" onClick={() => setSettings((s) => !s)} aria-expanded={settings} title="Mode and API key">
          ⚙
        </button>
        <button className="btn ghost sm" onClick={onClose} title="Close analyst" aria-label="Close analyst">
          ✕
        </button>
      </div>
      {settings && (
        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', background: 'var(--canvas)' }} className="small">
          <div className="row" style={{ marginBottom: 8 }}>
            <span className="muted">Mode</span>
            <button className={`chip ${mode === 'claude' ? 'on' : ''}`} disabled={!status.configured} onClick={() => setMode('claude')}>
              Claude
            </button>
            <button className={`chip ${mode === 'offline' ? 'on' : ''}`} onClick={() => setMode('offline')}>
              Offline analyst
            </button>
          </div>
          {!status.configured && <div className="muted" style={{ marginBottom: 6 }}>No server key configured. Paste an Anthropic API key for this browser tab only (kept in sessionStorage, sent to this app's own /api proxy, never stored server-side).</div>}
          <div className="row">
            <input className="input" type="password" placeholder="sk-ant-…" value={keyDraft} onChange={(e) => setKeyDraft(e.target.value)} style={{ flex: 1 }} aria-label="Anthropic API key for this session" />
            <button
              className="btn sm"
              onClick={async () => {
                setSessionKey(keyDraft.trim());
                await refreshStatus();
              }}
            >
              Use
            </button>
          </div>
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
              I answer from the live command-center data as of the operating date, label what is <b>dataset</b> vs <b>simulated</b> vs <b>assumption</b>, say when the data can't answer, and prepare changes for you to confirm.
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
          placeholder="Ask about cash, campaigns, deals, collections… or ask me to create a task"
          aria-label="Ask the analyst"
        />
        <div className="row" style={{ marginTop: 6 }}>
          <span className="tiny muted">Enter to send · changes need your confirmation</span>
          <span className="spacer" />
          <button className="btn sm primary" onClick={() => send()} disabled={busy || !input.trim()}>
            Send
          </button>
        </div>
      </div>
    </aside>
  );
}

