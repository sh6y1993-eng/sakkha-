/**
 * اللعب ضد البوت بمتصفح حقيقي فوق الخدمة والمحرك الحقيقيين: زر «العب ضد البوت»، مستوى البوت من الخبرة،
 * مباراة كاملة ينقر فيها اللاعب الأزرار والبوت يلعب من الخادم، الخبرة المخفّضة، الإعادة، وخصوصية الاستجابات.
 *   CHROMIUM_PATH=/usr/bin/google-chrome npm run test:cb:solo
 */
import assert from 'node:assert/strict';
import { isBotUid } from '../../supabase/functions/_shared/catbomb/bot';
import type { CbRoom } from '../../supabase/functions/_shared/catbomb/rooms';
import { MemoryCbStore } from '../../supabase/functions/_shared/catbomb/store';
import type { CbState } from '../../supabase/functions/_shared/catbomb/types';
import { launch, mulberry, openPlayer, runBots, sleep, type Player } from './lib';
import { startCbServer } from './server';

const shots = 'e2e/cb/screenshots/solo';
const server = await startCbServer(5203);
const store = server.store as MemoryCbStore;
const browser = await launch();
const all: Player[] = [];
const ok = (s: string) => console.log(`✓ ${s}`);
const xpRows = (id: string) => [...store.docs].filter(([k]) => k.startsWith(`cbXp/${id}/`)).map(([k, v]) => [k.split('/')[2], v] as [string, { xp: number; result: string }]);

async function soloGame(name: string, seedXp: number, seed: number, expectLevel: string): Promise<void> {
  const p = await openPlayer(browser, server.url, name);
  all.push(p);
  if (seedXp) await store.run(async (tx) => { tx.set(`cbXp/old-${name}/${p.uid}`, { code: 'OLD', matchNo: 1, xp: seedXp, result: 'win', withdrew: false, at: Date.now() - 3 * 86_400_000 }); });
  await p.page.getByTestId('cb-name').fill(name);
  await p.page.getByTestId('cb-solo').click();
  await p.page.getByTestId('cb-wait').waitFor();
  const info = (await p.page.getByTestId('cb-solo-info').textContent())!;
  assert.ok(info.includes(expectLevel), `مستوى البوت المعروض ${info}`);
  assert.equal(await p.page.getByTestId('cb-room-code').count(), 0, 'لا رمز دعوة في الغرفة ضد البوت');
  await p.page.screenshot({ path: `${shots}/wait-${expectLevel}.png` });
  ok(`${name}: غرفة ضد بوت ${expectLevel} (الخبرة ${seedXp})`);

  await p.page.getByTestId('cb-ready').click();
  await p.page.getByTestId('cb-match').waitFor({ timeout: 20_000 });
  await p.page.screenshot({ path: `${shots}/match-${expectLevel}.png` });
  await runBots([p], mulberry(seed), 240_000);
  await p.page.getByTestId('cb-end').waitFor();
  await p.page.screenshot({ path: `${shots}/end-${expectLevel}.png` });
  assert.ok(await p.page.getByTestId('cb-solo-xp').count(), 'ملاحظة الخبرة المخفّضة تظهر');

  const code = [...store.docs].filter(([k]) => k.startsWith('cbRooms/')).map(([, v]) => v as CbRoom).find((r) => r.playerUids.includes(p.uid))!.code;
  const room = store.read<CbRoom>(`cbRooms/${code}`)!;
  const bot = room.playerUids.find(isBotUid)!;
  const st = store.read<{ state: CbState }>(`cbMatches/${room.matchId}`)!.state;
  assert.equal(st.phase, 'ended');
  const rows = xpRows(room.matchId!);
  assert.deepEqual(rows.map(([u]) => u), [p.uid], 'خبرة لي وحدي، لا للبوت');
  assert.ok([10, 2].includes(rows[0][1].xp), `الخبرة مخفّضة (${rows[0][1].xp})`);
  assert.ok(room.matchId!.startsWith('bot-'));
  ok(`${name}: مباراة كاملة، الخبرة ${rows[0][1].xp}، والبوت بلا خبرة`);

  // الخصوصية: لا يد للبوت ولا رزمة في أي استجابة
  const views = p.calls.filter((c) => c.name === 'roomView' && c.body?.data);
  assert.ok(views.length > 5);
  let withMatch = 0;
  for (const c of views) {
    const d = c.body.data;
    const asText = JSON.stringify(d);
    assert.ok(!asText.includes('"deck"') && !asText.includes('"drawPile"'), 'لا رزمة في الاستجابة');
    if (d.match) {
      withMatch++;
      assert.ok(!('hand' in d.match) && d.match.players.every((q: object) => !('hand' in q)), 'الصورة العلنية بلا أيدي');
    }
    assert.ok(d.me === null || Array.isArray(d.me.hand), 'يدي وحدي في الحقل الخاص');
    assert.ok(d.players.filter((q: { uid: string }) => q.uid === bot).every((q: object) => !('hand' in q)));
  }
  assert.ok(withMatch > 3);
  ok(`${name}: الاستجابات بلا أيدي البوت ولا الرزمة`);

  // الإعادة: البوت يقبل تلقائياً
  await p.page.getByTestId('cb-rematch').click();
  await p.page.getByTestId('cb-match').waitFor({ timeout: 20_000 });
  assert.equal(store.read<CbRoom>(`cbRooms/${code}`)!.matchNo, 2);
  ok(`${name}: الإعادة بدأت فوراً مع البوت`);
  await runBots([p], mulberry(seed + 1), 240_000);
  await p.page.getByTestId('cb-end').waitFor();
  await p.page.getByTestId('cb-leave').click();
  await p.page.getByTestId('cb-home').waitFor();
  assert.equal(store.read<CbRoom>(`cbRooms/${code}`)!.status, 'closed');
  ok(`${name}: المغادرة تغلق الغرفة`);
}

try {
  await soloGame('سالم', 0, 7, 'سهل');
  await soloGame('فهد', 150, 11, 'متوسط');
  await soloGame('ملا', 800, 19, 'صعب');
  const errs = all.flatMap((p) => p.errors);
  assert.deepEqual(errs, [], 'لا أخطاء في المتصفح');
  ok('لا أخطاء في أي متصفح');
  console.log('\nنجحت كل سيناريوهات اللعب ضد البوت.');
  await browser.close(); await server.close?.();
  process.exit(0);
} catch (e) {
  console.error('فشل:', e);
  for (const p of all) await p.page.screenshot({ path: `${shots}/fail-${p.name}.png` }).catch(() => {});
  await browser.close();
  process.exit(1);
}
