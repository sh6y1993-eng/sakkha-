/** مباراة كاملة عبر الواجهة في متصفحين منفصلين (كمبيوتر + جوال). */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, devices, type Page } from 'playwright-core';
import { startServer } from './server';

const shots = 'e2e/screenshots';
mkdirSync(shots, { recursive: true });
const server = await startServer(5199);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const errors: string[] = [];

async function open(options: object, url = server.url) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_INTERNET_DISCONNECTED') && errors.push(m.text()));
  await page.goto(url);
  return page;
}
const shot = (p: Page, name: string, full = false) => p.screenshot({ path: `${shots}/${name}.png`, fullPage: full });
const doc = <T>(path: string) => server.store.docs.get(path) as T;

try {
  const a = await open({ viewport: { width: 1280, height: 860 } });
  await a.getByLabel('اسمك في اللعبة').waitFor();
  await shot(a, '01-home');
  await a.getByRole('button', { name: 'إنشاء غرفة' }).click();
  await a.getByText('اكتب اسمك أولاً.').waitFor();
  await a.getByRole('button', { name: 'قواعد اللعبة' }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'إغلاق' }).click();
  await a.getByLabel('اسمك في اللعبة').fill('سالم');
  await a.getByRole('button', { name: 'إنشاء غرفة' }).click();
  await a.getByRole('heading', { name: 'غرفة الانتظار' }).waitFor();
  const code = new URL(a.url()).searchParams.get('room')!;

  const b = await open(devices['Pixel 7'], `${server.url}/?room=${code}`);
  await b.getByLabel('اسمك في اللعبة').fill('نورة');
  await b.getByRole('button', { name: `ادخل الغرفة ${code}` }).click();
  await a.getByText('نورة، متصل').waitFor();
  await shot(a, '02-lobby');
  await a.getByRole('button', { name: 'بدء المباراة' }).click();
  await Promise.all([a, b].map((p) => p.getByTestId('deck-count').filter({ hasText: '44' }).waitFor()));
  console.log('✓ غرفة ودخول برابط الدعوة وبدء المباراة');

  // انقطاع أحد اللاعبين وعودته
  await b.context().setOffline(true);
  await b.getByText('انقطع الإنترنت').waitFor();
  await a.getByText('نورة غير متصل').waitFor({ timeout: 60_000 });
  await b.context().setOffline(false);
  await a.getByText('نورة غير متصل').waitFor({ state: 'detached', timeout: 30_000 });
  console.log('✓ انقطاع الإنترنت يظهر للطرفين ثم تعود المباراة');

  const room = () => doc<{ matchId: string }>(`rooms/${code}`);
  const match = () => doc<any>(`matches/${room().matchId}`);
  const uidOf = (name: string) => Object.entries(match().names).find(([, n]) => n === name)![0];
  const pages = () => ({ [uidOf('سالم')]: a, [uidOf('نورة')]: b }) as Record<string, Page>;

  let turns = 0;
  const used = new Set<string>();
  let reloaded = false;
  while (match().status === 'playing') {
    const m = match();
    const actor: string = m.pending ? m.pending.defender : m.turn;
    const page = pages()[actor];
    const waiting = Object.values(pages()).find((p) => p !== page)!;
    if (m.pending) {
      await shot(page, `05-shield-${m.pending.type}`);
      const use = !used.has('shield');
      await page.getByRole('button', { name: use ? 'استخدم الحماية' : 'ارفض' }).click();
      used.add(use ? 'shield' : 'decline');
    } else {
      // لا يستطيع من ليس دوره السحب
      assert.equal(await waiting.getByRole('button', { name: 'اسحب ورقة' }).last().isDisabled(), true);
      await page.locator('[role=status]', { hasText: /^دورك$/ }).waitFor();
      let played = false;
      for (const kind of ['killer', 'burn', 'joker']) {
        const held = page.locator(`.held[data-kind=${kind}]`).first();
        if (!(await held.count())) continue;
        await held.click();
        const target = page.locator('.slot.target').first();
        if (await target.count()) {
          const first = !used.has(kind);
          if (first) await shot(page, `04-pick-${kind}`);
          await target.click(); used.add(kind); played = true;
          if (first) { await page.waitForTimeout(450); await shot(page, `07-fx-${kind}`); }
          break;
        }
        await held.click();
      }
      if (!played) await page.getByRole('button', { name: 'اسحب ورقة' }).last().click();
    }
    await assert.doesNotReject(async () => {
      for (let i = 0; i < 100 && match().version === m.version; i++) await new Promise((r) => setTimeout(r, 30));
      assert.notEqual(match().version, m.version);
    });
    turns++;
    // المزامنة: الشاشتان تعرضان نفس عدد الأوراق واللوحتين
    const now = match();
    if (now.status === 'playing') {
      for (const [uid, p] of Object.entries(pages())) {
        await p.getByTestId('deck-count').filter({ hasText: `${now.deckCount} ورقة` }).waitFor();
        const other = now.players.find((x: string) => x !== uid);
        for (const [who, id] of [['me', uid], ['opponent', other]]) {
          const expected = now.boards[id].map((c: unknown) => !!c);
          await p.waitForFunction(([w, e]) =>
            [...document.querySelectorAll(`[data-player=${w}] .slot`)].map((s) => s.classList.contains('covered')).join() === e,
            [who, expected.join()] as const);
        }
      }
    }
    if (turns === 14) {
      await a.waitForTimeout(1800); await shot(a, '03-match-desktop'); await shot(b, '03-match-mobile');
      // الطاولة كاملة (اللوحتان والرزمة) ظاهرة على الجوال دون تمرير
      const bottom = await b.locator('.center').evaluate((e) => e.getBoundingClientRect().bottom);
      const tray = await b.locator('.tray').evaluate((e) => e.getBoundingClientRect().top);
      assert.ok(bottom <= tray + 1, `الطاولة لا تتسع على الجوال: ${bottom} > ${tray}`);
      await b.setViewportSize({ width: 360, height: 640 });
      assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'تمرير أفقي على 360px');
      await shot(b, '03-match-small');
      await b.setViewportSize(devices['Pixel 7'].viewport);
    }
    if (turns === 6 && !reloaded && now.status === 'playing') {
      await b.reload();
      await b.getByTestId('deck-count').filter({ hasText: `${match().deckCount} ورقة` }).waitFor();
      reloaded = true;
      console.log('✓ إعادة تحميل صفحة اللاعب تعيده إلى نفس الطاولة');
    }
  }
  const result = match().result;
  await a.getByRole('button', { name: 'إعادة اللعب' }).waitFor();
  await shot(a, '06-end-a'); await shot(b, '06-end-b', true);
  console.log(`✓ مباراة كاملة: ${turns} حركة، النتيجة ${result.reason}، الفائز ${result.winner ? match().names[result.winner] : 'تعادل'}`);
  console.log(`  بطاقات خاصة استُخدمت عبر الواجهة: ${[...used].join(', ')}`);

  await a.getByRole('button', { name: 'إعادة اللعب' }).click();
  await b.getByRole('button', { name: 'خصمك يبي إعادة، وافق' }).click();
  await Promise.all([a, b].map((p) => p.getByTestId('deck-count').filter({ hasText: '44' }).waitFor()));
  console.log('✓ إعادة اللعب بموافقة الطرفين');

  await b.getByRole('button', { name: 'مغادرة' }).click();
  await b.getByRole('button', { name: 'غادر', exact: true }).click();
  await a.getByText('غادر أحد اللاعبين').waitFor();
  console.log('✓ المغادرة تنهي المباراة عند الطرفين');

  // أزرار «لعب أونلاين» و«الانضمام لغرفة» بالكود والإعدادات
  const c = await open({ viewport: { width: 390, height: 780 } });
  const d = await open({ viewport: { width: 390, height: 780 } });
  await c.getByLabel('اسمك في اللعبة').fill('فهد');
  await d.getByLabel('اسمك في اللعبة').fill('دانة');
  await c.getByRole('button', { name: 'لعب أونلاين' }).click();
  await c.getByRole('heading', { name: 'غرفة الانتظار' }).waitFor();
  await d.getByRole('button', { name: 'لعب أونلاين' }).click();
  await c.getByText('دانة، متصل').waitFor();
  console.log('✓ «لعب أونلاين» يجمع لاعبين في غرفة واحدة');
  const quick = new URL(c.url()).searchParams.get('room')!;
  await d.getByRole('button', { name: 'مغادرة الغرفة' }).click();
  await d.getByLabel('كود الغرفة').fill(quick);
  await d.getByRole('button', { name: 'الانضمام لغرفة' }).click();
  await c.getByText('دانة، متصل').waitFor();
  await c.getByRole('button', { name: 'مغادرة الغرفة' }).click();
  await d.getByText('الغرفة أُغلقت.').waitFor();
  await d.getByRole('button', { name: 'الإعدادات' }).click();
  await d.getByLabel('تشغيل الأصوات').uncheck();
  await d.getByLabel('تقليل الحركة').check();
  assert.equal(await d.evaluate(() => document.documentElement.classList.contains('calm')), true);
  console.log('✓ الانضمام بالكود وإغلاق الغرفة والإعدادات');

  assert.deepEqual(errors, []);
  console.log('✓ لا أخطاء في المتصفح');
} finally {
  await browser.close();
  await server.close();
}
