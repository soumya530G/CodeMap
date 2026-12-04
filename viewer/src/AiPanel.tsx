import { useCallback, useEffect, useState } from 'react';
import aiImg from './icons-img/ai.png';

interface FileState {
  name: string;
  state: 'none' | 'no-map' | 'current' | 'stale';
}
interface Ctx {
  project: string;
  budget: number;
  tokens: number;
  trimmed: boolean;
  text: string;
  files: FileState[];
}

const SIZES = [
  { label: 'Small', budget: 500 },
  { label: 'Normal', budget: 1500 },
  { label: 'Large', budget: 4000 },
] as const;
const TOOLS: [string, string][] = [
  ['project_map', 'a compact map of the whole project'],
  ['project_overview', 'what it is, where to begin'],
  ['find', 'a file, function or endpoint by name'],
  ['who_uses', 'everything that references something'],
  ['blast_radius', 'what breaks if you change it'],
  ['path_between', 'how A reaches B'],
  ['change_summary', 'what a change did to the structure'],
  ['dead_code', 'what nothing uses'],
  ['missing_things', 'imports and methods that do not exist'],
  ['explain_error', 'a stack trace as the steps in your code'],
  ['read_code', 'the source of a function or file'],
];

/** Copy text; falls back to selecting it when the browser refuses (then Ctrl+C does it). */
function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState<'idle' | 'ok' | 'manual'>('idle');
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone('ok');
    } catch {
      setDone('manual');
    }
    setTimeout(() => setDone('idle'), 1800);
  }, [text]);
  return (
    <button className="ai-copy" onClick={copy}>
      {done === 'ok' ? 'Copied ✓' : done === 'manual' ? 'Select it and press Ctrl+C' : label}
    </button>
  );
}

const stateText = (f: FileState) =>
  ({
    current: `${f.name} has a project map and it is up to date.`,
    stale: `${f.name} has a project map, but the code has changed since: refresh it with the command below.`,
    'no-map': `${f.name} exists but has no CodeMap project map yet.`,
    none: `No ${f.name} yet.`,
  })[f.state];

/** "For AI": connect an assistant through MCP, and the project map for AGENTS.md / CLAUDE.md. Everything here is copy-only: the page never writes into your project. */
export function AiPanel({ onClose }: { onClose: () => void }) {
  const [budget, setBudget] = useState<number>(1500);
  const [ctx, setCtx] = useState<Ctx>();
  const [err, setErr] = useState<string>();
  useEffect(() => {
    let alive = true;
    setErr(undefined);
    fetch(`/context?budget=${budget}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
        if (alive) setCtx(j);
      })
      .catch((e) => alive && setErr(String(e.message ?? e)));
    return () => {
      alive = false;
    };
  }, [budget]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName)) onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const project = ctx?.project ?? '/path/to/your/project';
  const q = (s: string) => (/\s/.test(s) ? `"${s}"` : s);
  const claude = `claude mcp add codemap -- codemap mcp --dir ${q(project)}`;
  const cursor = JSON.stringify({ mcpServers: { codemap: { command: 'codemap', args: ['mcp', '--dir', project] } } });
  const vscode = JSON.stringify({
    servers: { codemap: { type: 'stdio', command: 'codemap', args: ['mcp', '--dir', project] } },
  });
  const download = () => {
    if (!ctx) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ctx.text], { type: 'text/markdown' }));
    a.download = 'codemap-project-map.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <aside className="start ai-panel" aria-label="Plug in AI">
      <button className="start-x" onClick={onClose} title="Close (Esc)">
        ✕
      </button>
      <h2 className="dock-h">
        <img src={aiImg} alt="" />
        Plug in AI
      </h2>
      <p className="lead">
        CodeMap holds no AI. It gives your assistant checked facts about your code, so it stops guessing. Everything
        runs on your machine.
      </p>

      <h3>1. Connect it (MCP)</h3>
      <div className="ai-row">
        <b>Claude Code</b>
        <CopyButton text={claude} />
      </div>
      <pre className="ai-code" data-copy="claude">
        {claude}
      </pre>
      <div className="ai-row">
        <b>Cursor</b>{' '}
        <small>
          in <code>.cursor/mcp.json</code>
        </small>
        <CopyButton text={cursor} />
      </div>
      <pre className="ai-code">{cursor}</pre>
      <div className="ai-row">
        <b>VS Code</b>{' '}
        <small>
          in <code>.vscode/mcp.json</code>
        </small>
        <CopyButton text={vscode} />
      </div>
      <pre className="ai-code">{vscode}</pre>
      <details className="ai-tools">
        <summary>What your assistant can then ask (11 tools)</summary>
        <ul>
          {TOOLS.map(([n, d]) => (
            <li key={n}>
              <code>{n}</code> <small>{d}</small>
            </li>
          ))}
        </ul>
      </details>

      <h3>
        2. Give it a project map <small>(for AGENTS.md or CLAUDE.md)</small>
      </h3>
      <div className="ai-sizes" role="group" aria-label="Size of the map">
        {SIZES.map((s) => (
          <button
            key={s.budget}
            className={`ai-chip ${budget === s.budget ? 'on' : ''}`}
            aria-pressed={budget === s.budget}
            onClick={() => setBudget(s.budget)}
          >
            {s.label}
          </button>
        ))}
        {ctx && (
          <small className="ai-tokens">
            about {ctx.tokens} tokens{ctx.trimmed ? ' (trimmed to fit)' : ''}
          </small>
        )}
      </div>
      {err && <div className="ai-err">Couldn't build the map: {err}</div>}
      {ctx && (
        <pre className="ai-map" tabIndex={0}>
          {ctx.text}
        </pre>
      )}
      <div className="ai-actions">
        <CopyButton text={ctx?.text ?? ''} label="Copy the map" />
        <button className="ai-copy" onClick={download} disabled={!ctx}>
          Download .md
        </button>
      </div>
      {ctx && (
        <ul className="ai-files">
          {ctx.files.map((f) => (
            <li key={f.name} className={`f-${f.state}`}>
              {stateText(f)}
            </li>
          ))}
        </ul>
      )}
      <div className="ai-row">
        <small>To write it into your project (only the part between the CodeMap markers is ever touched):</small>
      </div>
      <div className="ai-row">
        <code className="ai-cmd">codemap context --write AGENTS.md</code>
        <CopyButton text="codemap context --write AGENTS.md" />
      </div>
    </aside>
  );
}
