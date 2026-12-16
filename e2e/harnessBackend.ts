/** بديل اختباري لطبقة Supabase فقط (لا يدخل في البناء المنشور): يتحدث مع e2e/server.ts. */
import type { Backend } from '../web/src/backend/types';

let uid = sessionStorage.getItem('uid');
if (!uid) sessionStorage.setItem('uid', (uid = crypto.randomUUID()));

async function post(path: string, body: object) {
  const res = await fetch(`/__test/${path}`, { method: 'POST', body: JSON.stringify({ uid, ...body }) });
  const json = await res.json();
  if (!res.ok) throw new Error(json.message);
  return json.data;
}

function poll<T>(path: string, list: boolean, next: (d: never, fromCache: boolean) => void) {
  let last = '';
  let live = true;
  const tick = async () => {
    try {
      const data = (await post('read', { path, list })) as T;
      const text = JSON.stringify(data ?? null);
      if (live && text !== last) { last = text; next((data ?? undefined) as never, false); }
    } catch { /* انقطاع: يعاد المحاولة */ }
    if (live) setTimeout(tick, 120);
  };
  void tick();
  return () => { live = false; };
}

export const backend: Backend = {
  signIn: async () => uid!,
  call: (name, data) => post('call', { name, data }),
  watchDoc: (path, next) => poll(path, false, next),
  watchList: (path, next) => poll(path, true, next),
  beat: (path) => post('beat', { path }),
};
