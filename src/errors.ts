import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configHome, hashOf } from './state.js';
import { stripControl } from './shared/safe.js';

/**
 * The inbox between `codemap run` / `codemap watch` (which see the error in a program's output) and the page of the same project
 * (which opens the "trace this error" page by itself). It is one small file in CodeMap's own config folder, named after the project;
 * only the person's own processes on this computer can write it, nothing goes over the network, and the page only ever shows it as text.
 */
export interface CaughtError {
  seq: number;
  at: string;
  source: string;
  text: string;
}
const MAX_TEXT = 40_000;
const fileOf = (projectDir: string) => join(configHome(), 'errors', `${hashOf(projectDir)}.json`);

export function readCaught(projectDir: string): CaughtError | undefined {
  try {
    const j = JSON.parse(readFileSync(fileOf(projectDir), 'utf8'));
    return typeof j.seq === 'number' && typeof j.text === 'string'
      ? { seq: j.seq, at: String(j.at ?? ''), source: String(j.source ?? ''), text: j.text }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Save an error for the page to pick up (a new sequence number each time, so the page can tell it is new). */
export function reportCaught(projectDir: string, source: string, text: string): CaughtError {
  const prev = readCaught(projectDir);
  const e: CaughtError = {
    seq: (prev?.seq ?? 0) + 1,
    at: new Date().toISOString(),
    source: stripControl(source).slice(0, 200),
    text: text.slice(0, MAX_TEXT),
  };
  const file = fileOf(projectDir);
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  try {
    chmodSync(join(file, '..'), 0o700);
  } catch {
    /* not ours to change */
  }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(e), { mode: 0o600 });
  renameSync(tmp, file);
  return e;
}
