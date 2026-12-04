import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { reportCaught } from './errors.js';
import { lastTrace, stripAnsi } from './shared/errors.js';
import { stripControl } from './shared/safe.js';

/**
 * `codemap run -- <command>` and `codemap watch <logfile>`: watch the OUTPUT of a program the person started (their own command, run
 * exactly as typed, no shell in between) for error traces, and put each new one in the project's inbox so the open page can show it.
 * The program's output reaches the terminal unchanged. Nothing is run that the person did not type; nothing from a downloaded repository
 * ever gets here (the command line refuses links).
 */
const KEEP = 300_000; // how much recent output is kept to look for traces in

/** Feeds output in, reports a trace whenever a new one is complete. */
function detector(project: string, source: string) {
  let buf = '',
    last = '',
    timer: NodeJS.Timeout | undefined;
  const scan = () => {
    const t = lastTrace(buf);
    if (!t || t === last) return;
    last = t;
    reportCaught(project, source, t);
    process.stderr.write(
      `\nCodeMap: caught an error trace${
        /\n/.test(t)
          ? ` (${stripControl(
              t
                .split('\n')
                .filter((l) => /\S/.test(l))
                .pop() ?? '',
            ).slice(0, 120)})`
          : ''
      }. The open page for this folder shows it.\n`,
    );
  };
  return {
    push(chunk: string) {
      buf = (buf + chunk).slice(-KEEP);
      clearTimeout(timer);
      timer = setTimeout(scan, 400);
    }, // wait for the output to go quiet: a trace arrives in pieces
    flush() {
      clearTimeout(timer);
      scan();
    },
  };
}

export function catchErrors(project: string, cmd: string[]): Promise<number> {
  return new Promise((done) => {
    const det = detector(project, cmd.join(' '));
    const child = spawn(cmd[0], cmd.slice(1), {
      stdio: ['inherit', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1', FORCE_COLOR: process.env.FORCE_COLOR ?? '1' },
    });
    child.stdout.on('data', (d: Buffer) => {
      process.stdout.write(d);
      det.push(d.toString('utf8'));
    });
    child.stderr.on('data', (d: Buffer) => {
      process.stderr.write(d);
      det.push(d.toString('utf8'));
    });
    child.on('error', (e) => {
      console.error(`error: could not start "${stripControl(cmd[0])}": ${stripControl(e.message)}`);
      done(127);
    });
    child.on('close', (code, signal) => {
      det.flush();
      done(code ?? (signal ? 128 : 1));
    });
    for (const sig of ['SIGINT', 'SIGTERM'] as const)
      process.on(sig, () => {
        try {
          child.kill(sig);
        } catch {
          /* gone */
        }
      });
  });
}

/** Follow a log file: only what is written after we start (and if the file is cut shorter, start again from its new end). */
export function watchLog(project: string, file: string): Promise<never> {
  if (!existsSync(file)) {
    console.error(`error: ${file} does not exist.`);
    process.exit(1);
  }
  const det = detector(project, `log ${file.split('/').pop()}`);
  let pos = statSync(file).size;
  console.error(`CodeMap: watching ${file} for error traces (Ctrl+C to stop).`);
  const tick = () => {
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      return;
    }
    if (size < pos) pos = size;
    while (pos < size) {
      const len = Math.min(size - pos, 1 << 20),
        b = Buffer.alloc(len),
        fd = openSync(file, 'r');
      try {
        readSync(fd, b, 0, len, pos);
      } finally {
        closeSync(fd);
      }
      pos += len;
      det.push(stripAnsi(b.toString('utf8')));
    }
  };
  setInterval(tick, 500);
  return new Promise<never>(() => {
    /* runs until Ctrl+C */
  });
}
