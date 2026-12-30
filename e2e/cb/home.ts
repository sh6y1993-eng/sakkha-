/**
 * كل زر في رئيسية فجّرها يعمل فعلاً، بمتصفح حقيقي فوق الخدمة والمحرك الحقيقيين.
 *   CHROMIUM_PATH=/usr/bin/google-chrome npm run test:cb:home
 */
import assert from 'node:assert/strict';
import type { CbRoom } from '../../supabase/functions/_shared/catbomb/rooms';
import { MemoryCbStore } from '../../supabase/functions/_shared/catbomb/store';
import { launch, openPlayer, sleep, setName, type Player } from './lib';
import { startCbServer } from './server';

const shots = 'e2e/cb/screenshots/home';
const server = await startCbServer(5204);
const store = server.store as MemoryCbStore;
const browser = await launch();
const all: Player[] = [];
const ok = (s: string) => console.log(`✓ ${s}`);
const opts = { viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] };
const open = async (n: string) => { const p = await openPlayer(browser, server.url, n, opts); all.push(p); return p; };
const rooms = () => [...store.docs].filter(([k]) => k.startsWith('cbRooms/')).map(([, v]) => v as CbRoom);
const close = async (p: Player) => { await p.page.keyboard.press('Escape'); await p.page.getByRole('dialog').waitFor({ state: 'detached' }); };

try {
  const a = await open('ناصر');
  await sleep(400);
  await a.page.screenshot({ path: `${shots}/1-home.png` });
  // لاعب جديد: اسم ضيف تلقائي
  assert.match((await a.page.getByTestId('cb-profile-name').textContent())!, /^ضيف \d{3}$/);
  const imgs = await a.page.locator('.cb-home img').evaluateAll((l) => l.map((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0));
  assert.ok(imgs.length >= 10 && imgs.every(Boolean), `صور الرئيسية كلها تحمّلت (${imgs.length})`);
  const noOverflow = await a.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.ok(noOverflow, 'لا تمرير أفقي في الرئيسية');
  ok('لاعب جديد يحصل على اسم ضيف تلقائي');

  // البطاقة الشخصية: تغيير الاسم والصورة يُحفظ ويبقى بعد إعادة التحميل
  await setName(a.page, 'ناصر');
  assert.equal(await a.page.getByTestId('cb-profile-name').textContent(), 'ناصر');
  await a.page.reload(); await a.page.getByTestId('cb-home').waitFor();
  assert.equal(await a.page.getByTestId('cb-profile-name').textContent(), 'ناصر');
  ok('الاسم يُحفظ ويبقى بعد إعادة التحميل');
  await a.page.getByTestId('cb-profile-open').click();
  await a.page.getByTestId('cb-name').fill('   ');
  await a.page.getByTestId('cb-profile-save').click();
  await a.page.getByText('اكتب اسمك أولاً.').waitFor();
  await close(a);
  ok('الاسم الفارغ يُرفض برسالة عربية');

  // الخبرة الحقيقية تظهر ويتحدد منها مستوى البوت
  await store.run(async (tx) => { tx.set(`cbXp/seed1/${a.uid}`, { code: 'OLD', matchNo: 1, xp: 150, result: 'win', withdrew: false, at: Date.now() - 3 * 86_400_000 }); });
  await a.page.reload(); await a.page.getByTestId('cb-home').waitFor();
  await a.page.waitForFunction(() => document.querySelector('[data-testid="cb-xp"]')?.textContent?.includes('150'));
  assert.ok((await a.page.getByTestId('cb-solo-note').textContent())!.includes('متوسط'));
  ok('الخبرة 150 تظهر والمستوى متوسط');

  // قواعد اللعبة
  await a.page.getByTestId('cb-rules').click();
  await a.page.getByRole('dialog').getByText('كرت تفكيك واحد').waitFor();
  await close(a);
  ok('زر قواعد اللعبة يفتح القواعد');

  // دليل البطاقات
  await a.page.getByTestId('cb-nav-cards').click();
  assert.equal(await a.page.getByTestId('cb-guide').locator('li').count(), 8);
  await a.page.screenshot({ path: `${shots}/2-cards.png` });
  await close(a);
  ok('دليل البطاقات يعرض كل الأنواع');

  // ادعُ أصحابك: الرابط حقيقي والنسخ يعمل
  await a.page.getByTestId('cb-nav-invite').click();
  const link = await a.page.getByTestId('cb-link').inputValue();
  assert.ok(link.endsWith('/catbomb.html'), link);
  await a.page.getByTestId('cb-copy-link').click();
  await a.page.getByText('نُسخ الرابط').waitFor();
  assert.equal(await a.page.evaluate(() => navigator.clipboard.readText()), link);
  await close(a);
  ok('نسخ رابط الدعوة يعمل والحافظة تحوي الرابط');

  // الإعدادات: الصوت يُحفظ فعلاً
  await a.page.getByTestId('cb-nav-settings').click();
  const was = await a.page.evaluate(() => JSON.parse(localStorage.getItem('sakkha.settings') ?? '{"sound":true}').sound);
  await a.page.getByTestId('cb-sound').setChecked(!was);
  const now = await a.page.evaluate(() => JSON.parse(localStorage.getItem('sakkha.settings')!).sound);
  assert.equal(now, !was);
  assert.equal(await a.page.getByTestId('cb-exit').count(), 0, 'لا زر رجوع في الصفحة المستقلة');
  await a.page.screenshot({ path: `${shots}/3-settings.png` });
  await close(a);
  ok('مفتاح الأصوات يحفظ الإعداد');

  // إنشاء غرفة
  await a.page.getByTestId('cb-create').click();
  const code = (await a.page.getByTestId('cb-room-code').textContent())!.trim();
  assert.ok(rooms().some((r) => r.code === code && r.playerUids.includes(a.uid)));
  ok(`إنشاء غرفة ${code}`);

  // انضمام برمز بزر Enter ثم بزر «ادخل»، وبرمز خاطئ
  const b = await open('خالد');
  await setName(b.page, 'خالد');
  await b.page.getByTestId('cb-join-code').fill('Z9999');
  await b.page.getByTestId('cb-join-code').press('Enter');
  await b.page.getByText('الغرفة غير موجودة أو أُغلقت').waitFor();
  await b.page.getByTestId('cb-join-code').fill(code.toLowerCase());
  await b.page.getByTestId('cb-join').click();
  await b.page.getByTestId('cb-room-code').waitFor();
  assert.ok(rooms().find((r) => r.code === code)!.playerUids.includes(b.uid));
  ok('الانضمام برمز يعمل (خاطئ مرفوض، صحيح يدخل)');
  await b.page.screenshot({ path: `${shots}/4-joined.png` });

  // العب الآن! ضد البوت بمستوى الخبرة
  const c = await open('سعد');
  await c.page.getByTestId('cb-solo').click();
  await c.page.getByTestId('cb-solo-info').waitFor();
  assert.ok((await c.page.getByTestId('cb-solo-info').textContent())!.includes('سهل'));
  ok('«العب الآن!» يبدأ غرفة ضد بوت سهل (خبرة 0)');

  // الرابط ?cb= يعبّئ الرمز
  const d = await open('فيصل');
  await d.page.goto(`${server.url}?cb=${code}`);
  await d.page.getByTestId('cb-home').waitFor();
  assert.equal(await d.page.getByTestId('cb-join-code').inputValue(), code);
  ok('رابط الدعوة يعبّئ الرمز');

  assert.deepEqual(all.flatMap((p) => p.errors), [], 'لا أخطاء في المتصفح');
  ok('لا أخطاء في أي متصفح');
  console.log('\nنجحت كل أزرار الرئيسية.');
  await browser.close(); await server.close?.();
  process.exit(0);
} catch (e) {
  console.error('فشل:', e);
  for (const p of all) await p.page.screenshot({ path: `${shots}/fail-${p.name}.png` }).catch(() => {});
  await browser.close();
  process.exit(1);
}
