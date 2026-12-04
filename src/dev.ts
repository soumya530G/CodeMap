// `npm run dev -- <project> [-p 4173]`: analyzer/API server + hot-reloading viewer, one command.
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const procs = [
  spawn('npx', ['tsx', 'src/cli.ts', 'serve', '--no-open', ...args], { stdio: 'inherit' }), // you open the hot-reload page (5173) yourself
  spawn('npx', ['vite', 'viewer'], { stdio: 'inherit' }),
];
const stop = () => procs.forEach((p) => p.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
procs.forEach((p) => p.on('exit', stop));
console.log('\nviewer (hot reload): http://localhost:5173   analyzer: http://localhost:4173\n');
