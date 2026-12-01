/**
 * Finding error traces in the raw output of a program (a test run, a server's log): the text is cleaned of terminal colour codes and
 * the LAST stack trace in it is cut out (Python, Node, Firefox, Go and pytest styles), with the header line and the final message.
 * Deterministic plain patterns, nothing is run or guessed. The cut-out text is what the "trace this error" page already understands.
 */
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -\/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
export const stripAnsi = (s: string) => s.replace(ANSI, '');

const FRAME = [
  /^\s*File "[^"]+", line \d+/,                                   // Python
  /^\s*at (?:.+? \()?[^\s()]+:\d+(?::\d+)?\)?\s*$/,               // Node / Chrome
  /^\s*[^\s@]*@\S+:\d+:\d+\s*$/,                                  // Firefox
  /^\s+\S+\.go:\d+(?: \+0x[0-9a-fA-F]+)?\s*$/,                    // Go
  /^\S+\.py:\d+: /,                                               // pytest short form
];
const isFrame = (l: string) => FRAME.some(r => r.test(l));
const HEADER = /^(Traceback \(|goroutine \d+|panic:|fatal error:|Uncaught |[A-Za-z_][\w.$]*(Error|Exception|Failure)\b)/;
const GOCALL = /^[\w./*()\[\]-]+\(.*\)\s*$/;                       // Go writes "main.run()" on the line before its file:line
const MAX_TRACE = 20_000, MAX_SCAN = 400_000;

/** Every trace in the text, oldest first (at most `max`, the newest ones). */
export function findTraces(raw: string, max = 5): string[] {
  const text = stripAnsi(raw.length > MAX_SCAN ? raw.slice(-MAX_SCAN) : raw);
  const lines = text.split(/\r?\n/), out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!isFrame(lines[i])) { i++; continue; }
    let start = i;
    for (let k = 0; k < 4 && start > 0; k++) {                       // the header: "Traceback…", "Error: x", "panic: x", "goroutine 1 [running]:" (a blank line may sit between)
      const prev = lines[start - 1];
      if (HEADER.test(prev) || (GOCALL.test(prev) && isFrame(lines[start]) && /^\s/.test(lines[start]))) start--;
      else if (!prev.trim() && start > 1 && HEADER.test(lines[start - 2])) start -= 2;
      else break;
    }
    let end = i;
    while (end + 1 < lines.length && (isFrame(lines[end + 1]) || (/^\s+\S/.test(lines[end + 1]) && lines[end + 1].length < 400) || (GOCALL.test(lines[end + 1]) && lines[end + 2] !== undefined && isFrame(lines[end + 2])))) end++;       // frames and the indented code lines under them
    if (end + 1 < lines.length && lines[end + 1].trim() && !/^\s/.test(lines[end + 1])) end++;                                                 // the final message line ("ValueError: …")
    const block = lines.slice(start, end + 1).join('\n');
    if (block.length <= MAX_TRACE && block.split('\n').filter(isFrame).length >= 1) out.push(block.trim());
    i = end + 1;
  }
  return out.slice(-max);
}

/** The trace worth showing: the last one (the one the program died of; earlier ones are usually "during handling of the above"). */
export const lastTrace = (raw: string): string | undefined => findTraces(raw).pop();
