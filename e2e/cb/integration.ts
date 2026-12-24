/**
 * فحص الدمج: صفحة صكّها الرئيسية → أنماط اللعب → «لي فجّرها» → الرجوع، على نسخة الإنتاج المبنية (web/dist)
 * وفوق Supabase الحقيقي (دخول مجهول فقط، بلا إنشاء غرف). يتحقق من: زر النمط، تبديل الشاشة، مشاركة الاسم،
 * عدم تسرّب التصميم بين اللعبتين، رابط الدعوة ?cb=، الاستعادة بعد إعادة التحميل، وخلوّ الأخطاء.
 * التشغيل: npm run build && npm run test:cb:integration
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { launch } from './lib';

const root = new URL('../../web/dist', import.meta.url).pathname;
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const path = normalize(new URL(req.url!, 'http://x').pathname).replace(/^(\.\.[/\\])+/, '');
  try {
    const file = await readFile(join(root, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'content-type': types[extname(path)] ?? (path === '/' ? 'text/html' : 'application/octet-stream') }).end(file);
  } catch { res.writeHead(404).end('no'); }
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const shots = new URL('./screenshots/integration', import.meta.url).pathname;
const { mkdirSync } = await import('node:fs');
mkdirSync(shots, { recursive: true });

let failed = 0;
const ok = (cond: boolean, what: string) => { console.log(`${cond ? 'نجح' : 'فشل'}: ${what}`); if (!cond) failed++; };

const browser = await launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar' });
await context.addInitScript(() => {
  localStorage.setItem('sakkha.tutorial', '1'); // لا نافذة شرح تحجب الأزرار
  if (!localStorage.getItem('sakkha.settings')) localStorage.setItem('sakkha.settings', JSON.stringify({ name: 'فهد', avatar: 2, title: 0, sound: false, volume: 0.6, calm: true }));
});
const page = await context.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

try {
  await page.goto(base + '/');
  await page.locator('.hs-play').waitFor({ timeout: 20000 });
  const sakkhaBg = await bg();
  ok(!(await page.locator('.cb-root').count()), 'صفحة صكّها لا تحوي أي عنصر من لي فجّرها');
  await page.screenshot({ path: `${shots}/1-sakkha-home.png` });

  await page.locator('.hs-play').click();
  await page.locator('.modes-stage').waitFor();
  ok((await page.locator('.mode').count()) === 5, 'شاشة الأنماط فيها خمسة أزرار');
  const boxes = await page.locator('.mode').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }));
  ok(boxes.every((b, i) => i === 0 || b[0] >= boxes[i - 1][1] - 6) && boxes[4][1] <= 844, `الأزرار لا تتراكب وتتسع للشاشة ${JSON.stringify(boxes)}`);
  await page.screenshot({ path: `${shots}/2-modes.png` });

  await page.getByTestId('mode-catbomb').click();
  await page.getByTestId('cb-home').waitFor({ timeout: 20000 });
  ok(await page.getByTestId('cb-name').inputValue() === 'فهد', 'اسم صكّها ظهر جاهزاً في لي فجّرها');
  ok((await page.locator('h1.cb-title').textContent()) === 'لي فجّرها', 'العنوان: لي فجّرها');
  ok(!(await page.locator('.hs-play').count()), 'شاشة صكّها أُزيلت');
  const cbBg = await bg();
  ok(cbBg !== sakkhaBg, `خلفية لي فجّرها (${cbBg}) غير خلفية صكّها (${sakkhaBg})`);
  const h1 = await page.locator('h1.cb-title').evaluate((e) => { const s = getComputedStyle(e); return [s.color, s.fontFamily.includes('Lalezar'), s.fontSize]; });
  ok(h1[0] === 'rgb(217, 164, 65)' && h1[1] === true, `عنوان لي فجّرها بألوانه وخطه الخاصين ${JSON.stringify(h1)}`);
  const inp = await page.getByTestId('cb-name').evaluate((e) => { const s = getComputedStyle(e); return [s.backgroundColor, s.borderTopColor]; });
  ok(inp[0] === 'rgb(22, 16, 31)', `حقل الاسم بتصميم لي فجّرها ${JSON.stringify(inp)}`);
  await page.screenshot({ path: `${shots}/3-catbomb-home.png` });

  await page.reload();
  await page.getByTestId('cb-home').waitFor({ timeout: 20000 });
  ok(true, 'إعادة التحميل تبقيك في لي فجّرها');

  await page.getByTestId('cb-exit').click();
  await page.locator('.hs-play').waitFor({ timeout: 20000 });
  ok(!(await page.locator('.cb-root').count()) && (await bg()) === sakkhaBg, 'الرجوع إلى صكّها يعيد شكلها كما كان');
  await page.reload();
  await page.locator('.hs-play').waitFor({ timeout: 20000 });
  ok(!(await page.locator('.cb-root').count()), 'بعد الرجوع وإعادة التحميل نبقى في صكّها');

  const invite = await context.newPage();
  invite.on('pageerror', (e) => errors.push(e.message));
  await invite.goto(base + '/?cb=ABCDE');
  await invite.getByTestId('cb-home').waitFor({ timeout: 20000 });
  ok(await invite.getByTestId('cb-join-code').inputValue() === 'ABCDE', 'رابط الدعوة ?cb= يفتح لي فجّرها ويعبّئ الرمز');
  await invite.close();

  const standalone = await context.newPage();
  standalone.on('pageerror', (e) => errors.push(e.message));
  await standalone.goto(base + '/catbomb.html');
  await standalone.getByTestId('cb-home').waitFor({ timeout: 20000 });
  ok(!(await standalone.getByTestId('cb-exit').count()), 'الصفحة المستقلة catbomb.html تعمل بلا زر رجوع');
  await standalone.close();
} catch (e) {
  console.log('فشل بخطأ:', (e as Error).message);
  failed++;
  await page.screenshot({ path: `${shots}/error.png` }).catch(() => {});
}
const real = errors.filter((e) => !/Failed to load resource/.test(e));
ok(real.length === 0, `لا أخطاء في المتصفح ${real.length ? JSON.stringify(real.slice(0, 3)) : ''}`);
await browser.close();
server.close();
console.log(failed ? `\nفشل ${failed}` : '\nنجح الفحص كله');
process.exit(failed ? 1 : 0);
