import { createRoom, joinRoom, launch, openPlayer, readyAll } from './lib';
import { startCbServer } from './server';
const server = await startCbServer(5204); const browser = await launch();
try {
  const a = await openPlayer(browser, server.url, 'سالم', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const b = await openPlayer(browser, server.url, 'نورة');
  const code = await createRoom(a); await joinRoom(b, code); await readyAll([a, b]);
  await a.page.getByTestId('cb-match').waitFor({ timeout: 20000 });
  await a.page.evaluate(`(() => { const h = document.querySelector('[data-testid="cb-hand"]'); const c = h.querySelector('[data-testid^="card-"]');
    const mk = (small) => { const n = c.cloneNode(true); n.setAttribute('data-testid','card-attack'); n.querySelector('.nm').textContent = 'عدّيها ودبّلها'; if (small) n.classList.add('small'); return n; };
    const box = document.createElement('div'); box.className = 'cb-fan'; box.append(mk(false), mk(true)); h.prepend(box); })()`);
  await a.page.getByTestId('cb-hand').screenshot({ path: 'e2e/cb/screenshots/cardname-mobile.png' });
  await b.page.setViewportSize({ width: 1280, height: 800 });
  await b.page.getByTestId('cb-match').waitFor();
  await b.page.evaluate(`(() => { const h = document.querySelector('[data-testid="cb-hand"]'); const c = h.querySelector('[data-testid^="card-"]'); const n = c.cloneNode(true); n.querySelector('.nm').textContent = 'عدّيها ودبّلها'; const box = document.createElement('div'); box.className='cb-fan'; box.append(n); h.prepend(box); })()`);
  await b.page.getByTestId('cb-hand').screenshot({ path: 'e2e/cb/screenshots/cardname-desktop.png' });
} finally { await browser.close(); await server.close(); }
