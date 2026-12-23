/**
 * مباراة كاملة عبر الواجهة بمتصفحات حقيقية فوق Postgres المحلي (جداول الترحيل الحقيقية بدل الذاكرة):
 * يختبر معاملات SERIALIZABLE مع استطلاع ونبضات وtick متزامنة من عدة لاعبين.
 *   TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:54329/postgres npm run test:cb:e2e:pg
 */
import assert from 'node:assert/strict';
import { pgCbStore } from '../../supabase/functions/_shared/catbomb/pgStore';
import { psqlDb, session } from '../../supabase/tests/psqlDb';
import { createRoom, joinRoom, launch, mulberry, openPlayer, readyAll, runBots, type Player } from './lib';
import { startCbServer } from './server';

const admin = process.env.TEST_DATABASE_URL;
if (!admin) throw new Error('حدّد TEST_DATABASE_URL');
const DB = 'cb_e2e';
const url = Object.assign(new URL(admin), { pathname: `/${DB}` }).toString();
const root = session(admin);
await root.run(`drop database if exists ${DB} with (force)`);
await root.run(`create database ${DB}`);
await root.close();
const sql = session(url);
for (const f of ['supabase/tests/shim.sql', 'supabase/migrations/20261213000000_sakkha.sql', 'supabase/migrations/20261215000000_social.sql',
  'supabase/migrations/20261222000000_catbomb.sql', 'supabase/migrations/20261223000000_catbomb_xp.sql']) await sql.run(`\\i ${f}\nselect 1`);

const server = await startCbServer(5202, pgCbStore(psqlDb(url), 25));
const browser = await launch();
const players: Player[] = [];
try {
  const host = await openPlayer(browser, server.url, 'سالم'); players.push(host);
  const code = await createRoom(host);
  for (const n of ['نورة', 'فهد']) { const p = await openPlayer(browser, server.url, n); players.push(p); await joinRoom(p, code); }
  await readyAll(players);
  await runBots(players, mulberry(77), 300_000);
  const [match] = await sql.run(`select id from cb_matches order by created_at desc limit 1`);
  assert.equal((await sql.run(`select state->>'phase' from cb_matches where id = '${match}'`))[0], 'ended');
  assert.equal((await sql.run(`select status from cb_rooms where code = '${code}'`))[0], 'finished');
  assert.equal((await sql.run(`select count(*) from cb_xp_log where match_id = '${match}'`))[0], '3');
  assert.equal((await sql.run(`select ended_at is not null from cb_matches where id = '${match}'`))[0], 't');
  const res = JSON.parse((await sql.run(`select state->'result' from cb_matches where id = '${match}'`))[0]);
  for (const p of players) {
    const xp = (await sql.run(`select xp from cb_xp_log where match_id = '${match}' and user_id = '${p.uid}'`))[0];
    assert.equal(Number(xp), res.outcomes[p.uid].xp);
    assert.ok((await p.page.getByTestId(`res-${p.name}`).textContent())!.includes(`+${xp} خبرة`));
    assert.deepEqual(p.errors, [], `${p.name}: أخطاء المتصفح`);
  }
  const bad = server.log.filter((l) => l.status >= 500);
  assert.equal(bad.length, 0, `أخطاء خادم: ${JSON.stringify(bad.slice(0, 2))}`);
  const rejected = server.log.filter((l) => l.status === 400 && (l.body as { code?: string }).code === 'busy');
  assert.equal(rejected.length, 0);
  console.log(`✓ مباراة كاملة من ثلاثة متصفحات فوق Postgres: ${server.log.length} طلباً، بلا أخطاء 5xx، والنتيجة وXP في الجداول تطابق الشاشة`);
} catch (e) {
  for (const p of players) await p.page.screenshot({ path: `e2e/cb/screenshots/FAIL-pg-${p.name}.png` }).catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
  await sql.close();
  const r2 = session(admin);
  await r2.run(`drop database if exists ${DB} with (force)`).catch(() => {});
  await r2.close();
}
