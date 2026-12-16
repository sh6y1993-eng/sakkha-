import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } });
const errs = [];
async function open(name) {
  const p = await (await b.newContext({ viewport: { width: 405, height: 943 } })).newPage();
  p.on('pageerror', (e) => errs.push(String(e)));
  await p.addInitScript((n) => { localStorage.setItem('sakkha.settings', JSON.stringify({ name: n, avatar: 0 })); localStorage.setItem('sakkha.tutorial', '1'); }, name);
  await p.goto('http://localhost:4173/'); await p.waitForSelector('.home-stage'); return p;
}
const A = await open('سالم'), B = await open('نورة');
await A.waitForTimeout(3000);
// 1) الأصدقاء
await A.click('.hs-nav button:nth-child(2)'); await B.click('.hs-nav button:nth-child(2)');
await B.waitForFunction(() => /^[A-Z0-9]{6}$/.test(document.querySelector('.mycode code')?.textContent ?? ''), null, { timeout: 20000 });
const codeB = await B.textContent('.mycode code');
await A.fill('.sheet .code-input', codeB); await A.click('text=إضافة');
await A.waitForSelector('text=أضفت نورة', { timeout: 15000 });
await A.waitForSelector('.sheet .rows li', { timeout: 15000 });
console.log('✓ إضافة صديق بالكود', codeB);
await A.click('text=ادعُه للعب');
await B.waitForSelector('.invite', { timeout: 20000 });
console.log('✓ وصلت الدعوة للمدعو فقط:', await B.textContent('.invite p'));
await B.click('.invite >> text=قبول');
await B.waitForSelector('text=الغرفة', { timeout: 15000 }).catch(() => {});
await A.waitForTimeout(2500);
const roomA = await A.locator('.room-code').textContent().catch(() => null);
const roomB = await B.locator('.room-code').textContent().catch(() => null);
console.log('غرفة A:', roomA, 'غرفة B:', roomB);
if (!roomA || roomA !== roomB) throw new Error('لم يدخل اللاعبان نفس الغرفة');
console.log('✓ القبول أدخل الصديق نفس الغرفة');
await A.screenshot({ path: '/tmp/lobby.png' });
console.log('errors', errs);
await b.close();
