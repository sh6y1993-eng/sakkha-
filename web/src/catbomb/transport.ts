/**
 * ناقل قنبلة القط إلى دالة catbomb في Supabase (الإنتاج). في الاختبار المحلي يستبدله e2e/cb/harnessTransport.ts
 * عبر الاسم المستعار @cbtransport، فتبقى الواجهة نفسها دون أي فرع للاختبار داخلها.
 * الجلسة المجهولة تُشارك مع صكّها (نفس مفتاح التخزين) فتبقى هوية اللاعب ومستواه واحداً.
 */
import { createClient, FunctionsHttpError } from '@supabase/supabase-js';
import type { CbTransport } from './types';

const env = import.meta.env;

export class CbCallError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

function create(): CbTransport | null {
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  const supabase = createClient(url, key);
  const region = env.VITE_SUPABASE_FUNCTION_REGION;
  const fn = region ? `catbomb?forceFunctionRegion=${encodeURIComponent(region)}` : 'catbomb';
  let uid = '';
  return {
    async signIn() {
      const { data } = await supabase.auth.getSession();
      let user = data.session?.user;
      if (!user) {
        const res = await supabase.auth.signInAnonymously();
        if (res.error || !res.data.user) throw new CbCallError(res.error?.message ?? 'auth');
        user = res.data.user;
      }
      return (uid = user.id);
    },
    async call<T>(name: string, data: object = {}) {
      const { data: out, error } = await supabase.functions.invoke(fn, { body: { name, data } });
      if (error instanceof FunctionsHttpError) {
        const detail = await (error.context as Response).json().catch(() => null);
        throw new CbCallError(detail?.message ?? error.message, detail?.code);
      }
      if (error) throw new CbCallError(error.message);
      return out.data as T;
    },
    /** خبرة قنبلة القط (سجل cb_xp_log، صفوف اللاعب وحده بسياسة RLS) + خبرة صكّها للقراءة فقط. */
    async xp() {
      const [cb, sk] = await Promise.all([
        supabase.from('cb_xp_log').select('xp').eq('user_id', uid),
        supabase.from('player_stats').select('data').eq('user_id', uid).maybeSingle(),
      ]);
      if (cb.error) throw new CbCallError(cb.error.message);
      return {
        cb: (cb.data ?? []).reduce((n, r) => n + (r.xp as number), 0),
        sakkha: Number((sk.data?.data as { xp?: number } | undefined)?.xp ?? 0),
      };
    },
  };
}

export const transport = create();
