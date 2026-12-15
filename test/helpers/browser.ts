// Minimal headless-Chromium driver over the DevTools protocol (no extra dependencies).
import { spawn, spawnSync, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A Chromium-based browser to drive: $CHROME_BIN if set, else the usual names on PATH (Linux, macOS) or the usual install folders (Windows). */
export function findChromium(): string | undefined {
  const given = process.env.CHROME_BIN;
  if (given && (existsSync(given) || onPath(given))) return given;
  if (process.platform === 'win32') {
    const roots = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(
      (r): r is string => !!r,
    );
    for (const root of roots)
      for (const rel of ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']) {
        const full = join(root, rel);
        if (existsSync(full)) return full;
      }
    return undefined;
  }
  return ['chromium-browser', 'chromium', 'google-chrome', 'google-chrome-stable'].find(onPath);
}

function onPath(bin: string): boolean {
  try {
    execFileSync('which', [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Stop the browser and everything it started (it can be a wrapper, or snap-packaged, that keeps going on its own). */
function stopBrowser(proc: ChildProcess, profile: string) {
  try {
    proc.kill('SIGKILL');
  } catch {
    /* gone already */
  }
  if (process.platform === 'win32') {
    if (proc.pid) spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  } else spawnSync('pkill', ['-9', '-f', `--user-data-dir=${profile}`]);
}

export class Browser {
  private ws!: WebSocket;
  private id = 0;
  private pending = new Map<number, (v: any) => void>();
  private proc!: ChildProcess;
  private profile = '';

  /** Start Chromium and connect. On busy CI machines the first start sometimes never answers, so try a few times, each with a fresh port and profile. */
  static async launch(bin: string): Promise<Browser> {
    let last: unknown;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await Browser.start(bin);
      } catch (e) {
        last = e;
        console.error(`Chromium start, attempt ${attempt} of 3: ${(e as Error).message}`);
      }
    }
    throw last;
  }

  private static async start(bin: string): Promise<Browser> {
    const b = new Browser();
    const port = 9400 + Math.floor(Math.random() * 400);
    b.profile = `${process.cwd()}/test/.tmp-chrome-${port}`;
    mkdirSync(b.profile, { recursive: true });
    b.proc = spawn(
      bin,
      [
        '--headless',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${b.profile}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    b.proc.stderr?.on('data', (d) => (stderr = (stderr + d).slice(-1500))); // what Chromium says is the only clue when it will not start
    let exited: string | undefined;
    b.proc.on('exit', (code, sig) => (exited = `exited (code ${code}, signal ${sig})`));
    b.proc.unref(); // a browser that died or hangs must never keep the test run alive on its own
    // If the test run is interrupted (Ctrl+C, a timeout, a crash) the browser must not be left running: snap-packaged Chromium keeps going on its own.
    // (`chromium` can be a wrapper that starts the real browser elsewhere, so stop everything that uses this test profile, not just our child)
    const kill = () => stopBrowser(b.proc, b.profile);
    process.once('exit', kill);
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
      process.once(sig, () => {
        kill();
        process.exit(1);
      });
    let targets: any[] = [];
    for (let i = 0; i < 60 && !targets.length && !exited; i++) {
      try {
        targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      } catch {
        await sleep(200);
      }
    }
    const page = targets.find((t) => t.type === 'page');
    if (!page) {
      kill();
      throw new Error(
        `could not connect to Chromium${exited ? `: it ${exited}` : ''}. Its messages: ${stderr.trim() || '(none)'}`,
      );
    }
    b.ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => (b.ws.onopen = r));
    b.ws.onmessage = (m) => {
      const d = JSON.parse(String(m.data));
      b.pending.get(d.id)?.(d);
    };
    await b.send('Page.enable');
    await b.emulate([]);
    await b.send('Emulation.setDeviceMetricsOverride', {
      width: 1500,
      height: 950,
      deviceScaleFactor: 1,
      mobile: false,
    });
    return b;
  }

  send(method: string, params: object = {}): Promise<any> {
    return new Promise((r) => {
      const i = ++this.id;
      this.pending.set(i, r);
      this.ws.send(JSON.stringify({ id: i, method, params }));
    });
  }

  /** Navigate and wait until `ready()` (a JS expression) is truthy, or time out. */
  async goto(url: string, ready = 'document.querySelector(".tnode, .react-flow__node, .msg:not(.boot)")') {
    await this.send('Page.navigate', { url });
    await this.waitFor(ready, 20000);
  }

  async eval<T = any>(js: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression: js, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails)
      throw new Error(
        `page error: ${r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text}`,
      );
    return r.result?.result?.value;
  }

  async waitFor(js: string, ms = 8000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try {
        if (await this.eval(`!!(${js})`)) return;
      } catch {
        /* page still loading */
      }
      await sleep(120);
    }
    throw new Error(`timed out waiting for: ${js}`);
  }

  /** Click the first element matching `selector` whose text contains `text` (React-friendly: uses element.click()). */
  async click(selector: string, text = '') {
    const ok = await this.eval(
      `(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find(x => x.textContent.includes(${JSON.stringify(text)})); if (!e) return false; e.click(); return true; })()`,
    );
    if (!ok) throw new Error(`no element ${selector}${text ? ` containing "${text}"` : ''}`);
  }

  async type(selector: string, text: string) {
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await this.send('Input.insertText', { text });
  }

  async key(key: 'Enter' | 'ArrowDown' | 'Escape') {
    const code = { Enter: 13, ArrowDown: 40, Escape: 27 }[key];
    for (const type of ['keyDown', 'keyUp'])
      await this.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
  }

  /** Pretend the OS asks for reduced motion (or any other media feature); pass [] to go back to normal. */
  async emulate(features: { name: string; value: string }[]) {
    // unless a test asks for something else, motion is on: a machine with "show animations" turned off (a CI runner) must not change what the tests see
    const motion = features.some((f) => f.name === 'prefers-reduced-motion');
    await this.send('Emulation.setEmulatedMedia', {
      features: motion ? features : [...features, { name: 'prefers-reduced-motion', value: 'no-preference' }],
    });
  }

  /** Click something that is not an HTML element (SVG nodes have no .click()). */
  async clickSvg(selector: string, text = '') {
    const ok = await this.eval(
      `(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find(x => x.textContent.includes(${JSON.stringify(text)})); if (!e) return false; e.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; })()`,
    );
    if (!ok) throw new Error(`no element ${selector}${text ? ` containing "${text}"` : ''}`);
  }

  /** Press at (x1,y1), move in small steps to (x2,y2), release: a real mouse drag. */
  async drag(x1: number, y1: number, x2: number, y2: number) {
    const mouse = (type: string, x: number, y: number) =>
      this.send('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
      });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1 });
    await mouse('mousePressed', x1, y1);
    for (let i = 1; i <= 10; i++) {
      await mouse('mouseMoved', x1 + ((x2 - x1) * i) / 10, y1 + ((y2 - y1) * i) / 10);
      await sleep(15);
    }
    await mouse('mouseReleased', x2, y2);
    await sleep(150);
  }

  async close() {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
    stopBrowser(this.proc, this.profile);
    await sleep(200);
    rmSync(this.profile, { recursive: true, force: true });
  }
}
