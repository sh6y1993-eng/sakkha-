import { createClient, FunctionsHttpError } from '@supabase/supabase-js';
import type { Backend } from './types';

const env = import.meta.env;
/** فحص احتياطي دوري إضافة إلى Realtime، تحسباً لفقد إشعار. */
const POLL_MS = 5000;

interface Target {
  table: string;
  column: string; // عمود مرشّح Realtime
  value: string;
  match: Record<string, string>;
}

function target(path: string, uid: string): Target {
  const [root, id, sub, key] = path.split('/');
  const t = (table: string, column: string, value: string, match: Record<string, string> = { [column]: value }) =>
    ({ table, column, value, match });
  if (root === 'rooms' && sub === 'presence') return t('presence', 'room_code', id, { room_code: id, user_id: key });
  if (root === 'rooms') return t('rooms', 'code', id);
  if (root === 'matches' && sub === 'hands') return t('hands', 'user_id', key, { match_id: id, user_id: key });
  if (root === 'matches') return t('matches', 'id', id);
  if (root === 'matchEvents') return t('match_events', 'match_id', id);
  if (root === 'profiles') return t('profiles', 'user_id', uid);
  if (root === 'friends') return t('friendships', 'user_id', uid);
  if (root === 'invites') return t('invites', 'user_id', uid);
  if (root === 'playerStats') return t('player_stats', 'user_id', uid);
  throw new Error(`مسار غير معروف: ${path}`);
}

function create(): Backend | null {
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;

  const supabase = createClient(url, key);
  // نشغّل الدالة في منطقة القاعدة: كل حركة تكلمها عدة مرات.
  // نستعمل معامل الرابط لا ترويسة x-region حتى لا يرفضها CORS.
  const region = env.VITE_SUPABASE_FUNCTION_REGION;
  const fn = region ? `game?forceFunctionRegion=${encodeURIComponent(region)}` : 'game';
  let uid = '';
  let channels = 0;

  /** يعيد القراءة عند كل تغيير، وعند الاشتراك، وعند عودة الاتصال. القراءات لا تتداخل. */
  function watch<T>(path: string, list: boolean, next: (value: T) => void) {
    const { table, column, value, match } = target(path, uid);
    let live = true;
    let busy = false;
    let again = false;
    let last: string | null = null;

    async function refresh() {
      if (busy) { again = true; return; }
      busy = true;
      const query = supabase.from(table).select(table === 'presence' ? 'at' : 'data').match(match);
      const { data, error } = await (list ? query.order(table === 'match_events' ? 'n' : 'at') : query);
      busy = false;
      // عند خطأ الشبكة نبقي آخر قيمة ونعيد المحاولة لاحقاً
      if (live && !error) {
        const rows = (data as unknown as { data?: unknown; at?: string }[]).map((r) =>
          table === 'presence' ? { at: Date.parse(r.at!) } : r.data);
        const result = list ? rows : rows[0];
        const text = JSON.stringify(result ?? null);
        if (text !== last) { last = text; next(result as T); }
      }
      if (again && live) { again = false; void refresh(); }
    }

    const channel = supabase
      .channel(`watch:${path}:${++channels}`)
      .on('postgres_changes', { event: '*', schema: 'public', table, filter: `${column}=eq.${value}` }, () => void refresh())
      .subscribe((status) => { if (status === 'SUBSCRIBED') void refresh(); });
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    const wake = () => void refresh();
    addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);

    return () => {
      live = false;
      clearInterval(timer);
      removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
      void supabase.removeChannel(channel);
    };
  }

  return {
    async signIn() {
      const { data } = await supabase.auth.getSession();
      let user = data.session?.user;
      if (!user) {
        const res = await supabase.auth.signInAnonymously();
        if (res.error || !res.data.user) throw new Error(res.error?.message);
        user = res.data.user;
      }
      return (uid = user.id);
    },
    async providers() {
      const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
      if (!res.ok) throw new Error('settings');
      const ext = (await res.json()).external ?? {};
      return { google: ext.google === true, apple: ext.apple === true };
    },
    async signInWithProvider(provider) {
      const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname } });
      if (error) throw error;
    },
    async call<T>(name: string, body: object) {
      const { data, error } = await supabase.functions.invoke(fn, { body: { name, data: body } });
      if (error instanceof FunctionsHttpError) {
        const detail = await (error.context as Response).json().catch(() => null);
        throw new Error(detail?.message ?? error.message);
      }
      if (error) throw error;
      return data.data as T;
    },
    watchDoc: <T>(path: string, next: (d: T | undefined, fromCache: boolean) => void) =>
      watch<T | undefined>(path, false, (d) => next(d, false)),
    watchList: <T>(path: string, next: (rows: T[]) => void) => watch<T[]>(path, true, next),
    async beat(path) {
      const [, room_code, , user_id] = path.split('/');
      const { error } = await supabase.from('presence').upsert({ room_code, user_id });
      if (error) throw error;
    },
  };
}

export const backend = create();
