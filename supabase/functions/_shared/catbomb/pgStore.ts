/**
 * محوّل الإنتاج: يطبّق CbStore فوق جداول قنبلة القط في Postgres (معاملات SERIALIZABLE مع إعادة المحاولة).
 * لا يستورد شيئاً من صكّها. يُختبر على Postgres محلي في supabase/tests/cbdb.
 * مسار منطقي ← جدول:
 *   cbRooms/{code}        ← cb_rooms + cb_room_members (الأعضاء والجاهزية والإعادة)
 *   cbUser/{uid}          ← cb_user_rooms
 *   cbMatches/{id}        ← cb_matches        (سرّي)
 *   cbViews/{id}          ← cb_match_views    (علني)
 *   cbPrivate/{id}/{uid}  ← cb_hands          (خاص)
 *   cbXp/{id}/{uid}       ← cb_xp_log         (كتابة فقط، دائم)
 *   cbWallet/{uid}        ← cb_coin_log + cb_equipped (قراءة: الرصيد والعناصر والمجهّز)
 *   cbCos/{uid}           ← cb_equipped       (قراءة: المظاهر المرئية للآخرين)
 *   cbCoin/{uid}/{ref}    ← cb_coin_log       (كتابة مرة لكل مرجع)
 *   cbEquip/{uid}         ← cb_equipped
 */
import type { CbStore, CbTx, SweepParams, SweepResult } from './store.ts';

export type Row = Record<string, unknown>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;
export interface CbDb {
  /** ينفّذ fn داخل معاملة SERIALIZABLE. */
  transaction<T>(fn: (query: Query) => Promise<T>): Promise<T>;
}

interface Statement { text: string; params: unknown[] }
const one = (text: string, ...params: unknown[]): Statement => ({
  text,
  params: params.map((p) => (p !== null && typeof p === 'object' ? JSON.stringify(p) : p)),
});
const uuids = (n: number) => `array(select jsonb_array_elements_text($${n}::text::jsonb))::uuid[]`;

interface RoomDoc {
  code: string; hostUid: string; playerUids: string[]; names: Record<string, string>; avatars: Record<string, number>;
  status: string; ready: string[]; startAt: number | null; matchId: string | null; matchNo: number;
  matchPlayers: string[]; rematch: string[]; createdAt: number; updatedAt: number; closedAt: number | null;
}

function select(path: string): Statement {
  const [root, id, uid] = path.split('/');
  if (root === 'cbRooms') {
    return one(`select jsonb_build_object(
      'code', r.code, 'hostUid', r.host_uid, 'status', r.status, 'startAt', r.start_at, 'matchId', r.match_id,
      'matchNo', r.match_no, 'matchPlayers', to_jsonb(r.match_players), 'createdAt', r.created_at, 'updatedAt', r.updated_at, 'closedAt', r.closed_at,
      'playerUids', coalesce((select jsonb_agg(m.user_id order by m.ord) from public.cb_room_members m where m.room_code = r.code), '[]'::jsonb),
      'names', coalesce((select jsonb_object_agg(m.user_id, m.name) from public.cb_room_members m where m.room_code = r.code), '{}'::jsonb),
      'avatars', coalesce((select jsonb_object_agg(m.user_id, m.avatar) from public.cb_room_members m where m.room_code = r.code), '{}'::jsonb),
      'ready', coalesce((select jsonb_agg(m.user_id order by m.ord) from public.cb_room_members m where m.room_code = r.code and m.ready), '[]'::jsonb),
      'rematch', coalesce((select jsonb_agg(m.user_id order by m.ord) from public.cb_room_members m where m.room_code = r.code and m.rematch), '[]'::jsonb)
    ) as data from public.cb_rooms r where r.code = $1`, id);
  }
  if (root === 'cbXpTotal') {
    // مسار افتراضي cbXpTotal/{uid}/{since}: قراءة فقط من cb_xp_log (بلا جدول جديد)
    return one(`select jsonb_build_object('total', coalesce(sum(xp), 0)::bigint,
      'bot', coalesce(sum(xp) filter (where match_id like 'bot-%' and created_at >= $2::bigint), 0)::bigint) as data
      from public.cb_xp_log where user_id = $1`, id, uid);
  }
  if (root === 'cbWallet') {
    return one(`select jsonb_build_object(
      'coins', coalesce((select sum(amount) from public.cb_coin_log where user_id = $1), 0)::bigint,
      'started', exists (select 1 from public.cb_coin_log where user_id = $1 and ref = 'start'),
      'daily', (select max(substr(ref, 7)) from public.cb_coin_log where user_id = $1 and ref like 'daily:%'),
      'items', coalesce((select jsonb_agg(substr(ref, 5) order by created_at) from public.cb_coin_log where user_id = $1 and ref like 'buy:%'), '[]'::jsonb),
      'equipped', coalesce((select jsonb_build_object('back', e.back, 'pic', e.pic, 'frame', e.frame, 'title', e.title) from public.cb_equipped e where e.user_id = $1), '{}'::jsonb)
    ) as data`, id);
  }
  if (root === 'cbCos') return one(`select jsonb_build_object('pic', pic, 'frame', frame, 'title', title) as data from public.cb_equipped where user_id = $1`, id);
  if (root === 'cbUser') return one(`select jsonb_build_object('code', room_code) as data from public.cb_user_rooms where user_id = $1`, id);
  if (root === 'cbMatches') return one(`select jsonb_build_object('code', room_code, 'state', state, 'createdAt', created_at) as data from public.cb_matches where id = $1`, id);
  if (root === 'cbViews') return one(`select jsonb_build_object('code', room_code, 'view', view) as data from public.cb_match_views where match_id = $1`, id);
  if (root === 'cbMatchEnds') return one(`select jsonb_build_object('endedAt', ended_at) as data from public.cb_matches where id = $1 and ended_at is not null`, id);
  if (root === 'cbPrivate') return one('select data from public.cb_hands where match_id = $1 and user_id = $2', id, uid);
  throw new Error(`مسار قراءة غير معروف: ${path}`);
}

function sameKeys(label: string, got: string[], want: string[]): void {
  const a = [...got].sort().join(); const b = [...want].sort().join();
  if (a !== b) throw new Error(`وثيقة الغرفة غير متسقة: ${label}`);
}

function upsert(path: string, data: any): Statement[] {
  const [root, id, uid] = path.split('/');
  if (root === 'cbRooms') {
    const r = data as RoomDoc;
    if (r.code !== id) throw new Error('رمز الغرفة لا يطابق المسار');
    sameKeys('names', Object.keys(r.names), r.playerUids);
    sameKeys('avatars', Object.keys(r.avatars), r.playerUids);
    for (const u of [...r.ready, ...r.rematch]) if (!r.playerUids.includes(u)) throw new Error('جاهزية/إعادة لغير عضو');
    const out: Statement[] = [
      one(`insert into public.cb_rooms (code, host_uid, status, start_at, match_id, match_no, match_players, created_at, updated_at, closed_at)
        values ($1, $2, $3, $4, $5, $6, ${uuids(7)}, $8, $9, $10)
        on conflict (code) do update set host_uid = excluded.host_uid, status = excluded.status, start_at = excluded.start_at,
          match_id = excluded.match_id, match_no = excluded.match_no, match_players = excluded.match_players,
          created_at = excluded.created_at, updated_at = excluded.updated_at, closed_at = excluded.closed_at`,
      r.code, r.hostUid, r.status, r.startAt, r.matchId, r.matchNo, r.matchPlayers, r.createdAt, r.updatedAt, r.closedAt),
      // من لم يعد عضواً (يشمل بقايا غرفة قديمة أُعيد استخدام رمزها)
      one(`delete from public.cb_room_members where room_code = $1 and user_id <> all(${uuids(2)})`, r.code, r.playerUids),
      one(`delete from public.cb_user_rooms where room_code = $1 and user_id <> all(${uuids(2)})`, r.code, r.playerUids),
    ];
    r.playerUids.forEach((u, i) => out.push(one(
      `insert into public.cb_room_members (room_code, user_id, ord, name, avatar, ready, rematch) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (room_code, user_id) do update set ord = excluded.ord, name = excluded.name, avatar = excluded.avatar,
         ready = excluded.ready, rematch = excluded.rematch`,
      r.code, u, i, r.names[u], r.avatars[u], r.ready.includes(u), r.rematch.includes(u))));
    return out;
  }
  if (root === 'cbUser') {
    return [one('insert into public.cb_user_rooms (user_id, room_code) values ($1, $2) on conflict (user_id) do update set room_code = excluded.room_code', id, data.code)];
  }
  if (root === 'cbMatches') {
    return [one('insert into public.cb_matches (id, room_code, state, created_at) values ($1, $2, $3::text::jsonb, $4) on conflict (id) do update set state = excluded.state', id, data.code, data.state, data.createdAt)];
  }
  if (root === 'cbMatchEnds') {
    // يُكتب مرة واحدة: أول وقت نهاية هو المعتمد
    return [one('update public.cb_matches set ended_at = $2 where id = $1 and ended_at is null', id, data.endedAt)];
  }
  if (root === 'cbViews') {
    return [one('insert into public.cb_match_views (match_id, room_code, view) values ($1, $2, $3::text::jsonb) on conflict (match_id) do update set view = excluded.view', id, data.code, data.view)];
  }
  if (root === 'cbXp') {
    // سجل الخبرة دائم ولا يُكتب إلا مرة لكل (مباراة، لاعب)
    return [one(`insert into public.cb_xp_log (match_id, user_id, room_code, match_no, xp, result, withdrew, created_at)
      values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (match_id, user_id) do nothing`,
    id, uid, data.code, data.matchNo, data.xp, data.result, data.withdrew, data.at)];
  }
  if (root === 'cbCoin') {
    // سجل العملات دائم ولا يُكتب إلا مرة لكل مرجع
    return [one('insert into public.cb_coin_log (user_id, ref, amount, created_at) values ($1, $2, $3, $4) on conflict (user_id, ref) do nothing', id, uid, data.amount, data.at)];
  }
  if (root === 'cbEquip') {
    return [one(`insert into public.cb_equipped (user_id, back, pic, frame, title) values ($1, $2, $3, $4, $5)
      on conflict (user_id) do update set back = excluded.back, pic = excluded.pic, frame = excluded.frame, title = excluded.title`,
    id, data.back ?? null, data.pic ?? null, data.frame ?? null, data.title ?? null)];
  }
  if (root === 'cbPrivate') {
    return [one('insert into public.cb_hands (match_id, user_id, data) values ($1, $2, $3::text::jsonb) on conflict (match_id, user_id) do update set data = excluded.data', id, uid, data)];
  }
  throw new Error(`مسار كتابة غير معروف: ${path}`);
}

function remove(path: string): Statement[] {
  const [root, id] = path.split('/');
  if (root === 'cbUser') return [one('delete from public.cb_user_rooms where user_id = $1', id)];
  throw new Error(`مسار حذف غير معروف: ${path}`);
}

// تعارض تسلسل، تعطّل متبادل، أو إدراج متزامن بنفس المفتاح
const RETRY = new Set(['40001', '40P01', '23505']);

export function pgCbStore(db: CbDb, attempts = 8): CbStore {
  const retry = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      try { return await fn(); } catch (e) {
        if (attempt >= attempts || !RETRY.has((e as { code?: string }).code ?? '')) throw e;
        await new Promise((r) => setTimeout(r, Math.random() * 20 * attempt));
      }
    }
  };
  return {
    sweep: (p: SweepParams) => retry(() => db.transaction(async (query) => {
      const rows = await query('select public.cb_sweep($1, $2, $3, $4, $5) as data', [p.now, p.retentionMs, p.idleWaitingMs, p.idlePlayingMs, p.limit]);
      return rows[0].data as SweepResult;
    })),
    async run<T>(fn: (tx: CbTx) => Promise<T>): Promise<T> {
      for (let attempt = 1; ; attempt++) {
        try {
          return await db.transaction(async (query) => {
            const writes: Statement[] = [];
            const value = await fn({
              get: async <D>(path: string) => {
                if (writes.length) throw new Error(`قراءة بعد كتابة: ${path}`);
                const s = select(path);
                return (await query(s.text, s.params))[0]?.data as D | undefined;
              },
              set: (path, data) => void writes.push(...upsert(path, data)),
              delete: (path) => void writes.push(...remove(path)),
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
