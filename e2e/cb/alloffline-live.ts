/**
 * اختبار عملي لانقطاع جميع اللاعبين على الخادم الحقيقي (Supabase) بمتصفحين حقيقيين.
 * يشغّل نسخة الإنتاج المبنية (web/dist) محلياً، لكنها تكلّم دالة catbomb الحقيقية.
 * المسار: غرفة + مباراة بين لاعبين، ثم قطع الشبكة عن الاثنين معاً (انقطاع صامت: لا pagehide ولا disconnect)،
 * الانتظار أطول من 12 + 60 ثانية، ثم عودة الشبكة: المتوقع إلغاء المباراة بلا فوز ولا خسارة ولا خبرة،
 * وإمكانية إنشاء غرفة جديدة. يطبع رمز الغرفة ومعرّفي اللاعبين لفحص الجداول بعد ذلك.
 * يُنشئ بيانات اختبار حقيقية (مستخدمان مجهولان وغرفة ومباراة) ولا يحذف شيئاً.
 * التشغيل: npm run build && npx tsx e2e/cb/alloffline-live.ts
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { launch, sleep } from './lib';

const root = new URL('../../web/dist', import.meta.url).pathname;
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = createServer(async (req, res) => {
  const path = normalize(new URL(req.url!, 'http://x').pathname).replace(/^(\.\.[/\\])+/, '');
  try { res.writeHead(200, { 'content-type': types[extname(path)] ?? 'text/html' }).end(await readFile(join(root, path === '/' ? 'index.html' : path))); }
  catch { res.writeHead(404).end('no'); }
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

let failed = 0;
const ok = (c: boolean, w: string) => { console.log(`${c ? 'نجح' : 'فشل'}: ${w}`); if (!c) failed++; };
const stamp = () => new Date().toISOString().slice(11, 23);
const log = (s: string) => console.log(`[${stamp()}] ${s}`);

const browser = await launch();
const mk = async (name: string) => {
  const context = await browser.newContext({ viewport: { width: 420, height: 880 }, locale: 'ar' });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/catbomb.html`);
  await page.getByTestId('cb-name').waitFor({ timeout: 30000 });
  return { name, context, page, errors };
};
const uidOf = (p: { page: import('playwright-core').Page }) => p.page.evaluate(() => {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (/^sb-.*-auth-token$/.test(k)) { try { return JSON.parse(localStorage.getItem(k)!).user?.id as string; } catch { return null; } }
  }
  return null;
});

try {
  const a = await mk('اختبار-أ');
  const b = await mk('اختبار-ب');
  log(`معرّف أ: ${await uidOf(a)}  معرّف ب: ${await uidOf(b)}`);
  await a.page.getByTestId('cb-name').fill(a.name);
  await a.page.getByTestId('cb-create').click();
  const code = ((await a.page.getByTestId('cb-room-code').textContent({ timeout: 30000 })) ?? '').trim();
  log(`الغرفة: ${code}`);
  await b.page.getByTestId('cb-name').fill(b.name);
  await b.page.getByTestId('cb-join-code').fill(code);
  await b.page.getByTestId('cb-join').click();
  await b.page.getByTestId('cb-room-code').waitFor({ timeout: 30000 });
  await a.page.getByTestId('cb-ready').click();
  await b.page.getByTestId('cb-ready').click();
  await Promise.all([a, b].map((p) => p.page.getByTestId('cb-match').waitFor({ timeout: 45000 })));
  log('بدأت المباراة على الخادم الحقيقي');
  await sleep(14000); // نبضتان على الأقل: الخادم يعرف أنهما حاضران
  ok(true, 'المباراة بدأت والنبضات جارية');

  // انقطاع صامت للاثنين معاً
  await Promise.all([a, b].map((p) => p.context.setOffline(true)));
  const t0 = Date.now();
  log('قُطعت الشبكة عن اللاعبين معاً (صامتاً)');
  const WAIT = 85_000; // أكبر من 12 + 60 مع هامش
  await sleep(WAIT);
  log(`انقضت ${Math.round((Date.now() - t0) / 1000)} ثانية بلا شبكة، نعيدها الآن`);
  await Promise.all([a, b].map((p) => p.context.setOffline(false)));

  // أول من يعود يُفعّل الكشف الكسول
  for (const p of [a, b]) await p.page.getByTestId('cb-end').waitFor({ timeout: 40000 });
  ok(true, 'ظهرت شاشة النهاية عند اللاعبين بعد عودة الشبكة');
  for (const p of [a, b]) {
    const text = (await p.page.getByTestId('cb-end').textContent()) ?? '';
    ok(text.includes('أُلغيت المباراة'), `${p.name}: المباراة أُلغيت`);
    ok(!/فزت|الفائز/.test(text), `${p.name}: لا فائز`);
    ok(/—/.test(text) && !/\+\d+ خبرة/.test(text), `${p.name}: لا خبرة لأحد`);
  }
  await a.page.screenshot({ path: new URL('./screenshots/alloffline-live-A.png', import.meta.url).pathname });

  // بعد الإلغاء: يغادر الاثنان ويقدران على غرفة جديدة
  for (const p of [a, b]) await p.page.getByTestId('cb-leave').click();
  for (const p of [a, b]) await p.page.getByTestId('cb-home').waitFor({ timeout: 20000 });
  await a.page.getByTestId('cb-create').click();
  const code2 = ((await a.page.getByTestId('cb-room-code').textContent({ timeout: 30000 })) ?? '').trim();
  ok(/^[A-Z0-9]{5}$/.test(code2) && code2 !== code, `أ أنشأ غرفة جديدة بعد الإلغاء (${code2})`);
  const errs = [...a.errors, ...b.errors].filter((e) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(e));
  ok(errs.length === 0, `لا أخطاء غير متوقعة في المتصفح ${errs.length ? JSON.stringify(errs.slice(0, 3)) : ''}`);
  console.log(`\nللفحص: الغرفة الأولى ${code}، معرّفا اللاعبين أعلاه، الغرفة الثانية ${code2}`);
} catch (e) {
  console.log('فشل بخطأ:', (e as Error).message);
  failed++;
}
await browser.close();
server.close();
console.log(failed ? `\nفشل ${failed}` : '\nنجح الاختبار');
process.exit(failed ? 1 : 0);
