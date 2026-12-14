import { readFileSync } from 'node:fs';

/** The installed version, read from package.json (one level above both src/ and the bundled dist/). */
export const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
