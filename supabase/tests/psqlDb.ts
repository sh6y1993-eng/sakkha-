/** منفّذ Db للاختبار عبر أداة psql (بلا مكتبة اتصال). كل معاملة جلسة مستقلة. */
import { spawn } from 'node:child_process';
import type { Db, Query, Row } from '../functions/_shared/pgStore.ts';

export function literal(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return String(v);
  const text = typeof v === 'string' ? v : JSON.stringify(v);
  return `'${text.replaceAll("'", "''")}'`;
}

export function session(url: string) {
  const child = spawn('psql', [url, '-XqAt'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  let notify = () => {};
  child.stdout.on('data', (d) => { out += d; notify(); });
  child.stdout.setEncoding('utf8');
  child.stderr.on('data', (d) => { err += d; });

  /** يعيد أسطر الخرج، أو يرمي خطأ يحمل SQLSTATE. */
  async function run(sql: string): Promise<string[]> {
    out = ''; err = '';
    child.stdin.write(`${sql.trim().replace(/;$/, '')};\n\\echo __end__ :ERROR :SQLSTATE\n`);
    const end = /__end__ (\w+) (\w+)\n$/;
    while (!end.test(out)) await new Promise<void>((r) => (notify = r));
    const [, failed, state] = end.exec(out)!;
    if (failed === 'true') {
      await new Promise((r) => setTimeout(r, 10)); // وصول نص الخطأ من stderr
      throw Object.assign(new Error(err.trim()), { code: state });
    }
    return out.split('\n').slice(0, -2);
  }
  return { run, close: () => new Promise<void>((r) => { child.once('close', () => r()); child.stdin.end(); }) };
}

export function psqlDb(url: string): Db {
  return {
    async transaction<T>(fn: (query: Query) => Promise<T>): Promise<T> {
      const s = session(url);
      try {
        await s.run('begin isolation level serializable');
        const value = await fn(async (text, params = []) => {
          const lines = await s.run(text.replace(/\$(\d+)/g, (_, n) => literal(params[Number(n) - 1])));
          return lines.map((l): Row => ({ data: JSON.parse(l) }));
        });
        await s.run('commit');
        return value;
      } finally {
        await s.close();
      }
    },
  };
}
