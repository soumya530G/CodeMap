import { buildIndex, deadCode, describe, find, missingThings, type QueryIndex } from '../../src/shared/query.js';
import { looksLikeTrace, parseTrace, resolveTrace, type TraceFrame } from '../../src/shared/trace.js';
import type { Index } from './data.js';

/** The Relations page a typed question opens. */
export type ImpactAsk =
  | { kind: 'blast'; target: string }
  | { kind: 'path'; from: string; to: string }
  | { kind: 'trace'; frames: TraceFrame[]; skipped: number; text: string };

/** One row the search box shows for a typed question. `ask` starts an Impact page; `open` just opens that thing. */
export interface AskOption {
  label: string;
  sub: string;
  icon: string;
  ai?: true;
  repo?: string;
  ask?: ImpactAsk;
  open?: { id: string; kind: 'file' | 'symbol' | 'endpoint' };
}
export interface AskResult {
  options: AskOption[];
  hint?: string;
}

const cache = new WeakMap<Index, QueryIndex>();
/** The question engine's view of the project (built once per load). */
export const queryIndex = (idx: Index): QueryIndex =>
  cache.get(idx) ??
  cache.set(idx, buildIndex((idx.full ?? idx).g as unknown as Parameters<typeof buildIndex>[0])).get(idx)!;

const MAX = 6,
  DEAD_MAX = 30;

/**
 * Typed questions: `blast X`, `path A B` (or `path A -> B`), `dead`. Returns undefined when the text is an ordinary search.
 * Names with spaces: use `path A -> B`.
 */
/** Text that is meant to be the link of a git repository (https or ssh), not a search. */
export const repoLinkOf = (raw: string): string | undefined => {
  const s = raw.trim();
  return /^(https:\/\/[A-Za-z0-9.-]+(:\d+)?\/[^\s/]+\/[^\s]+|ssh:\/\/[^\s]+\/[^\s]+|[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s/][^\s]*)$/.test(
    s,
  )
    ? s
    : undefined;
};

export function parseAsk(idx: Index, raw: string): AskResult | undefined {
  const link = repoLinkOf(raw);
  const isPr = !!link && /\/(pulls?|-\/merge_requests)\/\d+/.test(link);
  if (link)
    return {
      options: [
        {
          label: isPr ? 'Open this pull request' : 'Open this repository',
          sub: `${link.replace(/^https:\/\//, '').replace(/\.git$/, '')} · downloaded with git, nothing from it is run`,
          icon: '🌐',
          repo: link,
        },
      ],
    };
  const text = raw.replace(/^\s*\/+\s*/, ''); // (people type the "/" of "press /" into the box too)
  const m = /^\s*(blast|breaks?|impact|path|dead|missing|error|ai)(?:\s+(.*))?$/i.exec(text);
  if (!m) return undefined;
  const cmd = m[1].toLowerCase(),
    arg = (m[2] ?? '').trim();
  const ix = queryIndex(idx);
  const where = (n: { path?: string; line?: number }) => (n.path ? `${n.path}${n.line ? `:${n.line}` : ''}` : '');

  if (cmd === 'ai') {
    if (arg) return undefined;
    return {
      options: [
        {
          label: 'Open the AI panel',
          sub: 'connect your AI assistant (MCP) and get a project map for AGENTS.md',
          icon: '🤖',
          ai: true,
        },
      ],
    };
  }

  if (cmd === 'error') {
    if (arg) return undefined;
    return {
      options: [
        {
          label: 'Open the Error page',
          sub: 'paste a stack trace to see where it went wrong',
          icon: '🧯',
          ask: { kind: 'trace', frames: [], skipped: 0, text: '' },
        },
      ],
    };
  }

  if (cmd === 'missing') {
    if (arg) return undefined;
    const m = missingThings(ix);
    const dym = (s?: string) => (s ? ` · did you mean ${s}?` : '');
    const opts: AskOption[] = [
      ...m.names.map<AskOption>((x) => ({
        label: x.name!,
        sub: `${x.path}:${x.line} · imported from ${x.spec}, but ${x.target ?? 'that package'} never mentions it${dym(x.suggest)}`,
        icon: '❓',
        open: { id: x.file, kind: 'file' },
      })),
      ...m.files.map<AskOption>((x) => ({
        label: x.spec,
        sub: `${x.path}:${x.line} · a file that does not exist`,
        icon: '🚫',
        open: { id: x.file, kind: 'file' },
      })),
      ...m.methods.map<AskOption>((x) => ({
        label: `${x.owner}.${x.name}`,
        sub: `${x.path}:${x.line} · ${x.owner} has no method ${x.name}${dym(x.suggest)}`,
        icon: '🔧',
        open: { id: x.file, kind: 'file' },
      })),
      ...m.members.map<AskOption>((x) => ({
        label: `${x.owner}.${x.name}`,
        sub: `${x.path}:${x.line} · package ${x.owner} has no ${x.name}${dym(x.suggest)}`,
        icon: '📦',
        open: { id: x.file, kind: 'file' },
      })),
    ];
    const total = opts.length;
    return {
      options: opts.slice(0, DEAD_MAX),
      hint: total
        ? `${total} thing${total === 1 ? '' : 's'} used but not there${total > DEAD_MAX ? ` (first ${DEAD_MAX} shown)` : ''}. A generated file or a path alias can show up here: check before you fix.`
        : 'Nothing used-but-missing found. 🎉',
    };
  }

  if (cmd === 'dead') {
    if (arg) return undefined;
    const d = deadCode(ix);
    const opts: AskOption[] = [
      ...d.files.map<AskOption>((x) => ({
        label: x.name,
        sub: `file nothing imports · ${x.path}`,
        icon: '📄',
        open: { id: x.id, kind: 'file' },
      })),
      ...d.symbols.map<AskOption>((x) => ({
        label: x.name,
        sub: `${x.kind} nothing references · ${where(x)}`,
        icon: 'ƒ',
        open: { id: x.id, kind: 'symbol' },
      })),
      ...d.endpoints.map<AskOption>((x) => ({
        label: x.name,
        sub: 'endpoint no file here calls',
        icon: '🌐',
        open: { id: x.id, kind: 'endpoint' },
      })),
    ];
    const total = opts.length;
    return {
      options: opts.slice(0, DEAD_MAX),
      hint: total
        ? `${total} thing${total === 1 ? '' : 's'} nothing seems to use${total > DEAD_MAX ? ` (first ${DEAD_MAX} shown)` : ''}. Dynamic use stays invisible: check before deleting.`
        : 'Nothing found that nothing uses. 🎉',
    };
  }

  if (cmd === 'path') {
    const parts = /\s(?:->|→|to)\s/i.test(` ${arg} `) ? arg.split(/\s*(?:->|→)\s*|\s+to\s+/i) : arg.split(/\s+/);
    if (parts.length !== 2 || !parts[0] || !parts[1])
      return { options: [], hint: 'Say where from and where to, for example  path handler db  or  path A -> B' };
    const a = find(ix, parts[0])[0],
      z = find(ix, parts[1])[0];
    if (!a || !z)
      return {
        options: [],
        hint: `Nothing matches “${!a ? parts[0] : parts[1]}”. Try a function name or part of a file name.`,
      };
    return {
      options: [
        {
          label: `Path from ${a.name} to ${z.name}`,
          sub: `${describe(a)} → ${describe(z)}`,
          icon: '🧭',
          ask: { kind: 'path', from: a.id, to: z.id },
        },
      ],
    };
  }

  if (!arg) return { options: [], hint: 'Say what you would change, for example  blast Config' };
  const found = find(ix, arg);
  if (!found.length)
    return { options: [], hint: `Nothing matches “${arg}”. Try a function name or part of a file name.` };
  return {
    options: found.slice(0, MAX).map<AskOption>((n) => ({
      label: `What breaks if I change ${n.name}?`,
      sub: describe(n),
      icon: '💥',
      ask: { kind: 'blast', target: n.id },
    })),
    hint: found.length > MAX ? `${found.length} matches; showing ${MAX}.` : undefined,
  };
}

/**
 * A pasted error trace (several lines). Returns undefined when the text is not a trace at all, so it pastes as ordinary text.
 * One row: the steps that are in this project, ending where it failed.
 */
export function parseTraceAsk(idx: Index, text: string): AskResult | undefined {
  if (!looksLikeTrace(text)) return undefined;
  const t = resolveTrace(queryIndex(idx), parseTrace(text));
  if (!t.suspect)
    return {
      options: [],
      hint: 'That looks like an error trace, but none of its files are in this project (the frames are all libraries or other code).',
    };
  const name = idx.byId.get(t.suspect.symbolId ?? t.suspect.fileId)?.name ?? t.suspect.path;
  return {
    options: [
      {
        label: `Trace this error: ${t.frames.length} step${t.frames.length === 1 ? '' : 's'} in your code`,
        sub: `it fails in ${name} (${t.suspect.path}:${t.suspect.line})${t.skipped ? ` · ${t.skipped} library frame${t.skipped === 1 ? '' : 's'} skipped` : ''}`,
        icon: '🧯',
        ask: { kind: 'trace', frames: t.frames, skipped: t.skipped, text },
      },
    ],
  };
}

/** The commands the search box understands, shown as suggestions once you type the first letters of one, in the menu when the box holds a lone "/", and in the Welcome box. */
export const COMMANDS = [
  { word: 'blast', arg: true, sub: 'what breaks if you change this file or function', usage: 'blast name' },
  { word: 'dead', arg: false, sub: 'dead code: nothing uses it', usage: 'dead' },
  { word: 'missing', arg: false, sub: 'imports and methods that do not exist', usage: 'missing' },
  { word: 'path', arg: true, sub: 'how one thing reaches another', usage: 'path a b' },
  { word: 'error', arg: false, sub: 'paste an error, see where it went wrong', usage: 'error' },
  { word: 'ai', arg: false, sub: 'use CodeMap with your AI assistant', usage: 'ai' },
] as const;
export function commandHints(raw: string): (typeof COMMANDS)[number][] {
  const t = raw
    .replace(/^\s*\/+\s*/, '')
    .trim()
    .toLowerCase();
  if (t.length < 2 || /\s/.test(t)) return [];
  return COMMANDS.filter((c) => c.word.startsWith(t) && c.word !== t);
}

/** What a lone "/" (or an empty, focused box) shows after the commands: ONE example of each kind of ordinary result (no folders), from this project. */
export interface ExampleRow {
  kind: 'file' | 'symbol' | 'endpoint';
  id: string;
}
export function exampleRows(idx: Index): ExampleRow[] {
  const ix = queryIndex(idx);
  const out: ExampleRow[] = [];
  const isTest = (p?: string) =>
    !p || /(^|\/)(tests?|__tests__|spec|fixtures)\//i.test(p) || /\.(test|spec)\.|_test\.|test_/.test(p);
  const files = ix.g.nodes.filter((n) => n.kind === 'file' && n.lang && !isTest(n.path));
  const file = [...files].sort(
    (a, b) =>
      (ix.importersOf.get(b.id)?.length ?? 0) - (ix.importersOf.get(a.id)?.length ?? 0) || a.id.localeCompare(b.id),
  )[0];
  if (file) out.push({ kind: 'file', id: file.id });
  const syms = ix.g.nodes.filter(
    (n) => n.kind === 'symbol' && (n.symKind === 'function' || n.symKind === 'class') && !isTest(n.path),
  );
  const sym = [...syms].sort(
    (a, b) => (ix.callersOf.get(b.id)?.length ?? 0) - (ix.callersOf.get(a.id)?.length ?? 0) || a.id.localeCompare(b.id),
  )[0];
  if (sym) out.push({ kind: 'symbol', id: sym.id });
  const ep = ix.g.nodes
    .filter((n) => n.kind === 'endpoint' && n.symKind === 'route')
    .sort((a, b) => a.name.localeCompare(b.name))[0];
  if (ep) out.push({ kind: 'endpoint', id: ep.id });
  return out;
}
