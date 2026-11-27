import { buildIndex, deadCode, describe, find, missingThings, type QueryIndex } from '../../src/shared/query.js';
import { looksLikeTrace, parseTrace, resolveTrace, type TraceFrame } from '../../src/shared/trace.js';
import type { Index } from './data.js';

/** The Relations page a typed question opens. */
export type ImpactAsk = { kind: 'blast'; target: string } | { kind: 'path'; from: string; to: string } | { kind: 'trace'; frames: TraceFrame[]; skipped: number; text: string };

/** One row the search box shows for a typed question. `ask` starts an Impact page; `open` just opens that thing. */
export interface AskOption { label: string; sub: string; icon: string; ask?: ImpactAsk; open?: { id: string; kind: 'file' | 'symbol' | 'endpoint' } }
export interface AskResult { options: AskOption[]; hint?: string }

const cache = new WeakMap<Index, QueryIndex>();
/** The question engine's view of the project (built once per load). */
export const queryIndex = (idx: Index): QueryIndex => cache.get(idx) ?? cache.set(idx, buildIndex(idx.g as unknown as Parameters<typeof buildIndex>[0])).get(idx)!;

const MAX = 6, DEAD_MAX = 30;

/**
 * Typed questions: `blast X`, `path A B` (or `path A -> B`), `dead`. Returns undefined when the text is an ordinary search.
 * Names with spaces: use `path A -> B`.
 */
export function parseAsk(idx: Index, text: string): AskResult | undefined {
  const m = /^\s*(blast|breaks?|impact|path|dead|missing)(?:\s+(.*))?$/i.exec(text);
  if (!m) return undefined;
  const cmd = m[1].toLowerCase(), arg = (m[2] ?? '').trim();
  const ix = queryIndex(idx);
  const where = (n: { path?: string; line?: number }) => (n.path ? `${n.path}${n.line ? `:${n.line}` : ''}` : '');

  if (cmd === 'missing') {
    if (arg) return undefined;
    const m = missingThings(ix);
    const dym = (s?: string) => (s ? ` · did you mean ${s}?` : '');
    const opts: AskOption[] = [
      ...m.names.map<AskOption>(x => ({ label: x.name!, sub: `${x.path}:${x.line} · imported from ${x.spec}, but ${x.target ?? 'that package'} never mentions it${dym(x.suggest)}`, icon: '❓', open: { id: x.file, kind: 'file' } })),
      ...m.files.map<AskOption>(x => ({ label: x.spec, sub: `${x.path}:${x.line} · a file that does not exist`, icon: '🚫', open: { id: x.file, kind: 'file' } })),
      ...m.methods.map<AskOption>(x => ({ label: `${x.owner}.${x.name}`, sub: `${x.path}:${x.line} · ${x.owner} has no method ${x.name}${dym(x.suggest)}`, icon: '🔧', open: { id: x.file, kind: 'file' } })),
      ...m.members.map<AskOption>(x => ({ label: `${x.owner}.${x.name}`, sub: `${x.path}:${x.line} · package ${x.owner} has no ${x.name}${dym(x.suggest)}`, icon: '📦', open: { id: x.file, kind: 'file' } })),
    ];
    const total = opts.length;
    return { options: opts.slice(0, DEAD_MAX), hint: total ? `${total} thing${total === 1 ? '' : 's'} used but not there${total > DEAD_MAX ? ` (first ${DEAD_MAX} shown)` : ''}. A generated file or a path alias can show up here: check before you fix.` : 'Nothing used-but-missing found. 🎉' };
  }

  if (cmd === 'dead') {
    if (arg) return undefined;
    const d = deadCode(ix);
    const opts: AskOption[] = [
      ...d.files.map<AskOption>(x => ({ label: x.name, sub: `file nothing imports · ${x.path}`, icon: '📄', open: { id: x.id, kind: 'file' } })),
      ...d.symbols.map<AskOption>(x => ({ label: x.name, sub: `${x.kind} nothing references · ${where(x)}`, icon: 'ƒ', open: { id: x.id, kind: 'symbol' } })),
      ...d.endpoints.map<AskOption>(x => ({ label: x.name, sub: 'endpoint no file here calls', icon: '🌐', open: { id: x.id, kind: 'endpoint' } })),
    ];
    const total = opts.length;
    return { options: opts.slice(0, DEAD_MAX), hint: total ? `${total} thing${total === 1 ? '' : 's'} nothing seems to use${total > DEAD_MAX ? ` (first ${DEAD_MAX} shown)` : ''}. Dynamic use stays invisible: check before deleting.` : 'Nothing found that nothing uses. 🎉' };
  }

  if (cmd === 'path') {
    const parts = /\s(?:->|→|to)\s/i.test(` ${arg} `) ? arg.split(/\s*(?:->|→)\s*|\s+to\s+/i) : arg.split(/\s+/);
    if (parts.length !== 2 || !parts[0] || !parts[1]) return { options: [], hint: 'Say where from and where to, for example  path handler db  or  path A -> B' };
    const a = find(ix, parts[0])[0], z = find(ix, parts[1])[0];
    if (!a || !z) return { options: [], hint: `Nothing matches “${!a ? parts[0] : parts[1]}”. Try a function name or part of a file name.` };
    return { options: [{ label: `Path from ${a.name} to ${z.name}`, sub: `${describe(a)} → ${describe(z)}`, icon: '🧭', ask: { kind: 'path', from: a.id, to: z.id } }] };
  }

  if (!arg) return { options: [], hint: 'Say what you would change, for example  blast Config' };
  const found = find(ix, arg);
  if (!found.length) return { options: [], hint: `Nothing matches “${arg}”. Try a function name or part of a file name.` };
  return { options: found.slice(0, MAX).map<AskOption>(n => ({ label: `What breaks if I change ${n.name}?`, sub: describe(n), icon: '💥', ask: { kind: 'blast', target: n.id } })), hint: found.length > MAX ? `${found.length} matches; showing ${MAX}.` : undefined };
}

/**
 * A pasted error trace (several lines). Returns undefined when the text is not a trace at all, so it pastes as ordinary text.
 * One row: the steps that are in this project, ending where it failed.
 */
export function parseTraceAsk(idx: Index, text: string): AskResult | undefined {
  if (!looksLikeTrace(text)) return undefined;
  const t = resolveTrace(queryIndex(idx), parseTrace(text));
  if (!t.suspect) return { options: [], hint: 'That looks like an error trace, but none of its files are in this project (the frames are all libraries or other code).' };
  const name = idx.byId.get(t.suspect.symbolId ?? t.suspect.fileId)?.name ?? t.suspect.path;
  return { options: [{
    label: `Trace this error: ${t.frames.length} step${t.frames.length === 1 ? '' : 's'} in your code`,
    sub: `it fails in ${name} (${t.suspect.path}:${t.suspect.line})${t.skipped ? ` · ${t.skipped} library frame${t.skipped === 1 ? '' : 's'} skipped` : ''}`,
    icon: '🧯', ask: { kind: 'trace', frames: t.frames, skipped: t.skipped, text },
  }] };
}
