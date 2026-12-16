import type { Store, Tx } from '../functions/_shared/store.ts';

/** مخزن اختباري يفرض قيوداً صارمة: قراءة قبل كتابة، ولا undefined ولا مصفوفات متداخلة. */
export class MemoryStore implements Store {
  docs = new Map<string, unknown>();
  onWrite: (path: string) => void = () => {};
  private queue: Promise<unknown> = Promise.resolve();

  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      const writes: [string, unknown][] = [];
      const value = await fn({
        get: async <D>(path: string) => {
          if (writes.length) throw new Error(`قراءة بعد كتابة: ${path}`);
          // مسار مشتق (مثل فهرس Postgres): من الكود إلى صاحب الملف
          if (path.startsWith('profileCodes/')) {
            const code = path.slice('profileCodes/'.length);
            for (const [k, v] of this.docs) {
              if (k.startsWith('profiles/') && (v as { code: string }).code === code) return { uid: k.slice(9) } as D;
            }
            return undefined;
          }
          return structuredClone(this.docs.get(path)) as D | undefined;
        },
        set: (path, data) => { check(data, path); writes.push([path, structuredClone(data)]); },
        delete: (path) => { writes.push([path, undefined]); },
      });
      for (const [path, data] of writes) {
        if (data === undefined) this.docs.delete(path);
        else this.docs.set(path, data);
        this.onWrite(path);
      }
      return value;
    });
    this.queue = result.catch(() => {});
    return result;
  }

  read<T>(path: string) { return this.docs.get(path) as T; }
}

function check(v: unknown, path: string, inArray = false) {
  if (v === undefined) throw new Error(`undefined في ${path}`);
  if (Array.isArray(v)) {
    if (inArray) throw new Error(`مصفوفة متداخلة في ${path}`);
    v.forEach((x) => check(x, path, true));
  } else if (v && typeof v === 'object') {
    Object.values(v).forEach((x) => check(x, path));
  }
}
