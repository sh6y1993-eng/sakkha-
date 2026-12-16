// فحص حي على مشروع Supabase الحقيقي: npm run test:live
// يقرأ web/.env.local. ينشئ لاعبين مجهولين وغرفة ومباراة (بيانات اختبار تبقى في المشروع).
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(new URL('../../web/.env.local', import.meta.url), 'utf8')
    .split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
const ok = (text) => console.log('✓', text);
const region = env.VITE_SUPABASE_FUNCTION_REGION;
const fnName = region ? `game?forceFunctionRegion=${region}` : 'game';
const times = [];

async function player(name) {
  const db = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await db.auth.signInAnonymously();
  assert.ifError(error);
  const call = async (fn, body) => {
    const start = performance.now();
    const res = await db.functions.invoke(fnName, { body: { name: fn, data: body } });
    if (fn === 'playAction' && !res.error) times.push(performance.now() - start);
    if (res.error) {
      const detail = await res.error.context?.json?.().catch(() => null);
      throw new Error(`${fn}: ${detail?.message ?? res.error.message}`);
    }
    return res.data.data;
  };
  const row = async (table, match) => {
    const res = await db.from(table).select('data').match(match).maybeSingle();
    assert.ifError(res.error);
    return res.data?.data;
  };
  return { db, name, uid: data.user.id, call, row };
}

const a = await player('فحص-١');
const b = await player('فحص-٢');
ok('دخول مجهول للاعبين');

const { code } = await a.call('createRoom', { name: a.name });
await b.call('joinRoom', { name: b.name, code });
ok(`غرفة ${code} وانضمام`);

let heard = 0;
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Realtime: لم يتم الاشتراك خلال 15 ثانية')), 15000);
  b.db.channel('live-check')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `code=eq.${code}` }, () => { heard++; })
    .subscribe((s) => { if (s === 'SUBSCRIBED') { clearTimeout(timer); resolve(); } });
});
await new Promise((r) => setTimeout(r, 2000));

const beat = await a.db.from('presence').upsert({ room_code: code, user_id: a.uid });
assert.ifError(beat.error);
ok('نبضة الاتصال');

await a.call('setReady', { code, ready: true });
await b.call('setReady', { code, ready: true });
await new Promise((r) => setTimeout(r, 3200));
const { matchId } = await a.call('startMatch', { code });
await new Promise((r) => setTimeout(r, 3000));
assert.ok(heard > 0, 'Realtime: لم يصل أي إشعار بعد بدء المباراة');
ok('Realtime يوصل التغييرات');

assert.ok(await a.row('hands', { match_id: matchId, user_id: a.uid }));
assert.equal(await b.row('hands', { match_id: matchId, user_id: a.uid }), undefined);
for (const table of ['match_secrets', 'matchmaking']) {
  const res = await a.db.from(table).select('*');
  assert.ok(res.error, `${table} يجب أن يكون مرفوضاً`);
}
const hack = await a.db.from('matches').update({ data: {} }).eq('id', matchId);
assert.ok(hack.error, 'الكتابة المباشرة في matches يجب أن تُرفض');
ok('الصلاحيات: يد الخصم والرزمة مخفية والكتابة مرفوضة');

const by = { [a.uid]: a, [b.uid]: b };
let moves = 0;
let match = await a.row('matches', { id: matchId });
while (match.status === 'playing') {
  assert.ok(moves < 80, 'المباراة لم تنتهِ');
  const uid = match.pending?.defender ?? match.turn;
  const action = match.pending ? { type: 'shield', use: true } : { type: 'draw' };
  await by[uid].call('playAction', { matchId, action, version: match.version });
  moves++;
  match = await a.row('matches', { id: matchId });
}
ok(`مباراة كاملة: ${moves} حركة، النهاية ${match.result.reason}`);
times.sort((x, y) => x - y);
ok(`زمن الحركة من هذا الجهاز: الوسيط ${Math.round(times[times.length >> 1])}ms، الأقصى ${Math.round(times.at(-1))}ms (${region ?? 'بدون تحديد منطقة'})`);

await assert.rejects(a.call('playAction', { matchId, action: { type: 'draw' }, version: match.version }));
const st = await a.row('player_stats', { user_id: a.uid });
assert.equal(st.games, 1);
const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
assert.equal(st.daily[today], 1);
assert.equal(st.challengeDays, 0);
ok('رفض الحركة بعد النهاية، وتسجيل الإحصاءات والتحدي اليومي (1 من 3)');

await a.call('rematch', { code });
assert.ok((await b.call('rematch', { code })).matchId);
await a.call('leaveRoom', { code });
ok('إعادة اللعب والمغادرة');
// ===== الأصدقاء والدعوات =====
const pa = await a.call('ensureProfile', { name: a.name });
const pb = await b.call('ensureProfile', { name: b.name });
assert.match(pa.code, /^[A-Z0-9]{6}$/);
assert.equal((await a.call('ensureProfile', { name: a.name })).code, pa.code);
await assert.rejects(a.call('addFriend', { code: pa.code }), /كودك/);
await assert.rejects(a.call('addFriend', { code: 'ZZZZZZ' }), /لا يوجد لاعب/);
await a.call('addFriend', { code: pb.code });
await assert.rejects(b.call('addFriend', { code: pa.code }), /في قائمة/);
const fa = await a.db.from('friendships').select('data');
assert.deepEqual(fa.data.map((r) => r.data.uid), [b.uid]);
const fb = await b.db.from('friendships').select('data');
assert.deepEqual(fb.data.map((r) => r.data.uid), [a.uid]);
ok(`ملف اللاعب وكود الصداقة (${pa.code}) وإضافة صديق متبادلة`);

const c = await player('فحص-٣');
assert.equal((await c.db.from('friendships').select('*')).data.length, 0);
assert.equal((await c.db.from('profiles').select('*')).data.length, 0);
assert.equal((await c.db.from('invites').select('*')).data.length, 0);
assert.ok((await a.db.from('friendships').insert({ user_id: a.uid, friend_id: c.uid, data: {} })).error);
assert.ok((await a.db.from('invites').insert({ user_id: b.uid, data: {} })).error);
ok('RLS: الغريب لا يرى أصدقاءك، والكتابة المباشرة مرفوضة');

const room2 = (await a.call('createRoom', { name: a.name })).code;
await assert.rejects(a.call('inviteFriend', { friend: c.uid, code: room2 }), /ليس في أصدقائك/);
await a.call('inviteFriend', { friend: b.uid, code: room2 });
const inv = (await b.db.from('invites').select('data')).data;
assert.equal(inv.length, 1);
assert.equal(inv[0].data.code, room2);
assert.equal((await a.db.from('invites').select('*')).data.length, 0);
await b.call('joinRoom', { name: b.name, code: inv[0].data.code });
await b.call('dismissInvite', {});
assert.equal((await b.db.from('invites').select('*')).data.length, 0);
await a.call('leaveRoom', { code: room2 });
ok('دعوة صديق: تصل للمدعو فقط، قبولها ينضم للغرفة، وتُحذف');
console.log('\nكل الفحوص الحية نجحت');
process.exit(0);
