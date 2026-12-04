/**
 * Text that came from someone else's repository (file names, function names, code) is shown in terminals and handed to AI assistants.
 * Control characters in it can rewrite what a terminal shows (escape sequences), and invisible or direction-changing characters can
 * hide text, so they are replaced before it goes out. Newlines and tabs stay.
 */
const RANGES: [number, number][] = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
];
const REPLACEMENT = String.fromCharCode(0xfffd);
const odd = (code: number) => RANGES.some(([a, b]) => code >= a && code <= b);
export const stripControl = (s: string): string => {
  let out = '';
  for (const ch of s) out += odd(ch.codePointAt(0)!) ? REPLACEMENT : ch;
  return out;
};
