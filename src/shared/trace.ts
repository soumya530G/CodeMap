import type { GNode } from '../analyzer/types.js';
import type { QueryIndex } from './query.js';

/**
 * Stack traces: read the frames out of pasted error text and match them to the project's files and functions.
 * Deterministic (plain patterns, no guessing, no AI). Frames of libraries are not in the project, so they are counted and skipped.
 */
export interface RawFrame { path: string; line: number; fn?: string }
/** A frame that is in the project. `symbolId` is the function around the line (or the one named in the trace); without it, the frame is module-level code of the file. */
export interface TraceFrame { fileId: string; symbolId?: string; path: string; line: number; fn?: string }
export interface Trace { frames: TraceFrame[]; skipped: number; total: number; suspect?: TraceFrame }

const PY = /File "([^"]+)", line (\d+)(?:, in ([^\r\n]+))?/g;
const PYTEST = /^\s*(\S+\.py):(\d+): (?:in (\S+))?/gm;
const JS = /^\s*at (?:(.+?) \()?((?:file:\/\/|https?:\/\/)?[^\s()]+?\.[A-Za-z]{1,4}):(\d+)(?::\d+)?\)?\s*$/gm;
const FOX = /^\s*([^\s@]*)@(\S+?\.[A-Za-z]{1,4}):(\d+):\d+\s*$/gm;
const GO = /^\s+(\S+\.go):(\d+)(?: \+0x[0-9a-fA-F]+)?\s*$/;

function matches(re: RegExp, text: string): RegExpExecArray[] { re.lastIndex = 0; return [...text.matchAll(re)]; }

/** The frames of a pasted trace, in the order the calls happened (the outermost call first, the place it failed last). */
export function parseTrace(text: string): RawFrame[] {
  const py = matches(PY, text);
  if (py.length) return py.map(m => ({ path: m[1], line: Number(m[2]), fn: m[3]?.trim() }));            // Python prints the oldest call first
  const pt = matches(PYTEST, text);
  if (pt.length) return pt.map(m => ({ path: m[1], line: Number(m[2]), fn: m[3] }));
  const js = matches(JS, text);
  if (js.length) return js.map(m => ({ path: m[2], line: Number(m[3]), fn: m[1]?.replace(/^async /, '') })).reverse();     // Node prints the newest call first
  const fox = matches(FOX, text);
  if (fox.length) return fox.map(m => ({ path: m[2], line: Number(m[3]), fn: m[1] || undefined })).reverse();
  const lines = text.split(/\r?\n/), go: RawFrame[] = [];
  lines.forEach((l, i) => {
    const m = GO.exec(l);
    if (!m) return;
    const fn = /^([\w./*()\-\[\]]+?)\(/.exec(lines[i - 1] ?? '')?.[1];
    go.push({ path: m[1], line: Number(m[2]), fn: fn?.split('.').pop() });
  });
  return go.reverse();                                                                                   // Go prints the innermost call first
}

const clean = (p: string) => p.replace(/\\/g, '/').replace(/^(file|https?):\/\/[^/]*\//, '').replace(/^\.\//, '').replace(/[?#].*$/, '');

/** The project file a frame's path points at: absolute paths and relative ones both work (the longest matching tail wins). */
function fileFor(ix: QueryIndex, path: string): GNode | undefined {
  const norm = clean(path), segs = norm.split('/').filter(Boolean);
  const files = ix.g.nodes.filter(n => n.kind === 'file' && n.path);
  for (let k = 0; k < segs.length; k++) {                                                                // /home/me/proj/tagger/extract.py -> tagger/extract.py -> extract.py
    const tail = segs.slice(k).join('/');
    const exact = files.filter(f => f.path === tail);
    if (exact.length === 1) return exact[0];
  }
  const longer = files.filter(f => f.path!.endsWith(`/${segs.join('/')}`));                              // the trace says "extract.py", the project has tagger/extract.py
  return longer.length === 1 ? longer[0] : undefined;
}

/** The function the line is in (the tightest range around it), else a function with the name the trace gave. */
function symbolFor(ix: QueryIndex, file: GNode, line: number, fn?: string): GNode | undefined {
  const syms = (ix.symbolsOf.get(file.id) ?? []).filter(s => s.line !== undefined && s.endLine !== undefined);
  const around = syms.filter(s => (s.symKind === 'function' || s.symKind === 'method') && s.line! <= line && line <= s.endLine!)
    .sort((a, b) => (a.endLine! - a.line!) - (b.endLine! - b.line!))[0];
  if (around) return around;
  const short = fn?.replace(/^<.*>$/, '').split('.').pop();
  return short ? syms.find(s => s.name === short || s.name.endsWith(`.${short}`)) : undefined;
}

export function resolveTrace(ix: QueryIndex, raw: RawFrame[]): Trace {
  const frames: TraceFrame[] = [];
  for (const r of raw) {
    const f = fileFor(ix, r.path);
    if (!f) continue;
    const s = symbolFor(ix, f, r.line, r.fn);
    const last = frames[frames.length - 1], id = s?.id ?? f.id;
    if (last && (last.symbolId ?? last.fileId) === id) { frames[frames.length - 1] = { ...last, line: r.line }; continue; }   // a function calling itself: one box, the newest line
    frames.push({ fileId: f.id, symbolId: s?.id, path: f.path!, line: r.line, fn: r.fn });
  }
  return { frames, skipped: raw.length - frames.length, total: raw.length, suspect: frames[frames.length - 1] };
}

/** Does this pasted text look like a stack trace at all (even if none of it is in this project)? */
export const looksLikeTrace = (text: string) => /\n/.test(text) && parseTrace(text).length > 0;

/**
 * A made-up error trace built from a real chain of calls in the project (so it resolves to real boxes): the longest chain of
 * "A calls B calls C…" it can find (up to 4 steps), written the way Python or Node writes a trace. For trying the Error page out.
 */
export function exampleTrace(ix: QueryIndex): string | undefined {
  const isTest = (p?: string) => !p || /(^|\/)(tests?|__tests__|spec|e2e|fixtures)\//i.test(p) || /\.(test|spec)\./.test(p) || /_test\.|test_/.test(p);
  const fns = ix.g.nodes.filter(n => n.kind === 'symbol' && (n.symKind === 'function' || n.symKind === 'method') && n.line && !isTest(n.path))
    .sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0));
  let best: { node: GNode; line: number }[] = [];
  for (const f of fns) {
    const chain: { node: GNode; line: number }[] = [{ node: f, line: (f.line ?? 1) + 1 }];
    let cur = f.id;
    while (chain.length < 4) {
      const r = (ix.callersOf.get(cur) ?? []).filter(x => x.line > 0 && x.caller.startsWith('sym:') && !chain.some(c => c.node.id === x.caller))
        .sort((a, b) => a.caller.localeCompare(b.caller) || a.line - b.line)[0];
      const n = r && ix.byId.get(r.caller);
      if (!r || !n || isTest(n.path)) break;
      chain.push({ node: n, line: r.line });
      cur = r.caller;
    }
    if (chain.length > best.length) best = chain;
    if (best.length >= 4) break;
  }
  if (!best.length) return undefined;
  const frames = [...best].reverse();                                                  // the outermost call first
  const py = frames[frames.length - 1].node.path?.endsWith('.py');
  const short = (n: GNode) => n.name.split('.').pop()!;
  return py
    ? ['Traceback (most recent call last):', ...frames.map(f => `  File "${f.node.path}", line ${f.line}, in ${short(f.node)}`), 'ValueError: example error (made up by CodeMap to try this page)'].join('\n')
    : ['Error: example error (made up by CodeMap to try this page)', ...[...frames].reverse().map(f => `    at ${short(f.node)} (${f.node.path}:${f.line}:9)`)].join('\n');
}
