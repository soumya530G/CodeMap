import Parser from 'web-tree-sitter';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import type { Lang } from './types.js';

const require = createRequire(import.meta.url);
const wasmDir = join(dirname(require.resolve('tree-sitter-wasms/package.json')), 'out');

let ready: Promise<void> | undefined;
const parsers = new Map<Lang, Parser>();

/** One parser per language, reused for every file (creating a Parser per file is slow). */
export async function getParser(lang: Lang): Promise<Parser> {
  ready ??= Parser.init();
  await ready;
  let p = parsers.get(lang);
  if (!p) {
    p = new Parser();
    p.setLanguage(await Parser.Language.load(join(wasmDir, `tree-sitter-${lang}.wasm`)));
    parsers.set(lang, p);
  }
  p.reset();
  return p;
}

export type SyntaxNode = Parser.SyntaxNode;
