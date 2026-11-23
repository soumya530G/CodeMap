// `npm run dev -- <project> [-p 4173]`: analyzer/API server + hot-reloading viewer, one command.
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const procs = [
  spawn('npx', ['tsx', 'src/cli.ts', 'serve', ...args], { stdio: 'inherit' }),
  spawn('npx', ['vite', 'viewer'], { stdio: 'inherit' }),
];
const stop = () => procs.forEach(p => p.kill());
process.on('SIGINT', stop); process.on('SIGTERM', stop);
procs.forEach(p => p.on('exit', stop));
console.log('\nviewer (hot reload): http://localhost:5173   analyzer: http://localhost:4173\n');
