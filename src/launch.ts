import { spawn } from 'node:child_process';
import { serve } from './serve.js';
import type { Options } from './analyzer/analyze.js';

/** The OS command that opens a URL in the default browser. */
export function openCommand(platform: NodeJS.Platform, url: string): { cmd: string; args: string[] } {
  if (platform === 'darwin') return { cmd: 'open', args: [url] };
  if (platform === 'win32') return { cmd: 'cmd', args: ['/c', 'start', '""', url] };
  return { cmd: 'xdg-open', args: [url] };
}

/** Open `url` in the default browser. Never throws and never waits: no browser (e.g. over SSH) just means you click the link. */
export function openBrowser(url: string, platform: NodeJS.Platform = process.platform, run: typeof spawn = spawn): void {
  const { cmd, args } = openCommand(platform, url);
  try {
    const child = run(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => { /* no opener installed: ignore */ });
    child.unref();
  } catch { /* ignore */ }
}

/**
 * Start the server on `startPort`, or on the next free port if that one is taken (up to `tries` ports).
 * Port 0 means "any free port" and is used as is.
 */
export async function serveWithFallback(dir: string, startPort: number, opts: Options = {}, quiet = true, tries = 20) {
  if (startPort === 0) return serve(dir, 0, opts, quiet);
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await serve(dir, startPort + i, opts, quiet); }
    catch (e) { if ((e as { code?: string }).code !== 'EADDRINUSE') throw e; last = e; }
  }
  throw new Error(`no free port between ${startPort} and ${startPort + tries - 1} (${(last as Error)?.message ?? 'all busy'})`);
}
