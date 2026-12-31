/**
 * فحص ترحيل «قنبلة القط» على Postgres محلي حقيقي (قاعدة مؤقتة cb_test تُنشأ وتُحذف).
 *   TEST_DATABASE_URL=postgresql://user@host:port/postgres npm run test:cb:db
 * لا يلمس أي قاعدة غير تلك التي يشير إليها المتغير. يحتاج psql.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CbPlayService } from '../../functions/_shared/catbomb/play.ts';
import { CbRoomService } from '../../functions/_shared/catbomb/rooms.ts';
import type { CbRoom, RoomView } from '../../functions/_shared/catbomb/rooms.ts';
import { MemoryCbStore } from '../../functions/_shared/catbomb/store.ts';
import type { CbStore } from '../../functions/_shared/catbomb/store.ts';
import { publicView } from '../../functions/_shared/catbomb/view.ts';
import type { PublicView } from '../../functions/_shared/catbomb/view.ts';
import { playBotGame } from '../catbomb/bot.ts';
import { EXPECTED_RETENTION } from '../catbomb/retentionExpected.ts';
import { retentionScenario } from '../catbomb/retentionScenario.ts';
import { seeded } from '../catbomb/helpers.ts';
import { literal, psqlDb, session } from '../psqlDb.ts';
import { pgCbStore } from '../../functions/_shared/catbomb/pgStore.ts';
import { CbWalletService } from '../../functions/_shared/catbomb/wallet.ts';

const admin = process.env.TEST_DATABASE_URL;
if (!admin) throw new Error('حدّد TEST_DATABASE_URL');
const DB = 'cb_test';
const url = Object.assign(new URL(admin), { pathname: `/${DB}` }).toString();
const MIGRATION = process.env.CB_MIGRATION ?? 'supabase/migrations/20261222000000_catbomb.sql';
const XP_MIGRATION = process.env.CB_XP_MIGRATION ?? 'supabase/migrations/20261223000000_catbomb_xp.sql';
const WALLET_MIGRATION = process.env.CB_WALLET_MIGRATION ?? 'supabase/migrations/20261231000000_catbomb_wallet.sql';
const OLD = ['supabase/migrations/20261213000000_sakkha.sql', 'supabase/migrations/20261215000000_social.sql'];

let sql: ReturnType<typeof session>;
const rows = (q: string) => sql.run(q);
const val = async (q: string) => (await rows(q))[0];

/** SQL بصلاحيات لاعب كما تفعل واجهة Supabase (ثم تراجع). */
async function as(uid: string | null, q: string) {
  await rows('begin');
  try {
    await rows(uid ? 'set local role authenticated' : 'set local role anon');
    await rows(`select set_config('request.jwt.claim.sub', ${literal(uid ?? '')}, true)`);
    return await rows(q);
  } finally {
    await rows('rollback');
  }
}
const nobody = () => '00000000-0000-4000-8000-0000000000ff';
const denied = (uid: string | null, q: string) => expect(as(uid, q)).rejects.toMatchObject({ code: '42501' });

/** يشغّل جمل داخل معاملة ويعيد رمز الخطأ (عند الجملة أو عند COMMIT) أو 'ok'. */
async function tryTx(...stmts: string[]): Promise<string> {
  await rows('begin');
  try {
    for (const s of stmts) await rows(s);
    await rows('commit');
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? 'unknown';
  } finally {
    await rows('rollback').catch(() => {});
  }
}

const U = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
let userSeq = 1000;
const nu = () => U(userSeq++);
interface M { uid?: string; ready?: boolean; rematch?: boolean; name?: string; avatar?: number; ord?: number; ptr?: boolean }
interface RoomOpts { status?: string; host?: string; start_at?: number | null; match_id?: string | null; match_no?: number; closed_at?: number | null; updated_at?: number; members?: M[] }
/** جمل إنشاء غرفة (وأعضائها ومؤشراتهم، ما لم تكن مغلقة أو ptr:false). أول عضو هو المضيف ما لم يُحدَّد. */
function R(code: string, o: RoomOpts = {}): { stmts: string[]; uids: string[] } {
  const members = (o.members ?? [{}]).map((m) => ({ ...m, uid: m.uid ?? nu() }));
  const status = o.status ?? 'waiting';
  const closedAt = o.closed_at === undefined ? (status === 'closed' ? 5 : null) : o.closed_at;
  const stmts = [`insert into cb_rooms (code, host_uid, status, start_at, match_id, match_no, closed_at, created_at, updated_at) values (${literal(code)}, '${o.host ?? members[0]?.uid ?? nu()}', ${literal(status)}, ${literal(o.start_at ?? null)}, ${literal(o.match_id ?? null)}, ${o.match_no ?? 0}, ${literal(closedAt)}, 1, ${o.updated_at ?? 1})`];
  members.forEach((m, i) => {
    stmts.push(`insert into cb_room_members (room_code, user_id, ord, name, avatar, ready, rematch) values (${literal(code)}, '${m.uid}', ${m.ord ?? i}, ${literal(m.name ?? `ل${i}`)}, ${m.avatar ?? 0}, ${m.ready ?? false}, ${m.rematch ?? false})`);
    if (status !== 'closed' && m.ptr !== false) stmts.push(`insert into cb_user_rooms (user_id, room_code) values ('${m.uid}', ${literal(code)})`);
  });
  return { stmts, uids: members.map((m) => m.uid) };
}
const tryRoom = (code: string, o: RoomOpts = {}) => tryTx(...R(code, o).stmts);
const many = (n: number, o: M = {}): M[] => Array.from({ length: n }, () => ({ ...o }));

const SNAPSHOT = `select md5(string_agg(x, '|' order by x)) from (
  select 'col:' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable as x from information_schema.columns where table_schema = 'public' and table_name not like 'cb\\_%'
  union all select 'con:' || conrelid::regclass || ':' || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace and conrelid::regclass::text not like 'cb\\_%'
  union all select 'pol:' || tablename || ':' || policyname || ':' || coalesce(qual, '') || coalesce(with_check, '') from pg_policies where schemaname = 'public' and tablename not like 'cb\\_%'
  union all select 'idx:' || indexdef from pg_indexes where schemaname = 'public' and tablename not like 'cb\\_%'
  union all select 'grant:' || table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name not like 'cb\\_%'
  union all select 'trg:' || tgname from pg_trigger where not tgisinternal and tgrelid::regclass::text not like 'cb\\_%'
  union all select 'fn:' || proname from pg_proc where pronamespace = 'public'::regnamespace and proname not like 'cb\\_%'
  union all select 'pub:' || tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename not like 'cb\\_%'
) t`;
let sakkhaBefore = '';

beforeAll(async () => {
  const root = session(admin);
  await root.run(`drop database if exists ${DB} with (force)`);
  await root.run(`create database ${DB}`);
  await root.close();
  sql = session(url);
  for (const file of ['supabase/tests/shim.sql', ...OLD]) await rows(`\\i ${file}\nselect 1`);
  sakkhaBefore = await val(SNAPSHOT);
  await rows(`\\i ${MIGRATION}\nselect 1`);
  expect(await val(`select count(*) from pg_tables where schemaname = 'public' and tablename like 'cb\\_%'`)).toBe('6');
  await rows(`\\i ${XP_MIGRATION}\nselect 1`);
  expect(await val(`select count(*) from pg_tables where schemaname = 'public' and tablename like 'cb\\_%'`)).toBe('7');
  await rows(`\\i ${WALLET_MIGRATION}\nselect 1`);
  expect(await val(`select count(*) from pg_tables where schemaname = 'public' and tablename like 'cb\\_%'`)).toBe('9');
}, 60_000);

afterAll(() => sql?.close());

// ───────────── الهيكل والعزل ─────────────
describe('الهيكل والعزل عن صكّها', () => {
  it('الترحيل لا يغيّر شيئاً من جداول صكّها ودوالها وسياساتها وصلاحياتها', async () => {
    expect(await val(SNAPSHOT)).toBe(sakkhaBefore);
  });
  it('كل كائن جديد بالبادئة cb_، ولا مفتاح أجنبي يعبر بين العالمين', async () => {
    expect(await val(`select count(*) from pg_constraint where contype = 'f' and ((conrelid::regclass::text like 'cb\\_%') <> (confrelid::regclass::text like 'cb\\_%'))`)).toBe('0');
    expect(Number(await val(`select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','i') and c.relname like 'cb\\_%'`))).toBeGreaterThan(6);
    expect(await val(`select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'cb\\_%'`)).toBe('6');
    const text = readFileSync(MIGRATION, 'utf8');
    // لا يشير الملف إلى أي جدول من صكّها
    for (const t of ['users', 'rooms', 'presence', 'matches', 'hands', 'match_events', 'player_stats', 'match_secrets', 'matchmaking', 'profiles', 'friendships', 'invites']) {
      expect(text, t).not.toMatch(new RegExp(`public\\.${t}\\b`));
    }
  });
  it('RLS مفعّل على الجداول الستة، والدوال الحساسة محكمة المسار، ولا تنفيذ لغير المصرّح', async () => {
    expect(await rows(`select relname from pg_class where relnamespace = 'public'::regnamespace and relname like 'cb\\_%' and relkind = 'r' and not relrowsecurity`)).toEqual([]);
    expect(await val(`select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'cb\\_%' and (proconfig is null or not proconfig::text like '%search_path=%')`)).toBe('0');
    expect(await val(`select has_function_privilege('anon', 'public.cb_is_member(text)', 'execute')`)).toBe('f');
    expect(await val(`select has_function_privilege('authenticated', 'public.cb_check_room(text)', 'execute')`)).toBe('f');
    expect(await val(`select has_function_privilege('authenticated', 'public.cb_is_member(text)', 'execute')`)).toBe('t');
  });
  it('صلاحيات العميل: قراءة فقط على أربعة جداول وسجل الخبرة (صاحبه وحده)، ولا شيء على السرّي والمؤشر', async () => {
    expect(await rows(`select grantee || ':' || table_name || ':' || privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name like 'cb\\_%' and grantee in ('anon','authenticated') order by 1`))
      .toEqual(['authenticated:cb_hands:SELECT', 'authenticated:cb_match_views:SELECT', 'authenticated:cb_room_members:SELECT', 'authenticated:cb_rooms:SELECT', 'authenticated:cb_xp_log:SELECT']);
  });
  it('النشر اللحظي يضيف الجداول الأربعة للقراءة فقط', async () => {
    expect(await rows(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'cb\\_%' order by 1`))
      .toEqual(['cb_hands', 'cb_match_views', 'cb_room_members', 'cb_rooms']);
  });
  it('مفاتيح أجنبية مفهرسة (لا unindexed foreign keys)', async () => {
    const q = `select c.conrelid::regclass || '.' || a.attname from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.conrelid::regclass::text like 'cb\\_%' and not exists (
        select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])`;
    expect(await rows(q)).toEqual([]);
  });
});

// ───────────── القيود (مباشرة على SQL) ─────────────
describe('القيود على مستوى القاعدة', () => {
  it('رمز الغرفة: حرف مسموح + 4 أرقام فقط', async () => {
    expect(await tryRoom('K4821')).toBe('ok');
    for (const bad of ['I4821', 'L4821', 'O4821', 'k4821', 'K482', 'K48211', '44821', 'KK821', 'K482a']) {
      expect(await tryRoom(bad), bad).toBe('23514');
    }
  });
  it('الحالة صالحة، والإغلاق يتطلب closed_at والعكس، والعدّ التنازلي في الانتظار فقط، وربط المباراة متسق', async () => {
    expect(await tryRoom('B1111', { status: 'paused' })).toBe('23514');
    expect(await tryRoom('B1112', { status: 'closed', start_at: 5 })).toBe('23514');
    expect(await tryRoom('B1113', { status: 'closed', closed_at: null })).toBe('23514');   // مغلقة بلا وقت إغلاق
    expect(await tryRoom('B1114', { closed_at: 5 })).toBe('23514');                        // وقت إغلاق وهي مفتوحة
    expect(await tryRoom('B1115', { match_id: 'ghost', match_no: 0 })).toBe('23514');      // مباراة برقم 0
    expect(await tryRoom('B1116', { status: 'playing' })).toBe('23514');                   // لعب بلا مباراة
    expect(await tryRoom('B1117', { match_id: 'ghost', match_no: 1 })).toBe('23503');      // مباراة غير موجودة (عند الإتمام)
    expect(await tryRoom('B1118', { match_no: 3 })).toBe('ok');                            // غرفة انتظار بعد مباريات سابقة حُذفت
  });
  it('الحد الأقصى 6 أعضاء، وترتيب فريد ومتصل، والاسم والصورة ضمن حدودهما', async () => {
    expect(await tryRoom('M1000', { members: many(6) })).toBe('ok');
    expect(await tryRoom('M1001', { members: many(7) })).toBe('23514');                           // السابع ord=6
    expect(['23505', '23514']).toContain(await tryRoom('M1002', { members: [{ ord: 0 }, { ord: 0 }] }));
    expect(await tryRoom('M1003', { members: [{ ord: 0 }, { ord: 2 }] })).toBe('23514');         // فجوة في الترتيب
    expect(await tryRoom('M1004', { members: [{ name: '' }] })).toBe('23514');
    expect(await tryRoom('M1005', { members: [{ name: 'ا'.repeat(21) }] })).toBe('23514');
    expect(await tryRoom('M1006', { members: [{ name: 'ا'.repeat(20) }] })).toBe('ok');
    expect(await tryRoom('M1007', { members: [{ avatar: 10 }] })).toBe('23514');
    expect(await tryRoom('M1008', { members: [{ avatar: -1 }] })).toBe('23514');
    const dup = nu();
    expect(await tryRoom('M1009', { members: [{ uid: dup, ord: 0 }, { uid: dup, ord: 1 }] })).toBe('23505'); // عضو مكرر
  });
  it('ثوابت الإتمام: مفتوحة بلا أعضاء، مضيف غريب، عدّ مع غير جاهز، جاهزية/إعادة في غير مرحلتها', async () => {
    expect(await tryRoom('V1000', { members: [] })).toBe('23514');
    expect(await tryRoom('V1001', { host: nu() })).toBe('23514');
    expect(await tryRoom('V1002', { status: 'closed', members: [] })).toBe('ok');                  // المغلقة قد تكون فارغة
    expect(await tryRoom('V1003', { start_at: 9, members: [{ ready: true }] })).toBe('23514');     // عدّ ولاعب واحد
    expect(await tryRoom('V1004', { start_at: 9, members: [{ ready: true }, {}] })).toBe('23514'); // أحدهم غير جاهز
    expect(await tryRoom('V1005', { start_at: 9, members: [{ ready: true }, { ready: true }] })).toBe('ok');
    expect(await tryRoom('V1006', { status: 'closed', members: [{ ready: true }] })).toBe('23514');
    expect(await tryRoom('V1007', { members: [{ rematch: true }] })).toBe('23514');
  });
  it('الاتجاهان: عضو في غرفة مفتوحة بلا مؤشر مرفوض، ومؤشر إلى غرفة مفتوحة بلا عضوية مرفوض', async () => {
    expect(await tryRoom('P1000')).toBe('ok');
    expect(await tryRoom('P1001', { members: [{ ptr: false }] })).toBe('23514');          // عضو بلا مؤشر
    const x = nu();
    expect(await tryTx(...R('P1002', { members: [{}] }).stmts, `insert into cb_user_rooms (user_id, room_code) values ('${x}', 'P1002')`)).toBe('23514'); // مؤشر بلا عضوية
    expect(await tryTx(`insert into cb_user_rooms (user_id, room_code) values ('${nu()}', 'P9999')`)).toBe('23503'); // غرفة غير موجودة
    // حذف المؤشر وحده (والعضو باقٍ في غرفة مفتوحة) مرفوض
    const lone = R('P1005');
    expect(await tryTx(...lone.stmts)).toBe('ok');
    expect(await tryTx(`delete from cb_user_rooms where user_id = '${lone.uids[0]}'`)).toBe('23514');
    expect(await tryRoom('P1003', { status: 'closed', members: [{ ptr: false }] })).toBe('ok');   // أعضاء مغلقة بلا مؤشر مقبولون
    const stale = nu();
    expect(await tryTx(...R('P1004', { status: 'closed', members: [{ uid: stale }] }).stmts, `insert into cb_user_rooms (user_id, room_code) values ('${stale}', 'P1004')`)).toBe('ok'); // مؤشر قديم إلى مغلقة
  });
  it('لاعب واحد لا يكون عضواً فعلياً في غرفتين مفتوحتين (بأي ترتيب أو تحايل)', async () => {
    const x = nu();
    // غرفتان وعضو واحد بمؤشرين: يرفضه المفتاح الأساسي للمؤشر
    expect(await tryTx(...R('Q1000', { members: [{ uid: x }] }).stmts, ...R('Q1001', { members: [{ uid: x }] }).stmts)).toBe('23505');
    // عضويتان ومؤشر واحد: ترفضه ثوابت الإتمام
    expect(await tryTx(...R('Q1002', { members: [{ uid: x }] }).stmts, ...R('Q1003', { members: [{ uid: x, ptr: false }] }).stmts)).toBe('23514');
    // مؤشر واحد وعضوية في غرفة مفتوحة أخرى كانت سليمة: نقل المؤشر وحده يُسقط الاتساق
    const y = nu();
    await tryTx(...R('Q1004', { members: [{ uid: y }, {}] }).stmts);
    expect(await tryTx(...R('Q1005', { members: [{ uid: nu(), ptr: true }] }).stmts, `update cb_user_rooms set room_code = 'Q1005' where user_id = '${y}'`)).toBe('23514');
    expect(await val(`select room_code from cb_user_rooms where user_id = '${y}'`)).toBe('Q1004');
    // عضو في مغلقة ثم غرفة مفتوحة: مقبول (المغلقة لا تُحسب)
    const z = nu();
    expect(await tryTx(...R('Q1006', { status: 'closed', members: [{ uid: z }] }).stmts, ...R('Q1007', { members: [{ uid: z }] }).stmts)).toBe('ok');
  });
  it('مغادرة ثم دخول غرفة أخرى ذرّياً: تبقى القديمة لمن فيها، ويفشل كل شيء لو نُسي خطوة', async () => {
    const [a, b, c] = [nu(), nu(), nu()];
    expect(await tryTx(...R('X1000', { members: [{ uid: a }, { uid: b }] }).stmts, ...R('X1001', { members: [{ uid: c }] }).stmts)).toBe('ok');
    const move = [
      `delete from cb_room_members where room_code = 'X1000' and user_id = '${a}'`,
      `update cb_room_members set ord = 0 where room_code = 'X1000' and user_id = '${b}'`,
      `update cb_rooms set host_uid = '${b}' where code = 'X1000'`,
      `update cb_user_rooms set room_code = 'X1001' where user_id = '${a}'`,
      `insert into cb_room_members (room_code, user_id, ord, name) values ('X1001', '${a}', 1, 'أ')`,
    ];
    // ينقص خطوة (المؤشر لم يُنقل) ⇒ فشل كامل وتراجع
    expect(await tryTx(...move.filter((_, i) => i !== 3))).toBe('23514');
    expect(await val(`select count(*) from cb_room_members where user_id = '${a}'`)).toBe('1');
    expect(await val(`select room_code from cb_room_members where user_id = '${a}'`)).toBe('X1000');
    // ينقص خطوة (العضوية القديمة باقية) ⇒ فشل
    expect(await tryTx(...move.filter((_, i) => i !== 0 && i !== 1 && i !== 2))).toBe('23514');
    // كاملة ⇒ نجاح
    expect(await tryTx(...move)).toBe('ok');
    expect(await rows(`select user_id from cb_room_members where room_code = 'X1000'`)).toEqual([b]);
    expect(await rows(`select user_id from cb_room_members where room_code = 'X1001' order by ord`)).toEqual([c, a]);
    expect(await val(`select room_code from cb_user_rooms where user_id = '${a}'`)).toBe('X1001');
  });
  it('حذف الغرفة يحذف أعضاءها ومؤشراتها (cascade) دون ترك أيتام', async () => {
    expect(await tryRoom('D1000')).toBe('ok');
    expect(await tryTx(`delete from cb_rooms where code = 'D1000'`)).toBe('ok');
    expect(await val(`select count(*) from cb_room_members where room_code = 'D1000'`)).toBe('0');
    expect(await val(`select count(*) from cb_user_rooms where room_code = 'D1000'`)).toBe('0');
  });
  it('حذف مباراة: غرفة مغلقة تشير إليها يصير match_id فيها null دون كسر القيود، وغرفة مفتوحة تشير إليها تمنع الحذف', async () => {
    const ins = (id: string) => `insert into cb_matches (id, room_code, state, created_at, ended_at) values ('${id}', 'N0000', '{}', 1, 2)`;
    expect(await tryTx(ins('del-closed'), ...R('N1000', { status: 'closed', match_id: 'del-closed', match_no: 2, members: [] }).stmts)).toBe('ok');
    expect(await tryTx(`delete from cb_matches where id = 'del-closed'`)).toBe('ok');
    expect(await val(`select coalesce(match_id, 'NULL') || ':' || match_no || ':' || status from cb_rooms where code = 'N1000'`)).toBe('NULL:2:closed');
    // غرفة تلعب: الحذف المباشر يفشل ولا يُترك صف بلا مباراة
    expect(await tryTx(ins('del-open'), ...R('N1001', { status: 'playing', match_id: 'del-open', match_no: 1 }).stmts)).toBe('ok');
    expect(await tryTx(`delete from cb_matches where id = 'del-open'`)).toBe('23514');
    expect(await val(`select match_id from cb_rooms where code = 'N1001'`)).toBe('del-open');
    expect(await tryTx(`delete from cb_rooms where code = 'N1001'`, `delete from cb_matches where id = 'del-open'`)).toBe('ok');
  });
  it('cb_sweep لا ينفَّذ من العميل ولا من anon', async () => {
    await denied(nobody(), `select public.cb_sweep(1, 1, 1, 1, 1)`);
    await denied(null, `select public.cb_sweep(1, 1, 1, 1, 1)`);
  });
  it('cb_sweep على بيانات مباشرة: لا يحذف الجارية، ويحذف اليتيمة القديمة، ويحترم الحد', async () => {
    const T = 1_000_000_000;
    const ins = (id: string, created: number, ended: number | null) => `insert into cb_matches (id, room_code, state, created_at, ended_at) values ('${id}', 'S0000', '{}', ${created}, ${literal(ended)})`;
    const D7 = 7 * 24 * 3_600_000;
    // جارية قديمة مرتبطة بغرفة مفتوحة (جدّ قديم): لا تُحذف مهما كان عمرها
    await tryTx(ins('live-old', 1, null), ...R('S1000', { status: 'playing', match_id: 'live-old', match_no: 1, updated_at: T + D7 - 200 }).stmts);
    // يتيمة غير منتهية (قديمة أو حديثة): لا تُحذف أبداً. منتهية قديمة: تُحذف، وحديثة: تبقى
    // مباراة منتهية منذ زمن لكن غرفتها «finished» ما زالت حية (نبضات): تبقى المباراة ولا يفشل التنظيف
    await tryTx(ins('fin-old', 1, 5), ...R('S1001', { status: 'finished', match_id: 'fin-old', match_no: 1, updated_at: T + D7 - 200 }).stmts);
    await tryTx(ins('orphan-old', 1, null), ins('orphan-new', T, null), ins('end-old', 1, 5), ins('end-new', 1, T - 10));
    const res = JSON.parse(await val(`select public.cb_sweep(${T + D7 - 100}, ${D7}, 30000000, 30000000, 100)`));
    expect(res.matches).toBe(1);                      // end-old فقط (منتهية منذ أكثر من 7 أيام)
    expect(await rows(`select id from cb_matches where id in ('live-old','fin-old','orphan-old','orphan-new','end-old','end-new') order by id`)).toEqual(['end-new', 'fin-old', 'live-old', 'orphan-new', 'orphan-old']);
    // وبعد سنة كاملة: اليتيمتان غير المنتهيتان والجارية القديمة ما زالت كلها باقية
    const later = JSON.parse(await val(`select public.cb_sweep(${T + 365 * 24 * 3_600_000}, ${D7}, 1e15::bigint, 1e15::bigint, 100)`));
    expect(await rows(`select id from cb_matches where id in ('live-old','orphan-old','orphan-new') order by id`)).toEqual(['live-old', 'orphan-new', 'orphan-old']);
    expect(later.matches).toBe(1);                    // end-new فقط؛ fin-old محمية بغرفة مفتوحة
    // تنظيف بيانات الاختبار المباشر
    expect(await tryTx(`delete from cb_rooms where code in ('S1000', 'S1001')`, `delete from cb_matches where id in ('live-old','fin-old','orphan-new','orphan-old','end-new')`)).toBe('ok');
  });
});

// ───────────── خدمة الغرف فوق Postgres ─────────────
const db = psqlDb(url);
const pg: CbStore = pgCbStore(db, 25);
const clock = { t: 5_000_000 };
let idSeq = 0;
const mkSvc = (store: CbStore, seed: number, ids?: { n: number }, noSweep = false) => {
  const rng = seeded(seed);
  const counter = ids ?? { n: 0 };
  return new CbRoomService({ store, now: () => clock.t, randomInt: (n) => rng.int(n), newId: () => `m${seed}-${++counter.n}-${++idSeq}`, noSweep });
};
const errCode = (p: Promise<unknown>) => p.then(() => 'no-error', (e: { code: string }) => e.code);
const getDoc = <T,>(store: CbStore, path: string) => store.run((tx) => tx.get<T>(path));

describe('CbRoomService فوق جداول الترحيل', () => {
  it('دورة كاملة: إنشاء، انضمام، جاهزية، عدّ 3 ثوانٍ، بدء، مباراة بجلوس عشوائي، وإبقاء الأسرار خارج العلني', async () => {
    const svc = mkSvc(pg, 11);
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    const { code } = await svc.createRoom(a, 'سالم', { avatar: 3 });
    await svc.joinRoom(b, 'نورة', code, 4);
    await svc.joinRoom(c, 'فهد', code);
    expect(await val(`select count(*) from cb_room_members where room_code = ${literal(code)}`)).toBe('3');
    for (const u of [a, b, c]) await svc.setReady(u, code, true);
    const room = await getDoc<CbRoom>(pg, `cbRooms/${code}`);
    expect(room!.ready).toEqual([a, b, c]);
    expect(room!.startAt).toBe(clock.t + 3000);
    expect(await errCode(svc.startMatch(a, code))).toBe('not-ready'); // قبل انتهاء العدّ
    clock.t += 3000;
    const { matchId } = await svc.startMatch(b, code);
    expect(await val(`select status || ':' || match_no || ':' || cardinality(match_players) from cb_rooms where code = ${literal(code)}`)).toBe('playing:1:3');
    expect(await val(`select count(*) from cb_hands where match_id = ${literal(matchId)}`)).toBe('3');
    // لا رزمة ولا أيدي في الجدول العلني
    expect(await val(`select count(*) from cb_match_views where match_id = ${literal(matchId)} and (view ? 'deck' or view ? 'hand' or view::text like '%"peek"%')`)).toBe('0');
    expect(await val(`select state ? 'deck' from cb_matches where id = ${literal(matchId)}`)).toBe('t');
    const view = await svc.getRoomView(a, code);
    expect(view.role).toBe('player');
    expect(view.me!.hand).toHaveLength(6);
  }, 60_000);

  it('مؤشر الغرفة الواحدة: لا إنشاء ولا انضمام وأنت في غرفة، والمغادرة تحرّرك', async () => {
    const svc = mkSvc(pg, 12);
    const [a, b] = [randomUUID(), randomUUID()];
    const { code } = await svc.createRoom(a, 'أ');
    const { code: other } = await svc.createRoom(b, 'ب');
    expect(await errCode(svc.joinRoom(a, 'أ', other))).toBe('in-other-room');
    expect(await errCode(svc.createRoom(a, 'أ'))).toBe('in-other-room');
    await svc.leaveRoom(a, code);
    expect(await val(`select count(*) from cb_user_rooms where user_id = '${a}'`)).toBe('0');
    expect((await svc.joinRoom(a, 'أ', other)).code).toBe(other);
  }, 60_000);

  it('تزامن: إنشاءان لنفس اللاعب ⇒ غرفة واحدة فقط ومحاولة تفشل in-other-room', async () => {
    const svc = mkSvc(pg, 13);
    const u = randomUUID();
    const res = await Promise.allSettled([svc.createRoom(u, 'س'), svc.createRoom(u, 'س')]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(((res.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason as { code: string }).code).toBe('in-other-room');
    expect(await val(`select count(*) from cb_room_members where user_id = '${u}'`)).toBe('1');
    expect(await val(`select count(*) from cb_user_rooms where user_id = '${u}'`)).toBe('1');
  }, 60_000);

  it('تزامن: انضمام نفس اللاعب إلى غرفتين مختلفتين ⇒ عضوية واحدة فقط', async () => {
    const svc = mkSvc(pg, 14);
    const [h1, h2, u] = [randomUUID(), randomUUID(), randomUUID()];
    const { code: c1 } = await svc.createRoom(h1, 'م1');
    const { code: c2 } = await svc.createRoom(h2, 'م2');
    const res = await Promise.allSettled([svc.joinRoom(u, 'س', c1), svc.joinRoom(u, 'س', c2)]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await val(`select count(*) from cb_room_members where user_id = '${u}'`)).toBe('1');
    expect(await val(`select count(*) from cb_user_rooms where user_id = '${u}'`)).toBe('1');
  }, 60_000);

  it('تزامن: سبعة ينضمون لغرفة فيها مضيف ⇒ يدخل 5 فقط، والباقون room-full، والغرفة 6 أعضاء بترتيب متصل', async () => {
    const svc = mkSvc(pg, 15);
    const host = randomUUID();
    const { code } = await svc.createRoom(host, 'مضيف');
    const joiners = Array.from({ length: 7 }, () => randomUUID());
    const res = await Promise.allSettled(joiners.map((u, i) => svc.joinRoom(u, `ل${i}`, code)));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    expect(res.filter((r) => r.status === 'rejected').map((r) => ((r as PromiseRejectedResult).reason as { code: string }).code)).toEqual(['room-full', 'room-full']);
    expect(await val(`select count(*) || ':' || max(ord) from cb_room_members where room_code = ${literal(code)}`)).toBe('6:5');
  }, 120_000);

  it('تزامن: بدء متكرر ومتزامن ينشئ مباراة واحدة فقط', async () => {
    const svc = mkSvc(pg, 16);
    const [a, b] = [randomUUID(), randomUUID()];
    const { code } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', code);
    await Promise.all([svc.setReady(a, code, true), svc.setReady(b, code, true)]); // جاهزية متزامنة
    expect(await val(`select (start_at is not null)::text from cb_rooms where code = ${literal(code)}`)).toBe('true');
    clock.t += 3000;
    const res = await Promise.all([a, b, a, b].map((u) => svc.startMatch(u, code)));
    expect(new Set(res.map((r) => r.matchId)).size).toBe(1);
    expect(await val(`select count(*) from cb_matches where room_code = ${literal(code)}`)).toBe('1');
  }, 120_000);

  it('إعادة استخدام رمز غرفة أُغلقت بالهجر مع بقاء مؤشرات قديمة: لا تعارض ولا تسرّب أعضاء قدامى', async () => {
    const fixed = mkSvc(pg, 17);
    const fixedCode = new CbRoomService({ store: pg, now: () => clock.t, randomInt: () => 0, newId: () => `z${++idSeq}` });
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    const { code } = await fixedCode.createRoom(a, 'أ');      // دائماً A0000
    expect(code).toBe('A0000');
    await fixedCode.joinRoom(b, 'ب', code);
    clock.t += 31 * 60_000;                                   // تُهجر
    expect(await errCode(fixedCode.getRoomView(a, code))).toBe('no-room'); // تُغلق كسولاً، والمؤشران يبقيان قديمين
    expect(await val(`select status from cb_rooms where code = 'A0000'`)).toBe('closed');
    expect(await val(`select count(*) from cb_user_rooms where room_code = 'A0000'`)).toBe('2');
    const again = await fixedCode.createRoom(c, 'ج');         // يعيد الرمز نفسه
    expect(again.code).toBe('A0000');
    expect(await rows(`select user_id from cb_room_members where room_code = 'A0000'`)).toEqual([c]);
    expect(await rows(`select user_id from cb_user_rooms where room_code = 'A0000'`)).toEqual([c]); // نُظّفت المؤشرات القديمة
    // القدامى أحرار الآن
    const fresh = await fixed.createRoom(a, 'أ');
    expect(fresh.code).not.toBe('A0000');
  }, 60_000);

  it('RLS على مباراة حقيقية: اللاعب يرى غرفته وصفه، والغريب لا شيء، والسرّي والمؤشر محجوبان', async () => {
    const svc = mkSvc(pg, 18);
    const [a, b, s] = [randomUUID(), randomUUID(), randomUUID()];
    const { code } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', code);
    await svc.setReady(a, code, true); await svc.setReady(b, code, true);
    clock.t += 3000;
    const { matchId } = await svc.startMatch(a, code);
    const count = async (uid: string | null, t: string) => Number((await as(uid, `select count(*) from ${t}`))[0]);
    expect(await count(a, 'cb_rooms')).toBeGreaterThanOrEqual(1);
    expect(await as(a, `select code from cb_rooms where code = ${literal(code)}`)).toEqual([code]);
    expect(await as(s, `select code from cb_rooms where code = ${literal(code)}`)).toEqual([]);
    expect(await as(s, `select user_id from cb_room_members where room_code = ${literal(code)}`)).toEqual([]);
    expect((await as(a, `select user_id from cb_room_members where room_code = ${literal(code)} order by ord`))).toEqual([a, b]);
    expect(await as(a, `select match_id from cb_match_views where match_id = ${literal(matchId)}`)).toEqual([matchId]);
    expect(await as(s, `select match_id from cb_match_views where match_id = ${literal(matchId)}`)).toEqual([]);
    // يدي أنا فقط
    expect(await as(a, `select user_id from cb_hands where match_id = ${literal(matchId)}`)).toEqual([a]);
    expect(await as(b, `select user_id from cb_hands where match_id = ${literal(matchId)}`)).toEqual([b]);
    expect(await as(s, `select user_id from cb_hands where match_id = ${literal(matchId)}`)).toEqual([]);
    // السرّي والمؤشر ممنوعان على الجميع
    for (const uid of [a, s, null]) {
      await denied(uid, 'select * from cb_matches');
      await denied(uid, 'select * from cb_user_rooms');
    }
    for (const t of ['cb_rooms', 'cb_room_members', 'cb_match_views', 'cb_hands']) await denied(null, `select * from ${t}`);
    // لا كتابة من العميل في أي جدول
    await denied(a, `update cb_rooms set status = 'closed'`);
    await denied(a, `update cb_room_members set ready = true`);
    await denied(a, `delete from cb_room_members`);
    await denied(a, `insert into cb_hands (match_id, user_id, data) values ('x', '${a}', '{}')`);
    await denied(a, `update cb_match_views set view = '{}'`);
    await denied(a, `insert into cb_user_rooms (user_id, room_code) values ('${a}', 'A1111')`);
    // المتفرج (مُقصى) يرى الصورة العلنية؛ بعد المغادرة لا يرى شيئاً
    await pg.run(async (tx) => {
      const cur = (await tx.get<{ code: string; view: PublicView }>(`cbViews/${matchId}`))!;
      tx.set(`cbViews/${matchId}`, { code: cur.code, view: { ...cur.view, players: cur.view.players.map((p) => (p.uid === b ? { ...p, status: 'bomb', exitIndex: 1, handCount: 0 } : p)) } });
    });
    expect((await svc.getRoomView(b, code)).role).toBe('spectator');
    expect(await as(b, `select match_id from cb_match_views where match_id = ${literal(matchId)}`)).toEqual([matchId]);
    await svc.leaveRoom(b, code);
    expect(await as(b, `select match_id from cb_match_views where match_id = ${literal(matchId)}`)).toEqual([]);
    expect(await as(b, 'select code from cb_rooms')).toEqual([]);
    // بعد نهاية المباراة تُغلق الأيدي وتبقى الصورة العلنية لمن في الغرفة
    const final = playBotGame(2, 99).state;
    const v = publicView(final); v.players = v.players.map((p, i) => ({ ...p, uid: [a, b][i] }));
    await pg.run(async (tx) => { tx.set(`cbViews/${matchId}`, { code, view: v }); });
    await svc.onMatchEnded(code);
    expect(await val(`select status from cb_rooms where code = ${literal(code)}`)).toBe('finished');
    expect(await as(a, `select user_id from cb_hands where match_id = ${literal(matchId)}`)).toEqual([]);
    expect(await as(a, `select match_id from cb_match_views where match_id = ${literal(matchId)}`)).toEqual([matchId]);
  }, 120_000);
});

// ───────────── الخروج والدخول والاحتفاظ على Postgres ─────────────
describe('خروج اللاعب ودخوله غرفة جديدة، والاحتفاظ بالبيانات', () => {
  const countOf = (table: string, where: string) => val(`select count(*) from ${table} where ${where}`);

  it('يغادر ثم يدخل غرفة جديدة: عضويته ومؤشره القديمان يُحذفان ذرّياً وتبقى القديمة لمن فيها', async () => {
    const svc = mkSvc(pg, 31, undefined, true);
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    const { code: r1 } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', r1);
    await svc.setReady(a, r1, true); await svc.setReady(b, r1, true);
    expect(await errCode(svc.createRoom(a, 'أ'))).toBe('in-other-room');
    expect(await errCode(svc.joinRoom(a, 'أ', r1))).toBe('no-error'); // عودته لغرفته نفسها مقبولة
    await svc.leaveRoom(a, r1);
    expect(await countOf('cb_room_members', `user_id = '${a}'`)).toBe('0');
    expect(await countOf('cb_user_rooms', `user_id = '${a}'`)).toBe('0');
    expect(await rows(`select user_id from cb_room_members where room_code = ${literal(r1)}`)).toEqual([b]);
    expect(await val(`select host_uid || ':' || status || ':' || coalesce(start_at::text, 'null') from cb_rooms where code = ${literal(r1)}`)).toBe(`${b}:waiting:null`);
    const { code: r2 } = await svc.createRoom(c, 'ج');
    await svc.joinRoom(a, 'أ', r2);
    expect(await val(`select room_code from cb_user_rooms where user_id = '${a}'`)).toBe(r2);
    expect(await rows(`select user_id from cb_room_members where room_code = ${literal(r1)}`)).toEqual([b]);
    await invariantSweep();
  }, 60_000);

  it('غرفة مهجورة لم تُغلق: الانضمام إلى أخرى يخرجه منها ذرّياً وتبقى لمن فيها', async () => {
    const svc = mkSvc(pg, 32, undefined, true);
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    const { code: old } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', old);
    clock.t += 31 * 60_000;
    expect(await val(`select status from cb_rooms where code = ${literal(old)}`)).toBe('waiting');
    const { code: host } = await svc.createRoom(c, 'ج');
    await svc.joinRoom(a, 'أ', host);
    expect(await val(`select room_code from cb_user_rooms where user_id = '${a}'`)).toBe(host);
    expect(await rows(`select user_id from cb_room_members where room_code = ${literal(old)}`)).toEqual([b]);
    expect(await val(`select host_uid from cb_rooms where code = ${literal(old)}`)).toBe(b);
    expect(await errCode(svc.touch(b, old))).toBe('no-room');      // أول تواصل لاحق يغلقها
    expect(await val(`select status || ':' || (closed_at is not null) from cb_rooms where code = ${literal(old)}`)).toBe('closed:true');
    await invariantSweep();
  }, 60_000);

  it('آخر عضو في غرفة مهجورة يخرج منها فتُغلق ويبدأ احتفاظها، ومباراتها غير المنتهية تُنهى ولا تُحذف', async () => {
    const svc = mkSvc(pg, 33, undefined, true);
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    const { code } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', code);
    await svc.setReady(a, code, true); await svc.setReady(b, code, true);
    clock.t += 3000;
    const { matchId } = await svc.startMatch(a, code);
    clock.t += 4 * 3_600_000;
    const { code: other } = await svc.createRoom(c, 'ج');
    await svc.joinRoom(a, 'أ', other);            // يخرج أ من المهجورة، يبقى ب فيها
    expect(await rows(`select user_id from cb_room_members where room_code = ${literal(code)}`)).toEqual([b]);
    expect(await val(`select status from cb_rooms where code = ${literal(code)}`)).toBe('playing');
    expect(await val(`select ended_at is null from cb_matches where id = ${literal(matchId)}`)).toBe('t'); // ما زالت غير منتهية والغرفة لم تُغلق
    await svc.createRoom(b, 'ب').then(() => {}, () => {});         // ب أيضاً يخرج منها (تنظيف معطّل هنا)
    expect(await val(`select status || ':' || (closed_at is not null) from cb_rooms where code = ${literal(code)}`)).toBe('closed:true');
    expect(await val(`select ended_at is not null from cb_matches where id = ${literal(matchId)}`)).toBe('t');
    expect(await val(`select count(*) from cb_matches where id = ${literal(matchId)}`)).toBe('1');
    await invariantSweep();
  }, 60_000);

  it('فشل الدخول (غرفة ممتلئة) لا يمسّ عضويته القديمة المهجورة في القاعدة', async () => {
    const svc = mkSvc(pg, 34, undefined, true);
    const [a, b, host] = [randomUUID(), randomUUID(), randomUUID()];
    const { code: old } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', old);
    clock.t += 31 * 60_000;
    const { code: full } = await svc.createRoom(host, 'م');
    for (let i = 0; i < 5; i++) await svc.joinRoom(randomUUID(), `ل${i}`, full);
    expect(await errCode(svc.joinRoom(a, 'أ', full))).toBe('room-full');
    expect(await rows(`select user_id from cb_room_members where room_code = ${literal(old)} order by ord`)).toEqual([a, b]);
    expect(await val(`select room_code from cb_user_rooms where user_id = '${a}'`)).toBe(old);
  }, 60_000);

  it('تزامن: مغادرة غرفة والانضمام لأخرى معاً ⇒ لا عضوية مزدوجة أبداً', async () => {
    const svc = mkSvc(pg, 35, undefined, true);
    for (let round = 0; round < 4; round++) {
      const [a, b, h] = [randomUUID(), randomUUID(), randomUUID()];
      const { code: r1 } = await svc.createRoom(a, 'أ');
      await svc.joinRoom(b, 'ب', r1);
      const { code: r2 } = await svc.createRoom(h, 'م');
      const res = await Promise.allSettled([svc.leaveRoom(a, r1), svc.joinRoom(a, 'أ', r2)]);
      expect(res[0].status).toBe('fulfilled');
      expect(Number(await countOf('cb_room_members', `user_id = '${a}' and room_code in (${literal(r1)}, ${literal(r2)})`))).toBeLessThanOrEqual(1);
      expect(await countOf('cb_user_rooms', `user_id = '${a}'`)).toBe(String(await countOf('cb_room_members', `user_id = '${a}'`)));
      expect(await rows(`select user_id from cb_room_members where room_code = ${literal(r1)}`)).toEqual([b]);
    }
    await invariantSweep();
  }, 120_000);

  it('سيناريو الاحتفاظ كاملاً على Postgres يعطي الملاحظات المتوقعة نفسها كالذاكرة', async () => {
    await rows('truncate cb_user_rooms, cb_hands, cb_match_views, cb_room_members, cb_rooms, cb_matches');
    const rng = seeded(5);
    let ids = 0;
    const local = { t: 10_000_000 };
    const svc = new CbRoomService({ store: pg, now: () => local.t, randomInt: (k) => rng.int(k), newId: () => `ret${++ids}` });
    const obs = await retentionScenario({ svc, store: pg, clock: local, uid: () => randomUUID() });
    expect(obs).toEqual(EXPECTED_RETENTION);
    await invariantSweep();
  }, 300_000);

  it('أول تواصل لاحق (إنشاء غرفة) ينظّف من القاعدة، والحد الأقصى يُحترم', async () => {
    await rows('truncate cb_user_rooms, cb_hands, cb_match_views, cb_room_members, cb_rooms, cb_matches');
    const local = { t: 50_000_000 };
    const rng = seeded(9);
    const svc = new CbRoomService({ store: pg, now: () => local.t, randomInt: (k) => rng.int(k), newId: () => `hk${++idSeq}` });
    const made: string[] = [];
    for (let i = 0; i < 3; i++) { const u = randomUUID(); const { code } = await svc.createRoom(u, 'س'); await svc.leaveRoom(u, code); made.push(code); }
    local.t += 7 * 24 * 3_600_000 + 1;
    expect(await svc.sweep(1)).toEqual({ closed: 0, rooms: 1, matches: 0 });
    await svc.createRoom(randomUUID(), 'ز');                      // أول تواصل: يحذف الباقي
    expect(await countOf('cb_rooms', `code in (${made.map((c) => literal(c)).join(',')})`)).toBe('0');
    await invariantSweep();
  }, 120_000);
});

// ───────────── تطابق السلوك مع مخزن الذاكرة (fuzz) ─────────────
describe('تطابق Postgres مع MemoryCbStore', () => {
  it('سلسلة عمليات عشوائية حتمية تعطي النتائج والوثائق نفسها في المخزنين، ثم تُفحص الثوابت', async () => {
    await rows('truncate cb_user_rooms, cb_hands, cb_match_views, cb_room_members, cb_rooms, cb_matches'); // قاعدة الاختبار المؤقتة فقط
    const mem = new MemoryCbStore();
    const svcMem = mkSvc(mem, 777);
    const svcPg = mkSvc(pg, 777);
    const ops = seeded(Number(process.env.CB_SEED ?? 2026));
    const users = Array.from({ length: 8 }, () => randomUUID());
    const codes: string[] = [];
    const pick = <T,>(xs: T[]) => xs[ops.int(xs.length)];
    const both = async <T,>(fn: (s: CbRoomService, st: CbStore) => Promise<T>): Promise<string> => {
      const run = (s: CbRoomService, st: CbStore) => fn(s, st).then((v) => String(JSON.stringify(v)), (e: { code?: string }) => `ERR:${e.code ?? 'x'}`);
      // معرّفات المباريات تختلف بين الخدمتين (ترقيم مختلف)، فنطبّعها قبل المقارنة
      const norm = (x: string) => x.replace(/"matchId":"[^"]*"/g, '"matchId":"#"');
      const m = norm(await run(svcMem, mem));
      const p = norm(await run(svcPg, pg));
      const parse = (x: string) => (x.startsWith('ERR:') || x === 'undefined' ? x : JSON.parse(x)); // jsonb لا يحفظ ترتيب المفاتيح
      expect(parse(p)).toEqual(parse(m));
      outcomes.set(`${currentLabel}:${m.startsWith('ERR:') ? m : 'ok'}`, (outcomes.get(`${currentLabel}:${m.startsWith('ERR:') ? m : 'ok'}`) ?? 0) + 1);
      return m;
    };
    const seen = new Map<string, number>();
    const outcomes = new Map<string, number>();
    let currentLabel = '';
    const tally = (k: string) => seen.set(k, (seen.get(k) ?? 0) + 1);
    const live = () => codes.filter((c) => { const r = mem.read<CbRoom>(`cbRooms/${c}`); return r && r.status !== 'closed'; });
    const known = () => {
      const l = live();
      return codes.length ? (l.length && ops.float() < 0.9 ? pick(l) : pick(codes)) : 'Z0000';
    };
    const matchOf = async (c: string) => (await mem.run((tx) => tx.get<CbRoom>(`cbRooms/${c}`)))?.matchId ?? null;
    let step = 0;
    for (; step < 400; step++) {
      const kind = ops.int(100);
      if (step === 120 || step === 260) clock.t += 8 * 24 * 3_600_000; // قفزتان ثابتتان: الأولى تغلق المهجورة، والثانية تحذف المغلقة بعد 7 أيام
      // كل وسائط العملية تُحسم مرة واحدة قبل التنفيذ في المخزنين (وإلا اختلفت العشوائية بينهما)
      const code = known();
      const cur = mem.read<CbRoom>(`cbRooms/${code}`);
      const u = cur && cur.playerUids.length && ops.float() < 0.8 ? pick(cur.playerUids) : pick(users);
      const jUser = pick(users);
      const flag = ops.float() < 0.8; const flag2 = ops.float() < 0.85; const wantTick = pick([500, 1000, 3000, 3000, 20_000]); const wantExpire = ops.float() < 0.3;
      let label: string;
      currentLabel = '';
      if (kind < 10) {
        currentLabel = 'create';
        const r = await both(async (s) => { const { code } = await s.createRoom(u, `ل${step}`, { avatar: step % 11 }); return { code }; });
        label = currentLabel = 'create'; const m = /"code":"([^"]+)"/.exec(r); if (m) { if (!codes.includes(m[1])) codes.push(m[1]); }
      } else if (kind < 24) { label = currentLabel = 'join'; await both((s) => s.joinRoom(jUser, `ل${step}`, code)); }
      else if (kind < 36) { label = currentLabel = 'ready'; await both((s) => s.setReady(u, code, flag)); }
      else if (kind < 48) {
        // مقطع كامل: الجميع يجهّزون ثم ينتهي العدّ ثم يبدأ أحدهم المباراة
        label = 'drive';
        for (const m of cur?.playerUids ?? []) { currentLabel = 'drive-ready'; await both((s) => s.setReady(m, code, true)); }
        clock.t += 3000;
        currentLabel = 'drive-start'; await both((s) => s.startMatch(u, code));
      }
      else if (kind < 52) { label = currentLabel = 'tick'; clock.t += wantTick; }
      else if (kind < 54) { label = currentLabel = 'expire'; if (kind === 53) clock.t += 8 * 24 * 3_600_000; else if (wantExpire) clock.t += 31 * 60_000; }
      else if (kind < 60) { label = currentLabel = 'start'; await both((s) => s.startMatch(u, code)); }
      else if (kind < 68) { label = currentLabel = 'leave'; await both((s) => s.leaveRoom(u, code)); }
      else if (kind < 71) { label = currentLabel = 'touch'; await both((s) => s.touch(u, code)); }
      else if (kind < 75) { label = currentLabel = 'view'; await both(async (s) => { const v = await s.getRoomView(u, code); return { ...v, matchId: undefined, serverNow: undefined }; }); }
      else if (kind < 85) { label = currentLabel = 'rematch'; await both((s) => s.requestRematch(u, code, flag2)); }
      else {
        label = currentLabel = 'end/eliminate';
        const c = code;
        const mid = await matchOf(c);
        if (mid) {
          const roomDoc = (await getDoc<CbRoom>(mem, `cbRooms/${c}`))!;
          const midPg = (await getDoc<CbRoom>(pg, `cbRooms/${c}`))?.matchId;
          const doEnd = flag;
          const target = pick(roomDoc.matchPlayers);
          for (const [st, id] of [[mem, mid], [pg, midPg]] as [CbStore, string | null | undefined][]) {
            if (!id) continue;
            await st.run(async (tx) => {
              const cur = await tx.get<{ code: string; view: PublicView }>(`cbViews/${id}`);
              if (!cur) return;
              if (doEnd) {
                const final = playBotGame(Math.max(2, roomDoc.matchPlayers.length), 4242).state;
                const v = publicView(final);
                v.players = v.players.map((p, i) => ({ ...p, uid: roomDoc.matchPlayers[i] }));
                tx.set(`cbViews/${id}`, { code: cur.code, view: v });
              } else {
                tx.set(`cbViews/${id}`, { code: cur.code, view: { ...cur.view, players: cur.view.players.map((p) => (p.uid === target ? { ...p, status: 'bomb', exitIndex: 1, handCount: 0 } : p)) } });
              }
            });
          }
          if (doEnd) { currentLabel = 'onMatchEnded'; await both((s) => s.onMatchEnded(c)); }
        }
      }
      tally(label);
      await compareAll(mem, pg, step % 50 === 49 ? codes : [code], `${step}:${label}`);
    }
    await compareAll(mem, pg, codes);
    // تغطية: كل أنواع العمليات الأساسية جرت فعلاً
    for (const k of ['create', 'join', 'ready', 'leave', 'rematch', 'end/eliminate', 'drive']) expect(seen.get(k) ?? 0, k).toBeGreaterThan(0);
    // الاحتفاظ جرى فعلاً: غرف حُذفت بعد القفزات الزمنية في المخزنين معاً
    expect(codes.filter((c) => !mem.read(`cbRooms/${c}`)).length, 'rooms purged').toBeGreaterThan(0);
    // أن تحدث فعلاً: بدء ناجح، نهاية مباراة، إعادة ناجحة، ومغادرة ناجحة
    for (const k of ['drive-start:ok', 'onMatchEnded:ok', 'rematch:ok', 'leave:ok', 'view:ok']) expect(outcomes.get(k) ?? 0, k).toBeGreaterThan(0);
    if (process.env.CB_DEBUG) writeFileSync(process.env.CB_DEBUG, [...outcomes].sort().map(([k, v]) => `${k}=${v}`).join('\n'));

    await invariantSweep();
  }, 600_000);
});

async function compareAll(mem: MemoryCbStore, pgStore: CbStore, codes: string[], at = 'end'): Promise<void> {
  for (const c of codes) {
    const a = await getDoc<CbRoom>(mem, `cbRooms/${c}`);
    const b = await getDoc<CbRoom>(pgStore, `cbRooms/${c}`);
    // مطابقة كاملة عدا معرّف المباراة (تختلف ترقيماتها)
    const strip = (r: CbRoom | undefined) => (r ? { ...r, matchId: r.matchId === null ? null : '#' } : r);
    expect(strip(b), `${c} @${at}`).toEqual(strip(a));
  }
}

/** ثوابت لا بد أن تصح في كل لحظة بعد أي سلسلة عمليات. */
async function invariantSweep(): Promise<void> {
  // 1) غرف مفتوحة: 1..6 أعضاء والمضيف عضو
  expect(await rows(`select r.code from cb_rooms r where r.status <> 'closed' and (
    (select count(*) from cb_room_members m where m.room_code = r.code) not between 1 and 6
    or not exists (select 1 from cb_room_members m where m.room_code = r.code and m.user_id = r.host_uid))`)).toEqual([]);
  // 2) كل مؤشر إلى غرفة مفتوحة صاحبه عضو فيها
  expect(await rows(`select u.user_id from cb_user_rooms u join cb_rooms r on r.code = u.room_code
    where r.status <> 'closed' and not exists (select 1 from cb_room_members m where m.room_code = u.room_code and m.user_id = u.user_id)`)).toEqual([]);
  // 3) كل عضو في غرفة مفتوحة مؤشَّر إليها (فلا يوجد لاعب في غرفتين مفتوحتين)
  expect(await rows(`select m.user_id from cb_room_members m join cb_rooms r on r.code = m.room_code
    where r.status <> 'closed' and not exists (select 1 from cb_user_rooms u where u.user_id = m.user_id and u.room_code = m.room_code)`)).toEqual([]);
  expect(await rows(`select m.user_id from cb_room_members m join cb_rooms r on r.code = m.room_code where r.status <> 'closed' group by m.user_id having count(*) > 1`)).toEqual([]);
  // 3b) لا مباراة غير منتهية لغرفة مغلقة، ولا غرفة مغلقة بلا closed_at
  expect(await rows(`select r.code from cb_rooms r join cb_matches m on m.id = r.match_id where r.status = 'closed' and m.ended_at is null`)).toEqual([]);
  // 4) كل مباراة لها صورة علنية، وكل صف يد له مباراة
  expect(await rows(`select id from cb_matches m where not exists (select 1 from cb_match_views v where v.match_id = m.id)`)).toEqual([]);
  expect(await rows(`select h.match_id from cb_hands h where not exists (select 1 from cb_matches m where m.id = h.match_id)`)).toEqual([]);
}

// ───────────── خدمة اللعب (P2-ج) فوق Postgres ─────────────
describe('CbPlayService فوق جداول الترحيل', () => {
  const lobby3 = async (seed: number) => {
    const svc = mkSvc(pg, seed);
    const play = new CbPlayService(svc);
    const u = [randomUUID(), randomUUID(), randomUUID()];
    const { code } = await svc.createRoom(u[0], 'أ');
    await svc.joinRoom(u[1], 'ب', code);
    await svc.joinRoom(u[2], 'ج', code);
    for (const x of u) await svc.setReady(x, code, true);
    clock.t += 3000;
    const { matchId } = await svc.startMatch(u[0], code);
    return { svc, play, u, code, id: matchId };
  };
  const stateOf = async (id: string) => (await getDoc<{ state: { phase: string; deck: string[]; players: { uid: string; hand: string[]; status: string }[] } }>(pg, `cbMatches/${id}`))!.state;
  const viewOf = async (id: string) => (await getDoc<{ view: PublicView }>(pg, `cbViews/${id}`))!.view;

  it('حركة تُكتب الحالة والصورة والأيدي معاً، والمتأخرة تُرفض بلا أثر، و tick قبل الموعد لا يكتب', async () => {
    const t = await lobby3(31);
    const active = (await viewOf(t.id)).turn!.uid;
    const watcher = t.u.find((x) => x !== active)!;
    // tick قبل الموعد: لا كتابة
    const upd = await val(`select updated_at from cb_rooms where code = ${literal(t.code)}`);
    expect((await t.play.tick(watcher, t.code)).changed).toBe(false);
    expect(await val(`select updated_at from cb_rooms where code = ${literal(t.code)}`)).toBe(upd);
    // غير ذي الدور يُرفض ولا يترك أثراً
    const h0 = await val(`select md5(state::text) from cb_matches where id = ${literal(t.id)}`);
    expect(await errCode(t.play.act(watcher, t.code, { type: 'draw' }))).toBe('not_your_turn');
    expect(await val(`select md5(state::text) from cb_matches where id = ${literal(t.id)}`)).toBe(h0);
    // سحب صاحب الدور
    expect((await t.play.act(active, t.code, { type: 'draw' })).changed).toBe(true);
    const st = await stateOf(t.id);
    const v = await viewOf(t.id);
    expect(v.deckCount).toBe(st.deck.length);
    for (const p of st.players) {
      const row = await getDoc<{ hand: string[] }>(pg, `cbPrivate/${t.id}/${p.uid}`);
      expect(row!.hand).toEqual(p.hand);
    }
    expect(JSON.stringify(v)).not.toContain('"deck"');
    // مهلة الدور: بعد 26 ث يحسمها tick من لاعب آخر
    const next = (await viewOf(t.id)).turn!.uid;
    clock.t += 26_000;
    expect(await errCode(t.play.act(next, t.code, { type: 'draw' }))).toBe('not_your_turn');
    const r = await t.play.tick(t.u.find((x) => x !== next)!, t.code);
    expect(r.changed).toBe(true);
    expect(r.events.some((e) => e.t === 'timeout' && e.uid === next)).toBe(true);
    await invariantSweep();
  });

  it('مباراة كاملة بالسحب: تنتهي، الغرفة finished، ended_at يُسجَّل مرة، والـ RLS يخفي الأيدي بعد النهاية', async () => {
    const t = await lobby3(32);
    // أثناء اللعب: كل لاعب يرى صفه وحده، ولا وصول لـ cb_matches
    const mine = await as(t.u[0], `select user_id from cb_hands where match_id = ${literal(t.id)}`);
    expect(mine).toEqual([t.u[0]]);
    expect(await as(t.u[0], `select count(*) from cb_match_views where match_id = ${literal(t.id)}`)).toEqual(['1']);
    await denied(t.u[0], `select 1 from cb_matches limit 1`);
    for (let step = 0; step < 4000; step++) {
      if ((await getDoc<{ status: string }>(pg, `cbRooms/${t.code}`))!.status !== 'playing') break;
      const v = await viewOf(t.id);
      if (v.phase === 'reinsert') { await t.play.act(v.reinsert!.uid, t.code, { type: 'reinsert', position: 1 }); continue; }
      if (v.phase === 'window') { clock.t += 4_100; await t.play.tick(t.u[0], t.code); continue; }
      await t.play.act(v.turn!.uid, t.code, { type: 'draw' });
    }
    expect(await val(`select status from cb_rooms where code = ${literal(t.code)}`)).toBe('finished');
    const st = await stateOf(t.id);
    expect(st.phase).toBe('ended');
    expect(st.players.filter((p) => p.status === 'alive')).toHaveLength(1);
    expect(await val(`select ended_at is not null from cb_matches where id = ${literal(t.id)}`)).toBe('t');
    const ended = await val(`select ended_at from cb_matches where id = ${literal(t.id)}`);
    expect((await viewOf(t.id)).phase).toBe('ended');
    expect(await val(`select count(*) from cb_hands where match_id = ${literal(t.id)}`)).toBe('3');
    // بعد النهاية: الصورة العلنية مرئية للأعضاء والأيدي لا
    expect(await as(t.u[1], `select count(*) from cb_match_views where match_id = ${literal(t.id)}`)).toEqual(['1']);
    expect(await as(t.u[1], `select count(*) from cb_hands where match_id = ${literal(t.id)}`)).toEqual(['0']);
    expect(await as(nobody(), `select count(*) from cb_match_views where match_id = ${literal(t.id)}`)).toEqual(['0']);
    // لا حركة بعد النهاية، وwithdraw المتأخر لا يغيّر ended_at
    expect(await errCode(t.play.act(t.u[0], t.code, { type: 'withdraw' }))).toBe('bad-state');
    expect(await val(`select ended_at from cb_matches where id = ${literal(t.id)}`)).toBe(ended);
    // سجل الخبرة: صف لكل لاعب، يطابق نتيجة المحرك، ويراه صاحبه وحده
    const res = (await viewOf(t.id)).result!;
    expect(await val(`select count(*) from cb_xp_log where match_id = ${literal(t.id)}`)).toBe('3');
    expect(await val(`select sum(xp) from cb_xp_log where match_id = ${literal(t.id)}`)).toBe(String(Object.values(res.outcomes).reduce((n, o) => n + o.xp, 0)));
    expect(await val(`select xp from cb_xp_log where match_id = ${literal(t.id)} and user_id = ${literal(res.winner)}`)).toBe('20');
    expect(await as(t.u[1], `select user_id from cb_xp_log where match_id = ${literal(t.id)}`)).toEqual([t.u[1]]);
    expect(await as(nobody(), `select count(*) from cb_xp_log`)).toEqual(['0']);
    await denied(null, `select 1 from cb_xp_log limit 1`);
    await denied(t.u[0], `insert into cb_xp_log values ('x', '${t.u[0]}', 'A1111', 1, 999, 'win', false, 1)`);
    // الإعادة تبدأ مباراة ثانية بنجاح
    for (const x of t.u) await t.svc.requestRematch(x, t.code);
    expect(await val(`select match_no from cb_rooms where code = ${literal(t.code)}`)).toBe('2');
    await invariantSweep();
  });

  it('النبضات الدورية تكتب حالة المباراة فقط، ومن يصمت يُعلَّم منقطعاً ثم يعود', async () => {
    const t = await lobby3(34);
    const hands = () => val(`select md5(string_agg(data::text, '|' order by user_id)) from cb_hands where match_id = ${literal(t.id)}`);
    const h0 = await hands();
    const v0 = await val(`select md5(view::text) from cb_match_views where match_id = ${literal(t.id)}`);
    clock.t += 6_000; await t.play.heartbeat(t.u[0], t.code); await t.play.heartbeat(t.u[1], t.code);
    clock.t += 7_000; await t.play.heartbeat(t.u[0], t.code);
    expect((await viewOf(t.id)).players.find((p) => p.uid === t.u[2])!.offline).toBe(true);
    expect((await viewOf(t.id)).players.find((p) => p.uid === t.u[1])!.offline).toBe(false);
    expect(await hands()).toBe(h0);
    expect(await val(`select md5(view::text) from cb_match_views where match_id = ${literal(t.id)}`)).not.toBe(v0); // الانقطاع تغيّر ظاهر
    await t.play.heartbeat(t.u[2], t.code);
    expect((await viewOf(t.id)).players.find((p) => p.uid === t.u[2])!.offline).toBe(false);
    await invariantSweep();
  });

  it('انقطاع وعودة اللاعب يُكتبان في الصورة العلنية', async () => {
    const t = await lobby3(33);
    await t.play.disconnect(t.u[1], t.code);
    expect((await viewOf(t.id)).players.find((p) => p.uid === t.u[1])!.offline).toBe(true);
    await t.play.heartbeat(t.u[1], t.code);
    expect((await viewOf(t.id)).players.find((p) => p.uid === t.u[1])!.offline).toBe(false);
    await invariantSweep();
  });
  it('اللعب ضد البوت فوق Postgres: قيود الغرفة، مستوى من cb_xp_log، خبرة مخفّضة وبوت بلا خبرة، والمغادرة تغلق', async () => {
    const svc = mkSvc(pg, 41);
    const play = new CbPlayService(svc);
    const me = randomUUID();
    // خبرة سابقة 500 ⇒ بوت صعب (تُقرأ من الجدول عبر المسار الافتراضي cbXpTotal)
    await rows(`insert into cb_xp_log (match_id, user_id, room_code, match_no, xp, result, withdrew, created_at)
      values ('old-1', ${literal(me)}, 'OLD01', 1, 500, 'win', false, 1)`);
    const { code, level } = await svc.createBotRoom(me, 'لاعب', { avatar: 2 });
    expect(level).toBe('hard');
    expect(await val(`select count(*) from cb_user_rooms where room_code = ${literal(code)}`)).toBe('2'); // أنا والبوت
    await svc.setReady(me, code, true);
    clock.t += 3000;
    const { matchId } = await svc.startMatch(me, code);
    expect(matchId.startsWith('bot-')).toBe(true);
    for (let i = 0; i < 800; i++) {
      clock.t += 1100;
      const v = await viewOf(matchId);
      if (v.phase === 'ended') break;
      if (v.phase === 'reinsert' && v.reinsert!.uid === me) await play.act(me, code, { type: 'reinsert', position: 1 });
      else if (v.phase === 'turn' && v.turn!.uid === me) await play.act(me, code, { type: 'draw' });
      else await play.tick(me, code);
    }
    expect((await viewOf(matchId)).phase).toBe('ended');
    expect(await rows(`select user_id from cb_xp_log where match_id = ${literal(matchId)}`)).toEqual([me]); // صفي أنا وحدي، لا صف للبوت
    expect(['10', '2']).toContain(await val(`select xp from cb_xp_log where match_id = ${literal(matchId)}`));
    expect((await svc.getRoomView(me, code)).solo).toBe(true);
    // أحدهم يلعب ضد البوت ثم يغادر ⇒ تُغلق الغرفة ويزول مؤشر البوت
    expect((await svc.leaveRoom(me, code)).closed).toBe(true);
    expect(await val(`select count(*) from cb_user_rooms where room_code = ${literal(code)}`)).toBe('0');
    await invariantSweep();
  }, 60_000);
});

describe('العملات والمتجر على Postgres الحقيقي', () => {
  const W1 = randomUUID(); const W2 = randomUUID();
  const wallet = new CbWalletService({ store: pg, now: () => clock.t });
  it('الجداول مغلقة تماماً عن العميل (RLS + بلا صلاحيات)', async () => {
    for (const t of ['cb_coin_log', 'cb_equipped']) {
      await denied(W1, `select 1 from ${t} limit 1`);
      await denied(null, `select 1 from ${t} limit 1`);
      await denied(W1, `insert into ${t} (user_id) values ('${W1}')`);
    }
    expect(await val(`select relrowsecurity from pg_class where relname = 'cb_coin_log'`)).toBe('t');
  });
  it('رصيد ابتدائي مرة واحدة حتى مع طلبات متزامنة', async () => {
    const rs = await Promise.all([wallet.get(W1), wallet.get(W1), wallet.get(W1), wallet.get(W1)]);
    expect(rs.every((r) => r.coins === 200)).toBe(true);
    expect(await val(`select count(*) from cb_coin_log where user_id = '${W1}' and ref = 'start'`)).toBe('1');
    expect(await val(`select sum(amount) from cb_coin_log where user_id = '${W1}'`)).toBe('200');
  }, 60_000);
  it('المكافأة اليومية مرة واحدة حتى مع طلبات متزامنة، وتتجدد في اليوم التالي', async () => {
    const out = await Promise.all([1, 2, 3, 4].map(() => wallet.claimDaily(W1).then(() => 'ok', (e: { code: string }) => e.code)));
    expect(out.filter((x) => x === 'ok')).toHaveLength(1);
    expect(out.filter((x) => x === 'daily-taken')).toHaveLength(3);
    expect((await wallet.get(W1)).coins).toBe(300);
    clock.t += 24 * 3_600_000;
    expect((await wallet.claimDaily(W1)).coins).toBe(400);
  }, 60_000);
  it('الشراء: خصم السعر مرة واحدة، لا رصيد سالب مع شراءين متزامنين، والتجهيز محفوظ ومرئي للغرفة', async () => {
    await val(`insert into cb_coin_log (user_id, ref, amount, created_at) values ('${W2}', 'start', 200, 1), ('${W2}', 'gift', 1500, 1)`);
    // 1700: شراء ظهرين (3000) لا يمكن أن ينجحا معاً
    const out = await Promise.all(['back_brass', 'back_night'].map((i) => wallet.buy(W2, i).then(() => 'ok', (e: { code: string }) => e.code)));
    expect(out.filter((x) => x === 'ok')).toHaveLength(1);
    expect(out.filter((x) => x === 'poor')).toHaveLength(1);
    expect(await val(`select sum(amount) from cb_coin_log where user_id = '${W2}'`)).toBe('200');
    const w = await wallet.get(W2);
    expect(w.items).toHaveLength(1);
    await wallet.equip(W2, 'back', w.items[0]);
    expect(await val(`select back from cb_equipped where user_id = '${W2}'`)).toBe(w.items[0]);
    expect((await wallet.equip(W2, 'back', null)).equipped.back).toBeNull();
  }, 60_000);
});
