import type { SyntaxNode } from '../parser.js';
import type { RawCall, RawMount, RawRoute } from '../types.js';
import { HTTP_METHODS, normalizePath } from './api-util.js';

const ROUTE_ATTRS = new Set([...HTTP_METHODS.map((m) => m.toLowerCase()), 'route', 'api_route', 'websocket']);
const CLIENT_OBJ = /^(requests|httpx|session|sess|client|http|api|aiohttp|s)$/i;

function strText(n: SyntaxNode | null | undefined): string | undefined {
  if (!n) return;
  if (n.type === 'string') {
    return n.children
      .filter((c) => c.type === 'string_content' || c.type === 'interpolation')
      .map((c) => (c.type === 'interpolation' ? '{}' : c.text))
      .join('');
  }
  if (n.type === 'binary_operator' && n.childForFieldName('operator')?.text === '+') {
    const l = strText(n.childForFieldName('left')),
      r = strText(n.childForFieldName('right'));
    if (l === undefined && r === undefined) return;
    return (l ?? '{}') + (r ?? '{}');
  }
  if (n.type === 'parenthesized_expression') return strText(n.namedChildren[0]);
}

/** Flask / FastAPI decorators and requests / httpx calls. */
const kwStr = (args: SyntaxNode[], names: string[]) => {
  const kw = args.find((a) => a.type === 'keyword_argument' && names.includes(a.childForFieldName('name')?.text ?? ''));
  return kw ? strText(kw.childForFieldName('value')) : undefined;
};
const rootName = (n: SyntaxNode | null): string | undefined =>
  !n
    ? undefined
    : n.type === 'identifier'
      ? n.text
      : n.type === 'attribute'
        ? rootName(n.childForFieldName('object'))
        : undefined;

export function extractApiPy(root: SyntaxNode): {
  routes: RawRoute[];
  calls: RawCall[];
  mounts: RawMount[];
  ownerPrefix: Record<string, string>;
} {
  const routes: RawRoute[] = [],
    calls: RawCall[] = [],
    mounts: RawMount[] = [];
  const ownerPrefix: Record<string, string> = {};

  const visit = (n: SyntaxNode) => {
    if (n.type === 'decorated_definition') {
      const def = n.childForFieldName('definition');
      const name = def?.childForFieldName('name')?.text;
      for (const d of n.namedChildren.filter((c) => c.type === 'decorator')) {
        const call = d.namedChildren[0];
        if (call?.type !== 'call') continue;
        const fn = call.childForFieldName('function');
        if (fn?.type !== 'attribute') continue;
        const attr = fn.childForFieldName('attribute')!.text.toLowerCase();
        if (!ROUTE_ATTRS.has(attr)) continue;
        const argNodes = call.childForFieldName('arguments')?.namedChildren ?? [];
        const np = normalizePath(strText(argNodes[0]) ?? '');
        if (!np) continue;
        let methods = ['GET'];
        if (attr === 'route' || attr === 'api_route') {
          const kw = argNodes.find(
            (a) => a.type === 'keyword_argument' && a.childForFieldName('name')?.text === 'methods',
          );
          const lst = kw
            ?.childForFieldName('value')
            ?.namedChildren.map((x) => strText(x)?.toUpperCase())
            .filter(Boolean) as string[] | undefined;
          if (lst?.length) methods = lst;
        } else if (attr !== 'websocket') methods = [attr.toUpperCase()];
        for (const m of methods)
          routes.push({
            method: m,
            path: np.path,
            line: d.startPosition.row + 1,
            handler: name,
            owner: rootName(fn.childForFieldName('object')),
          });
      }
    } else if (n.type === 'assignment') {
      // router = APIRouter(prefix='/items')
      const l = n.childForFieldName('left'),
        r = n.childForFieldName('right');
      if (
        l?.type === 'identifier' &&
        r?.type === 'call' &&
        /(^|\.)(APIRouter|Blueprint|Router)$/.test(r.childForFieldName('function')?.text ?? '')
      ) {
        const pre = kwStr(r.childForFieldName('arguments')?.namedChildren ?? [], ['prefix', 'url_prefix']);
        if (pre) ownerPrefix[l.text] = pre;
      }
    } else if (n.type === 'call') {
      const fn = n.childForFieldName('function');
      if (
        fn?.type === 'attribute' &&
        ['include_router', 'register_blueprint'].includes(fn.childForFieldName('attribute')!.text)
      ) {
        const a = n.childForFieldName('arguments')?.namedChildren ?? [];
        const local = rootName(a[0] ?? null); // app.include_router(items.router, prefix='/v1')
        if (local)
          mounts.push({ prefix: kwStr(a, ['prefix', 'url_prefix']) ?? '', local, line: n.startPosition.row + 1 });
      }
      if (fn?.type === 'attribute') {
        const attr = fn.childForFieldName('attribute')!.text.toLowerCase();
        const obj = (fn.childForFieldName('object')?.text ?? '').split('.').pop() ?? '';
        if (HTTP_METHODS.map((m) => m.toLowerCase()).includes(attr) && CLIENT_OBJ.test(obj)) {
          const argNodes = n.childForFieldName('arguments')?.namedChildren ?? [];
          const url = strText(argNodes[0]);
          const np = url ? normalizePath(url) : undefined;
          if (np)
            calls.push({
              method: attr.toUpperCase(),
              path: np.host ? `${np.host}${np.path}` : np.path,
              line: n.startPosition.row + 1,
            });
        }
      }
    }
  };
  for (const c of root.descendantsOfType(['decorated_definition', 'assignment', 'call'])) visit(c);
  return { routes, calls, mounts, ownerPrefix };
}
