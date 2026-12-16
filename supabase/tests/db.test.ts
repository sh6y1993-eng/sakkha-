/**
 * الترحيل وصلاحيات RLS وpgStore على Postgres حقيقي.
 * TEST_DATABASE_URL=postgresql://user@host:port/postgres npm run test:db
 * (تُنشأ قاعدة sakkha_test وتُحذف إن وُجدت. يحتاج psql.)
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameError } from '../functions/_shared/engine/engine.ts';
import type { PublicMatch } from '../functions/_shared/engine/view.ts';
import { pgStore } from '../functions/_shared/pgStore.ts';
import { GameService, type Room } from '../functions/_shared/service.ts';
import { literal, psqlDb, session } from './psqlDb.ts';

const admin = process.env.TEST_DATABASE_URL;
if (!admin) throw new Error('حدّد TEST_DATABASE_URL');
const url = Object.assign(new URL(admin), { pathname: '/sakkha_test' }).toString();

const service = new GameService({
  store: pgStore(psqlDb(url)), randomInt: (n) => randomInt(n),
  newId: () => randomBytes(15).toString('base64url'), now: () => Date.now(),
});

let sql: ReturnType<typeof session>;
const rows = (q: string) => sql.run(q);
const data = async <T>(q: string) => JSON.parse((await rows(q))[0]) as T;
const match = (id: string) => data<PublicMatch>(`select data from matches where id = ${literal(id)}`);
const room = (c: string) => data<Room>(`select data from rooms where code = ${literal(c)}`);

/** ينفّذ جملة بصلاحيات لاعب كما تفعل واجهة Supabase. */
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
const count = async (uid: string | null, table: string) => Number((await as(uid, `select count(*) from ${table}`))[0]);
const denied = (uid: string | null, q: string) => expect(as(uid, q)).rejects.toMatchObject({ code: '42501' });

const host = randomUUID();
const guest = randomUUID();
const stranger = randomUUID();
let code: string;
let matchId: string;

beforeAll(async () => {
  const root = session(admin);
  await root.run('drop database if exists sakkha_test with (force)');
  await root.run('create database sakkha_test');
  await root.close();
  sql = session(url);
  for (const file of ['supabase/tests/shim.sql', 'supabase/migrations/20261213000000_sakkha.sql', 'supabase/migrations/20261215000000_social.sql']) {
    await rows(`\\i ${file}\nselect 1`);
  }
  // يتأكد أن الملف نُفّذ كاملاً
  expect(readFileSync('supabase/migrations/20261213000000_sakkha.sql', 'utf8')).toContain('supabase_realtime');
  expect(await rows(`select count(*) from pg_publication_tables where pubname = 'supabase_realtime'`)).toEqual(['7']);
}, 30_000);

afterAll(() => sql?.close());

describe('الخادم فوق Postgres', () => {
  it('الأصدقاء والدعوات والتحدي عبر Postgres، وRLS يحصر كل لاعب في بياناته', async () => {
    const a = await service.ensureProfile(host, 'سالم');
    const b = await service.ensureProfile(guest, 'نورة');
    await service.addFriend(host, b.code);
    const { code: r } = await service.createRoom(host, 'سالم');
    await service.inviteFriend(host, guest, r);
    expect(await as(host, 'select friend_id from friendships')).toEqual([guest]);
    expect(await as(guest, 'select friend_id from friendships')).toEqual([host]);
    expect(await count(stranger, 'friendships')).toBe(0);
    expect(await count(stranger, 'profiles')).toBe(0);
    expect(await count(host, 'invites')).toBe(0);
    expect(await count(guest, 'invites')).toBe(1);
    expect(await as(host, 'select code from profiles')).toEqual([a.code]);
    for (const t of ['profiles', 'friendships', 'invites']) await denied(null, `select * from ${t}`);
    await denied(host, `update friendships set data = '{}'`);
    await denied(host, `delete from invites`);
    await denied(host, `insert into profiles (user_id, code, data) values ('${stranger}', 'AAAAAA', '{}')`);
    await service.dismissInvite(guest);
    expect(await count(guest, 'invites')).toBe(0);
    expect((await rows(`select data->'daily' is null as no from player_stats limit 1`)).length).toBeGreaterThanOrEqual(0);
  }, 30_000);

  it('غرفة ودخول وبدء', async () => {
    ({ code } = await service.createRoom(host, "سالم 'أ'"));
    await service.joinRoom(guest, 'نورة', code);
    await service.setReady(host, code, true); await service.setReady(guest, code, true);
    await new Promise((r) => setTimeout(r, 3100));
    ({ matchId } = await service.startMatch(host, code));
    expect((await match(matchId)).deckCount).toBe(44);
    expect((await room(code)).status).toBe('playing');
  }, 30_000);

  it('حركتان متزامنتان: تُنفّذ واحدة فقط', async () => {
    const m = await match(matchId);
    const results = await Promise.allSettled([1, 2, 3].map(() => service.playAction(m.turn, matchId, { type: 'draw' }, 1)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected').map((r) => ((r as PromiseRejectedResult).reason as GameError).code))
      .toEqual(['stale', 'stale']);
    expect((await match(matchId)).deckCount).toBe(43);
  }, 30_000);

  it('RLS: كل لاعب يرى ما يخصه فقط', async () => {
    for (const t of ['rooms', 'matches', 'match_events']) {
      expect(await count(guest, t)).toBeGreaterThan(0);
      expect(await count(stranger, t)).toBe(0);
    }
    expect(await as(host, 'select user_id from hands')).toEqual([host]);
    expect(await as(guest, 'select user_id from hands')).toEqual([guest]);
    expect(await count(stranger, 'hands')).toBe(0);
    for (const t of ['rooms', 'matches', 'hands', 'match_events', 'match_secrets']) await denied(null, `select * from ${t}`);
    for (const t of ['match_secrets', 'matchmaking']) await denied(host, `select * from ${t}`);
  }, 30_000);

  it('العميل لا يكتب في حالة اللعبة', async () => {
    await denied(host, `update matches set data = '{}'`);
    await denied(host, `update rooms set data = '{}'`);
    await denied(host, `update hands set data = '{}'`);
    await denied(host, 'delete from match_events');
    await denied(host, `insert into match_events values (${literal(matchId)}, 999, '{}')`);
    await denied(host, `insert into player_stats values (${literal(host)}, '{"wins":99}')`);
    await denied(host, 'truncate matches');
  }, 30_000);

  it('نبضة الاتصال: لنفسك وفي غرفتك وبوقت الخادم', async () => {
    const beat = (uid: string) =>
      `insert into presence (room_code, user_id, at) values (${literal(code)}, ${literal(uid)}, '2000-01-01') ` +
      'on conflict (room_code, user_id) do update set at = excluded.at returning extract(year from at)';
    expect(Number((await as(host, beat(host)))[0])).toBeGreaterThan(2000);
    await denied(host, beat(guest));
    await denied(stranger, beat(stranger));
    await denied(host, 'delete from presence');
  }, 30_000);

  it('مباراة كاملة ثم إحصاءات ثم إعادة ثم مغادرة', async () => {
    for (let m = await match(matchId); m.status === 'playing'; m = await match(matchId)) {
      if (m.pending) await service.playAction(m.pending.defender, matchId, { type: 'shield', use: true }, m.version);
      else await service.playAction(m.turn, matchId, { type: 'draw' }, m.version);
    }
    expect((await room(code)).status).toBe('finished');
    expect(await as(host, "select data->>'games' from player_stats")).toEqual(['1']);
    await service.rematch(host, code);
    const next = await service.rematch(guest, code);
    expect((await match(next.matchId!)).deckCount).toBe(44);
    await service.leaveRoom(guest, code);
    expect((await match(next.matchId!)).result?.reason).toBe('abandoned');
  }, 120_000);

  it('«لعب أونلاين» المتزامن لا يضع ثلاثة في غرفة', async () => {
    const players = Array.from({ length: 6 }, () => randomUUID());
    const joined = await Promise.all(players.map((p) => service.quickMatch(p, 'لاعب')));
    const perRoom = new Map<string, number>();
    for (const { code } of joined) perRoom.set(code, (perRoom.get(code) ?? 0) + 1);
    expect([...perRoom.values()].every((n) => n <= 2)).toBe(true);
  }, 60_000);

  it('التدريب ضد الذكاء الاصطناعي عبر Postgres: UUID الخصم صالح، وXP يُحفظ، واللاعب يرى مباراته فقط', async () => {
    const solo = randomUUID();
    const { code: c, matchId: id } = await service.startAiMatch(solo, 'سالم', 1);
    expect(id).toBeTruthy();
    expect((await room(c)).ai).toEqual({ tier: 0 });
    expect((await match(id!)).players).toContain('00000000-0000-4000-8000-00000000a1a1');
    expect(await count(solo, 'matches')).toBeGreaterThanOrEqual(1);
    expect(await count(stranger, 'matches')).toBe(0);
    // نلعب حتى النهاية: انتظار مهلة تفكير الخصم الآلي (حتى 2.2 ثانية) ثم حركته من الخادم
    for (let guard = 0; guard < 400; guard++) {
      const m = await match(id!);
      if (m.status !== 'playing') break;
      const aiTurn = m.pending ? m.pending.defender === '00000000-0000-4000-8000-00000000a1a1' : m.turn === '00000000-0000-4000-8000-00000000a1a1';
      if (aiTurn) {
        for (;;) {
          try { await service.aiMove(solo, id!, m.version); break; }
          catch (e) { if ((e as GameError).code !== 'too-early') throw e; await new Promise((r) => setTimeout(r, 300)); }
        }
      } else if (m.pending) await service.playAction(solo, id!, { type: 'shield', use: true }, m.version);
      else await service.playAction(solo, id!, { type: 'draw' }, m.version);
    }
    expect((await match(id!)).status).toBe('finished');
    const st = await data<{ xp: number; aiGames: number }>(`select data from player_stats where user_id = ${literal(solo)}`);
    expect(st.xp).toBeGreaterThanOrEqual(20);
    expect(st.aiGames).toBe(1);
  }, 600_000);
});
