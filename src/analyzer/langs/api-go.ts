import type { SyntaxNode } from '../parser.js';
import type { RawCall, RawRoute } from '../types.js';
import { HTTP_METHODS, normalizePath } from './api-util.js';

const VERB = new Set([...HTTP_METHODS, ...HTTP_METHODS.map((m) => m[0] + m.slice(1).toLowerCase()), 'Any']);
const FN_ARG = new Set(['func_literal', 'identifier', 'selector_expression']);

function strText(n: SyntaxNode | null | undefined): string | undefined {
  if (!n) return;
  if (n.type === 'interpreted_string_literal' || n.type === 'raw_string_literal') return n.text.slice(1, -1);
  if (n.type === 'binary_expression' && n.childForFieldName('operator')?.text === '+') {
    const l = strText(n.childForFieldName('left')),
      r = strText(n.childForFieldName('right'));
    if (l === undefined && r === undefined) return;
    return (l ?? '{}') + (r ?? '{}');
  }
  if (n.type === 'call_expression') {
    // fmt.Sprintf("/users/%d", id)
    const f = n.childForFieldName('function');
    if (f?.text === 'fmt.Sprintf') {
      const first = strText(n.childForFieldName('arguments')?.namedChildren[0]);
      return first?.replace(/%[-+# 0-9.]*[a-zA-Z]/g, '{}');
    }
  }
}

const handlerName = (n: SyntaxNode | undefined) =>
  n?.type === 'identifier'
    ? n.text
    : n?.type === 'selector_expression'
      ? n.childForFieldName('field')?.text
      : undefined;

/** net/http, gin, echo, chi style routes and net/http client calls. */
export function extractApiGo(root: SyntaxNode): { routes: RawRoute[]; calls: RawCall[] } {
  const routes: RawRoute[] = [],
    calls: RawCall[] = [];

  /**
   * `env` maps a router variable to its accumulated path prefix, per function scope:
   *   v1 := r.Group("/v1"); users := v1.Group("/users")   -> users = /v1/users   (gin / echo)
   *   r.Route("/admin", func(r chi.Router) { ... })        -> inner r = /admin    (chi)
   */
  const RELEVANT = new Set([
    'HandleFunc',
    'Handle',
    'Get',
    'Post',
    'Head',
    'PostForm',
    'NewRequest',
    'NewRequestWithContext',
    ...VERB,
  ]);
  const onCall = (n: SyntaxNode, env: Map<string, string>) => {
    const fn = n.childForFieldName('function');
    if (fn?.type !== 'selector_expression') return;
    const field = fn.childForFieldName('field')!.text;
    if (!RELEVANT.has(field)) return; // cheap exit: fmt.Println(...) and friends
    const args = n.childForFieldName('arguments')?.namedChildren ?? [];
    const line = n.startPosition.row + 1;
    {
      const operand = fn.childForFieldName('operand')?.text ?? '';
      const first = strText(args[0]);

      if ((field === 'HandleFunc' || field === 'Handle') && first) {
        // Go 1.22 patterns: "GET /users/{id}"
        const mm = /^([A-Z]+)\s+(\S.*)$/.exec(first);
        const np = normalizePath((env.get(operand) ?? '') + (mm ? mm[2] : first));
        if (np) routes.push({ method: mm ? mm[1] : 'ANY', path: np.path, line, handler: handlerName(args[1]) });
      } else if (VERB.has(field) && first && args.length >= 2 && FN_ARG.has(args[args.length - 1].type)) {
        const np = normalizePath((env.get(operand) ?? '') + first); // gin/echo/chi: r.GET("/x", h)
        if (np)
          routes.push({
            method: field === 'Any' ? 'ANY' : field.toUpperCase(),
            path: np.path,
            line,
            handler: handlerName(args[args.length - 1]),
          });
      } else if (
        ['Get', 'Post', 'Head', 'PostForm'].includes(field) &&
        args.length >= 1 &&
        (operand === 'http' || /client/i.test(operand))
      ) {
        const np = first ? normalizePath(first) : undefined; // http.Get(url)
        if (np)
          calls.push({
            method: field === 'PostForm' ? 'POST' : field.toUpperCase(),
            path: np.host ? `${np.host}${np.path}` : np.path,
            line,
          });
      } else if ((field === 'NewRequest' || field === 'NewRequestWithContext') && operand === 'http') {
        const o = field === 'NewRequest' ? 0 : 1;
        const method = strText(args[o])?.toUpperCase() ?? 'GET';
        const np = normalizePath(strText(args[o + 1]) ?? '');
        if (np) calls.push({ method, path: np.host ? `${np.host}${np.path}` : np.path, line });
      }
    }
  };

  const overrides = new Map<number, Map<string, string>>(); // func_literal node id -> env with the Route() param bound
  const visit = (n: SyntaxNode, env: Map<string, string>) => {
    env = overrides.get(n.id) ?? env;
    if (['function_declaration', 'method_declaration', 'func_literal'].includes(n.type)) env = new Map(env);
    if (n.type === 'short_var_declaration' || n.type === 'assignment_statement' || n.type === 'var_spec') {
      const l = n.childForFieldName('left') ?? n.childForFieldName('name');
      const r = n.childForFieldName('right') ?? n.childForFieldName('value');
      const call = r?.namedChildren[0] ?? r;
      const lhs = l?.namedChildren[0] ?? l;
      if (lhs?.type === 'identifier' && call?.type === 'call_expression') {
        const f = call.childForFieldName('function');
        if (f?.type === 'selector_expression' && f.childForFieldName('field')?.text === 'Group') {
          const pre = strText(call.childForFieldName('arguments')?.namedChildren[0]);
          if (pre !== undefined) env.set(lhs.text, (env.get(f.childForFieldName('operand')?.text ?? '') ?? '') + pre);
        }
      }
    }
    if (n.type === 'call_expression') onCall(n, env);
    // chi: r.Route("/admin", func(r chi.Router) { ... }) -> the literal's router param carries the prefix
    if (n.type === 'call_expression') {
      const f = n.childForFieldName('function');
      const a = n.childForFieldName('arguments')?.namedChildren ?? [];
      const lit = a[a.length - 1];
      if (
        f?.type === 'selector_expression' &&
        f.childForFieldName('field')?.text === 'Route' &&
        lit?.type === 'func_literal'
      ) {
        const pre = strText(a[0]);
        const param = lit.childForFieldName('parameters')?.namedChildren[0]?.childForFieldName('name')?.text;
        if (pre !== undefined && param)
          overrides.set(
            lit.id,
            new Map(env).set(param, (env.get(f.childForFieldName('operand')?.text ?? '') ?? '') + pre),
          );
      }
    }
    for (const c of n.namedChildren) visit(c, env);
  };
  if (/\.(Group|Route)\(/.test(root.text))
    visit(root, new Map()); // prefixes need scoped, in-order traversal
  else for (const c of root.descendantsOfType('call_expression')) onCall(c, new Map()); // fast path
  return { routes, calls };
}
