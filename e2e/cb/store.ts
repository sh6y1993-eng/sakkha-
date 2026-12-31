/**
 * العملات والمتجر بمتصفح حقيقي فوق الخدمة الحقيقية: الرصيد الابتدائي، المكافأة اليومية، زر +، الشراء والتجهيز،
 * ظهور المظاهر في الغرفة، والعملات بعد مباراة ضد البوت.
 *   CHROMIUM_PATH=/usr/bin/google-chrome npm run test:cb:store
 */
import assert from 'node:assert/strict';
import { MemoryCbStore } from '../../supabase/functions/_shared/catbomb/store';
import { launch, openPlayer, runBots, sleep, type Player } from './lib';
import { startCbServer } from './server';

const shots = 'e2e/cb/screenshots/store';
const server = await startCbServer(5207);
const store = server.store as MemoryCbStore;
const browser = await launch();
const all: Player[] = [];
const ok = (s: string) => console.log(`✓ ${s}`);
const opts = { viewport: { width: 390, height: 844 } };
const coins = async (p: Player) => Number((await p.page.getByTestId('cb-coins').textContent())!.trim());
const waitCoins = (p: Player, n: number) => p.page.waitForFunction((x) => document.querySelector('[data-testid="cb-coins"]')?.textContent?.trim() === String(x), n);

try {
  const a = all[all.push(await openPlayer(browser, server.url, 'ناصر', opts)) - 1];
  await waitCoins(a, 200);
  ok('اللاعب الجديد يبدأ بـ 200 عملة');
  await a.page.screenshot({ path: `${shots}/1-home.png` });

  // المكافأة اليومية: زر حقيقي، مرة واحدة
  await a.page.getByTestId('cb-daily').click();
  await waitCoins(a, 300);
  assert.equal(await a.page.getByTestId('cb-daily').count(), 0, 'الزر يختفي بعد الاستلام');
  ok('مكافأة اليوم +100 وتختفي بعد الاستلام');
  await a.page.reload(); await a.page.getByTestId('cb-home').waitFor(); await waitCoins(a, 300);
  assert.equal(await a.page.getByTestId('cb-daily').count(), 0, 'لا تتكرر بعد إعادة التحميل');
  ok('لا تتكرر المكافأة بعد إعادة تحميل الصفحة');

  // زر + والمتجر من الشريط يفتحان المتجر نفسه
  await a.page.getByTestId('cb-plus').click();
  await a.page.getByRole('dialog', { name: 'المتجر' }).waitFor();
  assert.equal((await a.page.getByTestId('cb-store-coins').textContent())!.includes('300'), true);
  await a.page.screenshot({ path: `${shots}/2-store-back.png` });
  // لا رصيد كافٍ: الزر معطّل ويقول كم ينقص
  const poor = a.page.getByTestId('cb-buy-back_neon');
  assert.equal(await poor.isDisabled(), true);
  assert.match((await poor.textContent())!, /ينقصك 1200/);
  ok('شراء ظهر بـ 1500 مرفوض برصيد 300: «ينقصك 1200»');
  await a.page.keyboard.press('Escape'); await a.page.getByRole('dialog').waitFor({ state: 'detached' });
  await a.page.getByTestId('cb-nav-store').click();
  await a.page.getByRole('dialog', { name: 'المتجر' }).waitFor();
  ok('زر + وأيقونة المتجر يفتحان المتجر');

  // رصيد كافٍ (يُمنح من خارج المتصفح كما لو ربح مباريات): شراء حقيقي عبر الخادم
  const mine = a.uid;
  await store.run(async (tx) => { tx.set(`cbCoin/${mine}/test-gift`, { amount: 5000, at: Date.now() }); });
  await a.page.getByTestId('cb-store-tab-title').click();
  await a.page.getByTestId('cb-store-tab-back').click();
  await a.page.reload(); await a.page.getByTestId('cb-home').waitFor(); await waitCoins(a, 5300);
  await a.page.getByTestId('cb-plus').click();
  await a.page.getByTestId('cb-buy-back_neon').click();
  await a.page.getByTestId('cb-equip-back_neon').waitFor();
  assert.equal((await a.page.getByTestId('cb-store-coins').textContent())!.includes('3800'), true, 'خُصم 1500');
  await a.page.getByTestId('cb-equip-back_neon').click();
  await a.page.getByTestId('cb-unequip-back_neon').waitFor();
  assert.ok(await a.page.locator('.cb-root.bk-neon').count(), 'ظهر البطاقة طُبّق');
  ok('شراء ظهر نيون: خصم 1500 وتجهيزه وتطبيقه');
  await a.page.screenshot({ path: `${shots}/3-after-buy.png` });
  // لا شراء مكرر: العنصر المملوك لا يعرض زر شراء
  assert.equal(await a.page.getByTestId('cb-buy-back_neon').count(), 0);
  // لقب (500) وإطار (1000) وصورة (1000)
  for (const [tab, id] of [['title', 'title_king'], ['frame', 'frame_gold'], ['pic', 'pic_bomb']] as const) {
    await a.page.getByTestId(`cb-store-tab-${tab}`).click();
    await a.page.getByTestId(`cb-buy-${id}`).click();
    await a.page.getByTestId(`cb-equip-${id}`).click();
    await a.page.getByTestId(`cb-unequip-${id}`).waitFor();
  }
  assert.equal((await a.page.getByTestId('cb-store-coins').textContent())!.includes(String(5300 - 1500 - 500 - 1000 - 1000)), true);
  ok('لقب 500 وإطار 1000 وصورة 1000 تُشترى وتُجهَّز، والرصيد 1300');
  await a.page.keyboard.press('Escape'); await a.page.getByRole('dialog').waitFor({ state: 'detached' });
  await waitCoins(a, 1300);

  // تظهر المظاهر في الغرفة لصاحبها وللآخرين
  await a.page.getByTestId('cb-create').click();
  await a.page.getByTestId('cb-room-code').waitFor();
  const code = (await a.page.getByTestId('cb-room-code').textContent())!.trim();
  assert.match(await a.page.locator('.cb-seats').textContent() ?? '', /ملك الفتيل/);
  const b = all[all.push(await openPlayer(browser, server.url, 'فهد', opts)) - 1];
  await b.page.getByTestId('cb-join-code').fill(code); await b.page.getByTestId('cb-join').click();
  await b.page.getByTestId('cb-room-code').waitFor().catch(() => {});
  await sleep(800);
  assert.match(await b.page.locator('.cb-seats').textContent() ?? '', /ملك الفتيل/);
  assert.ok(await b.page.locator('.cb-seats .cb-avatar.frame-gold').count(), 'إطار ناصر يظهر عند فهد');
  assert.ok(!(await b.page.locator('.cb-root.bk-neon').count()), 'ظهر ناصر لا يظهر عند فهد (شكل خاص بصاحبه)');
  await b.page.screenshot({ path: `${shots}/4-lobby.png` });
  ok('اللقب والإطار والصورة تظهر لكل أعضاء الغرفة، وظهر البطاقة لصاحبه فقط');
  await b.page.getByTestId('cb-leave').click().catch(() => {});
  await a.page.getByTestId('cb-leave').click();
  await a.page.getByTestId('cb-home').waitFor();

  // مباراة ضد البوت: العملات تصل بعد النهاية (الفوز 100 أو الإكمال 25)
  await a.page.getByTestId('cb-solo').click();
  await a.page.getByTestId('cb-wait').waitFor();
  await a.page.getByTestId('cb-ready').click();
  await a.page.getByTestId('cb-match').waitFor({ timeout: 20_000 });
  const before = 1300;
  await runBots([a], () => 0.5, 240_000);
  await a.page.getByTestId('cb-end').waitFor();
  await a.page.getByTestId('cb-leave').click();
  await a.page.getByTestId('cb-home').waitFor();
  await sleep(600);
  const after = await coins(a);
  assert.ok([before + 100, before + 25].includes(after), `بعد المباراة ضد البوت: ${after}`);
  ok(`العملات بعد مباراة ضد البوت: +${after - before}`);

  assert.deepEqual(all.flatMap((p) => p.errors), [], 'لا أخطاء في المتصفح');
  ok('لا أخطاء في أي متصفح');
  console.log('\nنجحت كل سيناريوهات العملات والمتجر.');
  await browser.close(); await server.close?.();
  process.exit(0);
} catch (e) {
  console.error('فشل:', e);
  for (const p of all) await p.page.screenshot({ path: `${shots}/fail-${p.name}.png` }).catch(() => {});
  await browser.close();
  process.exit(1);
}
