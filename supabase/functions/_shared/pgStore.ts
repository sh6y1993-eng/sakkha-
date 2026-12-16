/** يطبّق واجهة Store على Postgres: معاملة SERIALIZABLE مع إعادة المحاولة. */
import type { Store, Tx } from './store.ts';

export type Row = Record<string, unknown>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;

export interface Db {
  /** ينفّذ fn داخل معاملة SERIALIZABLE. */
  transaction<T>(fn: (query: Query) => Promise<T>): Promise<T>;
}

interface Statement { text: string; params: unknown[] }

// نمرر JSON نصاً ($n::text::jsonb) حتى لا يعتمد الترميز على استنتاج المكتبة للأنواع
const one = (text: string, ...params: unknown[]): Statement => ({
  text,
  params: params.map((p) => (p !== null && typeof p === 'object' ? JSON.stringify(p) : p)),
});

/** مسار منطقي ← جملة قراءة */
function select(path: string): Statement {
  const [root, id, sub, key] = path.split('/');
  if (root === 'rooms' && sub === 'presence') {
    return one('select jsonb_build_object(\'at\', (extract(epoch from at) * 1000)::bigint) as data from public.presence where room_code = $1 and user_id = $2', id, key);
  }
  if (root === 'rooms' && !sub) return one('select data from public.rooms where code = $1', id);
  if (root === 'matchSecrets') return one('select data from public.match_secrets where match_id = $1', id);
  if (root === 'playerStats') return one('select data from public.player_stats where user_id = $1', id);
  if (root === 'matchmaking') return one('select data from public.matchmaking where id = $1', id);
  if (root === 'profiles') return one('select data from public.profiles where user_id = $1', id);
  if (root === 'profileCodes') return one('select jsonb_build_object(\'uid\', user_id) as data from public.profiles where code = $1', id);
  if (root === 'friendships') return one('select data from public.friendships where user_id = $1 and friend_id = $2', id, sub);
  if (root === 'invites') return one('select data from public.invites where user_id = $1', id);
  throw new Error(`مسار قراءة غير معروف: ${path}`);
}

/** مسار منطقي ← جملة إدراج أو تحديث */
function upsert(path: string, data: any): Statement {
  const [root, id, sub, key] = path.split('/');
  if (root === 'rooms' && !sub) {
    return one('insert into public.rooms (code, player_uids, data) values ($1, array(select jsonb_array_elements_text($2::text::jsonb))::uuid[], $3::text::jsonb) on conflict (code) do update set player_uids = excluded.player_uids, data = excluded.data', id, data.playerUids, data);
  }
  if (root === 'matches' && !sub) {
    return one('insert into public.matches (id, player_uids, data) values ($1, array(select jsonb_array_elements_text($2::text::jsonb))::uuid[], $3::text::jsonb) on conflict (id) do update set data = excluded.data', id, data.players, data);
  }
  if (root === 'matches' && sub === 'hands') {
    return one('insert into public.hands (match_id, user_id, data) values ($1, $2, $3::text::jsonb) on conflict (match_id, user_id) do update set data = excluded.data', id, key, data);
  }
  if (root === 'matchEvents' && sub === 'events') {
    return one('insert into public.match_events (match_id, n, data) values ($1, $2, $3::text::jsonb)', id, data.n, data);
  }
  if (root === 'matchSecrets') {
    return one('insert into public.match_secrets (match_id, data) values ($1, $2::text::jsonb) on conflict (match_id) do update set data = excluded.data', id, data);
  }
  if (root === 'users') {
    return one('insert into public.users (id, data) values ($1, $2::text::jsonb) on conflict (id) do update set data = excluded.data', id, data);
  }
  if (root === 'playerStats') {
    return one('insert into public.player_stats (user_id, data) values ($1, $2::text::jsonb) on conflict (user_id) do update set data = excluded.data', id, data);
  }
  if (root === 'matchmaking') {
    return one('insert into public.matchmaking (id, data) values ($1, $2::text::jsonb) on conflict (id) do update set data = excluded.data', id, data);
  }
  if (root === 'profiles') {
    return one('insert into public.profiles (user_id, code, data) values ($1, $2, $3::text::jsonb) on conflict (user_id) do update set data = excluded.data', id, data.code, data);
  }
  if (root === 'friendships') {
    return one('insert into public.friendships (user_id, friend_id, data) values ($1, $2, $3::text::jsonb) on conflict (user_id, friend_id) do update set data = excluded.data', id, sub, data);
  }
  if (root === 'invites') {
    return one('insert into public.invites (user_id, data) values ($1, $2::text::jsonb) on conflict (user_id) do update set data = excluded.data', id, data);
  }
  throw new Error(`مسار كتابة غير معروف: ${path}`);
}

function remove(path: string): Statement {
  const [root, id] = path.split('/');
  if (root === 'matchmaking') return one('delete from public.matchmaking where id = $1', id);
  if (root === 'invites') return one('delete from public.invites where user_id = $1', id);
  throw new Error(`مسار حذف غير معروف: ${path}`);
}

// تعارض تسلسل، أو تعطّل متبادل، أو إدراج متزامن بنفس المفتاح
const RETRY = new Set(['40001', '40P01', '23505']);

export function pgStore(db: Db, attempts = 8): Store {
  return {
    async run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      for (let attempt = 1; ; attempt++) {
        try {
          return await db.transaction(async (query) => {
            const writes: Statement[] = [];
            const value = await fn({
              get: async <D>(path: string) => {
                const s = select(path);
                return (await query(s.text, s.params))[0]?.data as D | undefined;
              },
              set: (path, data) => void writes.push(upsert(path, data)),
              delete: (path) => void writes.push(remove(path)),
            });
            for (const w of writes) await query(w.text, w.params);
            return value;
          });
        } catch (e) {
          if (attempt >= attempts || !RETRY.has((e as { code?: string }).code ?? '')) throw e;
          await new Promise((r) => setTimeout(r, Math.random() * 20 * attempt));
        }
      }
    },
  };
}
