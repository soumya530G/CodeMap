import type { SyntaxNode } from '../parser.js';
import type { RawCall, RawMount, RawRoute } from '../types.js';
import { HTTP_METHODS, normalizePath } from './api-util.js';

const METHOD_PROPS = new Set([...HTTP_METHODS.map((m) => m.toLowerCase()), 'all']);
const CLIENT_OBJ =
  /^(axios|ky|got|superagent|request|http|https|\$http|api|apiclient|client|instance|fetcher|httpclient)$/i;
const FN_TYPES = new Set(['arrow_function', 'function_expression', 'function']);
/** Names that read as an HTTP client (authApi, httpClient, enhancedApi) and names that read as a server's router or app (apiRouter, app). */
const CLIENTISH = /(axios|api|client|http|fetch|request|superagent|sdk)/i;
const SERVERISH = /^(app|server|srv|fastify|koa|express|hono|router|routes?)$|(router|routes?|controller|server)$/i;
/** A last argument that is plain data (a request body), never a route handler. */
const DATA_TYPES = new Set(['object', 'array', 'template_string', 'number', 'true', 'false', 'null', 'new_expression']);
const FUNCTION_LIKE = new Set([
  'arrow_function',
  'function_expression',
  'function',
  'function_declaration',
  'method_definition',
  'generator_function',
  'generator_function_declaration',
]);

/** Is `name`, at this call, a parameter or a local variable holding data (not a function) of a function around it? Then it is a request body. */
function isDataHere(call: SyntaxNode, name: string): boolean {
  for (let n: SyntaxNode | null = call.parent; n; n = n.parent) {
    if (!FUNCTION_LIKE.has(n.type)) continue;
    const params = n.childForFieldName('parameters') ?? n.childForFieldName('parameter');
    if (
      params &&
      (params.type === 'identifier'
        ? params.text === name
        : params.descendantsOfType('identifier').some((i) => i.text === name))
    )
      return true;
    const body = n.childForFieldName('body');
    for (const d of body?.descendantsOfType('variable_declarator') ?? []) {
      const v = d.childForFieldName('value');
      if (d.childForFieldName('name')?.text === name && v && !FN_TYPES.has(v.type)) return true;
    }
  }
  return false;
}

/** Literal text of a URL expression; non-literal parts become `{}`. */
function urlText(n: SyntaxNode | null | undefined): string | undefined {
  if (!n) return;
  if (n.type === 'string') return n.text.slice(1, -1);
  if (n.type === 'template_string') {
    return n.children
      .filter((c) => c.type !== '`')
      .map((c) => (c.type === 'string_fragment' ? c.text : '{}'))
      .join('');
  }
  if (n.type === 'binary_expression' && n.childForFieldName('operator')?.text === '+') {
    const l = urlText(n.childForFieldName('left')),
      r = urlText(n.childForFieldName('right'));
    if (l === undefined && r === undefined) return;
    return (l ?? '{}') + (r ?? '{}');
  }
  if (n.type === 'parenthesized_expression') return urlText(n.namedChildren[0]);
}

function methodFromOptions(opts: SyntaxNode | null | undefined): string {
  if (opts?.type === 'object')
    for (const p of opts.namedChildren)
      if (p.type === 'pair' && /^['"]?method['"]?$/.test(p.childForFieldName('key')?.text ?? '')) {
        const v = urlText(p.childForFieldName('value'));
        if (v) return v.toUpperCase();
      }
  return 'GET';
}

/** Express / Fastify / Koa-router style routes and fetch / axios style calls. */
/** Leftmost identifier of `a.b.c` -> `a`. */
const rootIdent = (n: SyntaxNode): string | undefined =>
  n.type === 'identifier'
    ? n.text
    : n.type === 'member_expression'
      ? rootIdent(n.childForFieldName('object')!)
      : undefined;

/** What is being mounted: a local router variable, or require('./x') inline. */
function mountRef(n: SyntaxNode): Pick<RawMount, 'local' | 'spec'> | undefined {
  if (n.type === 'identifier' || n.type === 'member_expression') {
    const l = rootIdent(n);
    return l ? { local: l } : undefined;
  }
  if (n.type === 'call_expression' && n.childForFieldName('function')?.text === 'require') {
    const a = n.childForFieldName('arguments')?.namedChildren[0];
    if (a?.type === 'string') return { spec: a.text.slice(1, -1) };
  }
}

export function extractApiJs(root: SyntaxNode): { routes: RawRoute[]; calls: RawCall[]; mounts: RawMount[] } {
  const routes: RawRoute[] = [],
    calls: RawCall[] = [],
    mounts: RawMount[] = [];

  // Pass 1: find local wrappers like `function api(url, body) { return fetch(url, ...) }`.
  const wrappers = new Map<string, { postWhenBody: boolean; method?: string }>();
  const findWrappers = (n: SyntaxNode) => {
    let name: string | undefined, fnNode: SyntaxNode | undefined;
    if (n.type === 'function_declaration') {
      name = n.childForFieldName('name')?.text;
      fnNode = n;
    } else if (n.type === 'variable_declarator') {
      const v = n.childForFieldName('value');
      if (v && FN_TYPES.has(v.type)) {
        name = n.childForFieldName('name')?.text;
        fnNode = v;
      }
    }
    if (name && fnNode) {
      const params = fnNode.childForFieldName('parameters')?.namedChildren ?? [];
      const first = params[0]?.type === 'identifier' ? params[0].text : params[0]?.childForFieldName('pattern')?.text; // TS: (url: string)
      if (first && new RegExp(`\\b(fetch|axios(\\.\\w+)?|\\$http\\.\\w+)\\(\\s*${first}\\b`).test(fnNode.text)) {
        const m = /method:\s*['"](\w+)['"]/.exec(fnNode.text);
        wrappers.set(name, {
          postWhenBody: params.length >= 2 && /POST|body/i.test(fnNode.text),
          method: m?.[1].toUpperCase(),
        });
      }
    }
  };
  for (const c of root.descendantsOfType(['function_declaration', 'variable_declarator'])) findWrappers(c);

  // clients made with axios.create(...), ky.create(...), got.extend(...) or new Axios(...), whatever they are called
  const clientVars = new Set<string>();
  for (const d of root.descendantsOfType('variable_declarator')) {
    const v = d.childForFieldName('value');
    const name = d.childForFieldName('name')?.text;
    if (!v || !name) continue;
    if (
      v.type === 'call_expression' &&
      /^(axios|ky|got|superagent)\.(create|extend)$/.test(v.childForFieldName('function')?.text ?? '')
    )
      clientVars.add(name);
    if (v.type === 'new_expression' && /^Axios$/.test(v.childForFieldName('constructor')?.text ?? ''))
      clientVars.add(name);
  }

  const visit = (n: SyntaxNode) => {
    if (n.type === 'call_expression') {
      const fn = n.childForFieldName('function');
      const args = n.childForFieldName('arguments')?.namedChildren ?? [];
      const line = n.startPosition.row + 1;

      if (
        (fn?.type === 'identifier' && fn.text === 'fetch') ||
        (fn?.type === 'member_expression' && fn.text === 'window.fetch')
      ) {
        const u = urlText(args[0]);
        const np = u ? normalizePath(u) : undefined;
        if (np)
          calls.push({ method: methodFromOptions(args[1]), path: np.host ? `${np.host}${np.path}` : np.path, line });
      } else if (fn?.type === 'identifier' && wrappers.has(fn.text)) {
        const w = wrappers.get(fn.text)!; // api('/x', body) via a local fetch wrapper
        const u = urlText(args[0]);
        const np = u ? normalizePath(u) : undefined;
        if (np)
          calls.push({
            // no body argument -> GET; with a body, use the wrapper's own method literal, else POST
            method: args.length >= 2 ? (w.method ?? (w.postWhenBody ? 'POST' : 'GET')) : 'GET',
            path: np.host ? `${np.host}${np.path}` : np.path,
            line,
            heuristic: true,
          });
      } else if (fn?.type === 'member_expression') {
        const prop = fn.childForFieldName('property')?.text.toLowerCase() ?? '';
        const obj = fn.childForFieldName('object')?.text ?? '';
        const last = obj.split('.').pop() ?? '';
        if (prop === 'use' && args.length >= 2) {
          // app.use('/api', router)
          const u = urlText(args[0]);
          const ref = mountRef(args[args.length - 1]);
          if (u?.startsWith('/') && ref) mounts.push({ prefix: u, ...ref, line });
        } else if (prop === 'register' && args.length >= 2 && args[1].type === 'object') {
          // fastify.register(plugin, { prefix })
          const pre = args[1].namedChildren.find(
            (p) => p.type === 'pair' && /^['"]?prefix['"]?$/.test(p.childForFieldName('key')?.text ?? ''),
          );
          const u = urlText(pre?.childForFieldName('value'));
          const ref = mountRef(args[0]);
          if (u?.startsWith('/') && ref) mounts.push({ prefix: u, ...ref, line });
        }
        if (METHOD_PROPS.has(prop) && args.length >= 1) {
          const u = urlText(args[0]);
          const np = u ? normalizePath(u) : undefined;
          if (np) {
            const lastArg = args[args.length - 1];
            const method = prop === 'all' ? 'ANY' : prop.toUpperCase();
            const full = np.host ? `${np.host}${np.path}` : np.path;
            if (args.length >= 2 && FN_TYPES.has(lastArg.type)) {
              routes.push({
                method,
                path: np.path,
                line,
                handler: undefined,
                owner: rootIdent(fn.childForFieldName('object')!),
              }); // app.get('/x', (req,res)=>…)
            } else if (
              CLIENT_OBJ.test(last) ||
              clientVars.has(last) ||
              (CLIENTISH.test(last) && !SERVERISH.test(last))
            ) {
              calls.push({ method: method === 'ANY' ? 'GET' : method, path: full, line }); // axios.get('/x'), authApi.post('/x', body)
            } else if (
              args.length >= 2 &&
              !SERVERISH.test(last) &&
              (DATA_TYPES.has(lastArg.type) || (lastArg.type === 'identifier' && isDataHere(n, lastArg.text)))
            ) {
              // thing.post('/x', { a: 1 }) / thing.post('/x', payload): the last argument is the request body, so this is a call, not a route
              calls.push({ method: method === 'ANY' ? 'GET' : method, path: full, line, heuristic: true });
            } else if (args.length >= 2 && !np.host && ['identifier', 'member_expression'].includes(lastArg.type)) {
              const h = lastArg.type === 'identifier' ? lastArg.text : lastArg.childForFieldName('property')?.text;
              routes.push({
                method,
                path: np.path,
                line,
                handler: h,
                owner: rootIdent(fn.childForFieldName('object')!),
              }); // router.get('/x', handler)
            } else if (args.length === 1 && (np.host || /^\//.test(u!))) {
              calls.push({ method: method === 'ANY' ? 'GET' : method, path: full, line, heuristic: true });
            }
            // handler name for `app.get('/x', auth, handler)` with an inline arrow stays undefined → linked to the file
          }
        }
      }
    }
  };
  for (const c of root.descendantsOfType('call_expression')) visit(c);
  return { routes, calls, mounts };
}
