/** ناقل اختباري (لا يدخل في البناء المنشور): يرسل الطلبات إلى e2e/cb/server.ts الذي يشغّل dispatch الحقيقي. */
import type { CbTransport } from '../../web/src/catbomb/types';

let uid = sessionStorage.getItem('cb.uid');
if (!uid) sessionStorage.setItem('cb.uid', (uid = crypto.randomUUID()));

async function post(path: string, body: object) {
  const res = await fetch(`/__cb/${path}`, { method: 'POST', body: JSON.stringify({ uid, ...body }) });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json.message), { code: json.code, data: json.data });
  return json.data;
}

export const transport: CbTransport = {
  signIn: async () => uid!,
  call: (name, data = {}) => post('call', { name, data }),
  xp: () => post('xp', {}),
};
