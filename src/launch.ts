import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { configHome, projectId } from './state.js';
import { serve } from './serve.js';
import type { Options } from './analyzer/analyze.js';

/** The OS command that opens a URL in the default browser. */
export function openCommand(platform: NodeJS.Platform, url: string): { cmd: string; args: string[] } {
  if (platform === 'darwin') return { cmd: 'open', args: [url] };
  if (platform === 'win32') return { cmd: 'cmd', args: ['/c', 'start', '""', url] };
  return { cmd: 'xdg-open', args: [url] };
}

/** Open `url` in the default browser. Never throws and never waits: no browser (e.g. over SSH) just means you click the link. */
export function openBrowser(
  url: string,
  platform: NodeJS.Platform = process.platform,
  run: typeof spawn = spawn,
): void {
  const { cmd, args } = openCommand(platform, url);
  try {
    const child = run(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {
      /* no opener installed: ignore */
    });
    child.unref();
  } catch {
    /* ignore */
  }
}

/**
 * Start the server on `startPort`, or on the next free port if that one is taken (up to `tries` ports).
 * Port 0 means "any free port" and is used as is.
 */
export async function serveWithFallback(
  dir: string,
  startPort: number,
  opts: Options = {},
  quiet = true,
  tries = 20,
  anyFree = false,
) {
  if (startPort === 0) return serve(dir, 0, opts, quiet);
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await serve(dir, startPort + i, opts, quiet);
    } catch (e) {
      if ((e as { code?: string }).code !== 'EADDRINUSE') throw e;
      last = e;
    }
  }
  if (anyFree) return serve(dir, 0, opts, quiet); // let the operating system pick a free port
  throw new Error(
    `no free port between ${startPort} and ${startPort + tries - 1} (${(last as Error)?.message ?? 'all busy'})`,
  );
}

/**
 * Which port each project was last served on, kept in the config folder (<config>/codemap/ports/<hash of the full path>.json).
 * It does two things: the next start tries the same port again (so a project keeps its address when it can), and a second
 * `codemap` on a project that is already being served just opens the running one instead of reading everything twice.
 */
const portFile = (project: string): string =>
  join(configHome(), 'ports', createHash('sha1').update(resolve(project)).digest('hex').slice(0, 16) + '.json');

export function lastPort(project: string): number | undefined {
  try {
    const j = JSON.parse(readFileSync(portFile(project), 'utf8'));
    return Number.isInteger(j.port) && j.port > 0 && j.port < 65536 ? j.port : undefined;
  } catch {
    return undefined;
  }
}

export function rememberPort(project: string, port: number): void {
  try {
    const p = portFile(project);
    mkdirSync(join(configHome(), 'ports'), { recursive: true, mode: 0o700 });
    const tmp = `${p}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ project: resolve(project), port, pid: process.pid }), { mode: 0o600 });
    renameSync(tmp, p);
  } catch {
    /* best effort */
  }
}

/** The address of a CodeMap that is serving this very project right now, if there is one (checked by asking it, not by trusting the file). */
export async function runningServer(project: string, ask: typeof fetch = fetch): Promise<string | undefined> {
  const port = lastPort(project);
  if (!port) return undefined;
  try {
    const r = await ask(`http://localhost:${port}/state`, { signal: AbortSignal.timeout(1500) });
    const j = (await r.json()) as { meta?: { id?: string } };
    return j?.meta?.id === projectId(project) ? `http://localhost:${port}` : undefined;
  } catch {
    return undefined;
  }
}
