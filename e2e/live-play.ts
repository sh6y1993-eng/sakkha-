/** متصفحان على مشروع Supabase الحقيقي (web/.env.local). التشغيل: npm run test:live:ui */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, devices, type Page } from 'playwright-core';
import { createServer } from 'vite';

const shots = 'e2e/screenshots';
mkdirSync(shots, { recursive: true });
const vite = await createServer({
  configFile: fileURLToPath(new URL('../web/vite.config.ts', import.meta.url)), logLevel: 'error',
  server: { port: 5198, strictPort: true },
});
await vite.listen();
const url = 'http://localhost:5198';
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, proxy });

const errors: string[] = [];
const latest = new Map<Page, any>(); // آخر حالة مباراة جلبتها كل صفحة
let pushes = 0;

async function open(options: object, at = url) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_INTERNET_DISCONNECTED') && errors.push(m.text()));
  page.on('websocket', (ws) => ws.on('framereceived', (f) => String(f.payload).includes('postgres_changes') && pushes++));
  page.on('response', async (r) => {
    if (!r.url().includes('/rest/v1/matches') || r.request().method() !== 'GET' || !r.ok()) return;
    const rows = await r.json().catch(() => null);
    const data = rows?.[0]?.data;
    const old = latest.get(page);
    if (data && (!old || old.code !== data.code || data.version >= old.version || data.version === 1)) latest.set(page, data);
  });
  await page.goto(at);
  return page;
}
const shot = (p: Page, name: string, full = false) => p.screenshot({ path: `${shots}/live-${name}.png`, fullPage: full });
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 30_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    assert.ok(Date.now() < end, `انتهت المهلة: ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}
const covered = (p: Page, who: string) => p.evaluate((w) =>
  [...document.querySelectorAll(`[data-player=${w}] .slot`)].map((s) => s.classList.contains('covered')).join(), who);

try {
  const a = await open({ viewport: { width: 1280, height: 860 } });
  await a.getByLabel('اسمك في اللعبة').fill('سالم');
  await a.getByRole('button', { name: 'إنشاء غرفة' }).click();
  await a.getByRole('heading', { name: 'غرفة الانتظار' }).waitFor();
  const code = new URL(a.url()).searchParams.get('room')!;
  const b = await open(devices['Pixel 7'], `${url}/?room=${code}`);
  await b.getByLabel('اسمك في اللعبة').fill('نورة');
  await b.getByRole('button', { name: `ادخل الغرفة ${code}` }).click();
  await a.getByText('نورة، متصل').waitFor();
  await shot(a, '02-lobby');
  await a.getByRole('button', { name: 'بدء المباراة' }).click();
  await Promise.all([a, b].map((p) => p.getByTestId('deck-count').filter({ hasText: '44' }).waitFor()));
  console.log(`✓ دخول وغرفة ${code} ورابط دعوة وبدء المباراة`);

  await b.context().setOffline(true);
  await b.getByText('انقطع الإنترنت').waitFor();
  await a.getByText('نورة غير متصل').waitFor({ timeout: 90_000 });
  await b.context().setOffline(false);
  await a.getByText('نورة غير متصل').waitFor({ state: 'detached', timeout: 60_000 });
  console.log('✓ الانقطاع والعودة يظهران للخصم');

  await until(() => latest.has(a) && latest.has(b), 'حالة المباراة');
  const names = latest.get(a).names as Record<string, string>;
  const uid = (n: string) => Object.keys(names).find((k) => names[k] === n)!;
  const pages: Record<string, Page> = { [uid('سالم')]: a, [uid('نورة')]: b };
  const used = new Set<string>();
  const lag: number[] = [];
  let turns = 0;
  let status = 'playing';
  let m = latest.get(a);

  while (status === 'playing') {
    assert.ok(turns < 90, 'المباراة لم تنتهِ');
    const actor: string = m.pending ? m.pending.defender : m.turn;
    const page = pages[actor];
    const waiting = Object.values(pages).find((p) => p !== page)!;
    let click: () => Promise<void>;
    if (m.pending) {
      await shot(page, `05-shield-${m.pending.type}`);
      const use = !used.has('shield');
      used.add(use ? 'shield' : 'decline');
      click = () => page.getByRole('button', { name: use ? 'استخدم الحماية' : 'ارفض' }).click();
    } else {
      assert.equal(await waiting.getByRole('button', { name: 'اسحب ورقة' }).last().isDisabled(), true);
      await page.locator('[role=status]', { hasText: /^دورك$/ }).waitFor();
      click = () => page.getByRole('button', { name: 'اسحب ورقة' }).last().click();
      for (const kind of ['killer', 'burn', 'joker']) {
        const held = page.locator(`.held[data-kind=${kind}]`).first();
        if (!(await held.count())) continue;
        await held.click();
        const target = page.locator('.slot.target').first();
        if (await target.count()) { used.add(kind); click = () => target.click(); break; }
        await held.click();
      }
    }
    const reply = page.waitForResponse((r) => r.url().includes('/functions/v1/game') && r.request().method() === 'POST');
    const start = Date.now();
    await click();
    const res = await reply;
    assert.ok(res.ok(), `الحركة رُفضت: ${res.status()} ${await res.text()}`);
    const { version } = (await res.json()).data;
    await until(() => latest.get(waiting)?.version >= version, 'وصول الحركة للخصم');
    lag.push(Date.now() - start);
    await until(() => latest.get(page)?.version >= version, 'وصول الحركة لصاحبها');
    m = latest.get(page);
    status = m.status;
    turns++;
    if (status === 'playing') {
      await until(async () =>
        (await covered(a, 'me')) === (await covered(b, 'opponent')) &&
        (await covered(b, 'me')) === (await covered(a, 'opponent')), 'تطابق اللوحتين');
      for (const p of [a, b]) await p.getByTestId('deck-count').filter({ hasText: `${m.deckCount} ورقة` }).waitFor();
    }
    if (turns === 6) {
      await b.reload();
      await b.getByTestId('deck-count').filter({ hasText: `${m.deckCount} ورقة` }).waitFor();
      console.log('✓ إعادة تحميل الصفحة تعيد اللاعب إلى الطاولة');
    }
    if (turns === 14) { await a.waitForTimeout(1500); await shot(a, '03-match-desktop'); await shot(b, '03-match-mobile'); }
  }
  await a.getByRole('button', { name: 'إعادة اللعب' }).waitFor();
  await b.getByRole('button', { name: 'إعادة اللعب' }).waitFor();
  await shot(a, '06-end-a'); await shot(b, '06-end-b', true);
  lag.sort((x, y) => x - y);
  console.log(`✓ مباراة كاملة: ${turns} حركة، ${m.result.reason}`);
  console.log(`  من الضغطة حتى وصول الحركة للخصم: وسيط ${lag[lag.length >> 1]}ms، 90% ${lag[Math.floor(lag.length * 0.9)]}ms، أقصى ${lag.at(-1)}ms`);
  console.log(`  بطاقات خاصة عبر الواجهة: ${[...used].join(', ') || 'لا شيء'} | إشعارات Realtime: ${pushes}`);

  await a.getByRole('button', { name: 'إعادة اللعب' }).click();
  await b.getByRole('button', { name: 'خصمك يبي إعادة، وافق' }).click();
  await Promise.all([a, b].map((p) => p.getByTestId('deck-count').filter({ hasText: '44' }).waitFor()));
  console.log('✓ إعادة اللعب');
  await b.getByRole('button', { name: 'مغادرة' }).click();
  await b.getByRole('button', { name: 'غادر', exact: true }).click();
  await a.getByText('غادر أحد اللاعبين').waitFor();
  console.log('✓ المغادرة تنهي المباراة عند الطرفين');

  const c = await open({ viewport: { width: 390, height: 780 } });
  const d = await open({ viewport: { width: 390, height: 780 } });
  await c.getByLabel('اسمك في اللعبة').fill('فهد');
  await d.getByLabel('اسمك في اللعبة').fill('دانة');
  await c.getByRole('button', { name: 'لعب أونلاين' }).click();
  await c.getByRole('heading', { name: 'غرفة الانتظار' }).waitFor();
  await d.getByRole('button', { name: 'لعب أونلاين' }).click();
  await c.getByText('دانة، متصل').waitFor();
  console.log('✓ «لعب أونلاين» يجمع لاعبين');
  await c.getByRole('button', { name: 'مغادرة الغرفة' }).click();
  await d.getByText('الغرفة أُغلقت.').waitFor();
  console.log('✓ إغلاق الغرفة يصل للطرف الآخر');
} finally {
  console.log(errors.length ? `أخطاء المتصفح:\n${[...new Set(errors)].join('\n')}` : '✓ لا أخطاء في المتصفح');
  await browser.close();
  await vite.close();
}
