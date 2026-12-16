import { spawnSync } from 'node:child_process';
const r = spawnSync('npx', ['tsx', 'e2e/play.ts'], { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
