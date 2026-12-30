/** أدوات اختبار الواجهة: لاعبون حقيقيون في سياقات متصفح منفصلة، وبوت يقرأ الشاشة وينقر الأزرار فقط. */
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { existsSync } from 'node:fs';

export interface Player {
  name: string; page: Page; context: BrowserContext; uid: string;
  calls: { name: string; status: number; body: any; action?: string; card?: string }[];
  lastPeek?: string;
  errors: string[]; seenSpectator: boolean;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const launch = (): Promise<Browser> => chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined),
});

export async function openPlayer(browser: Browser, url: string, name: string, options: object = { viewport: { width: 420, height: 880 } }): Promise<Player> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const p: Player = { name, page, context, uid: '', calls: [], errors: [], seenSpectator: false };
  page.on('pageerror', (e) => p.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(m.text()) && p.errors.push(m.text()));
  page.on('response', async (r) => {
    if (!r.url().endsWith('/__cb/call')) return;
    try {
      const req = JSON.parse(r.request().postData() ?? '{}');
      p.calls.push({ name: req.name, status: r.status(), body: await r.json(), action: req.data?.action?.type, card: req.data?.action?.card });
    } catch { /* صفحة أُغلقت */ }
  });
  await page.goto(url);
  await page.getByTestId('cb-home').waitFor();
  p.uid = (await page.evaluate(() => sessionStorage.getItem('cb.uid')))!;
  return p;
}

/** الاسم صار في بطاقة اللاعب (الشريط العلوي)، لا حقلاً على الرئيسية. */
export async function setName(page: Page, name: string): Promise<void> {
  await page.getByTestId('cb-profile-open').click();
  await page.getByTestId('cb-name').fill(name);
  await page.getByTestId('cb-profile-save').click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
}

export async function createRoom(p: Player): Promise<string> {
  await setName(p.page, p.name);
  await p.page.getByTestId('cb-create').click();
  const code = (await p.page.getByTestId('cb-room-code').textContent())!.trim();
  return code;
}
export async function joinRoom(p: Player, code: string, typed = true): Promise<void> {
  await setName(p.page, p.name);
  if (typed) await p.page.getByTestId('cb-join-code').fill(code);
  await p.page.getByTestId('cb-join').click();
  await p.page.getByTestId('cb-room-code').waitFor();
}
export async function readyAll(players: Player[]): Promise<void> {
  for (const p of players) await p.page.getByTestId('cb-ready').click();
  await Promise.all(players.map((p) => p.page.getByTestId('cb-match').waitFor({ timeout: 20_000 })));
}

/** سلوك لاعب: كل ما يفعله نقرات على أزرار الواجهة كما يفعل إنسان. */
export interface BotHooks { snap?: (p: Player, tag: 'window' | 'reinsert' | 'peek' | 'spectator') => Promise<void>; onPeek?: (p: Player) => Promise<void>; playBias?: number; pairBias?: number }
export function makeBot(rand: () => number, hooks: BotHooks = {}) {
  const cats = ['cat_dalla', 'cat_ghutra', 'cat_pearl', 'cat_ship'];
  const actions = ['attack', 'skip', 'shuffle', 'peek'];
  return async function step(p: Player): Promise<'end' | 'acted' | 'idle'> {
    const page = p.page;
    const T = { timeout: 1500 };
    try {
      if (await page.getByTestId('cb-end').count()) return 'end';
      if (!(await page.getByTestId('cb-match').count())) return 'idle';
      if (await page.getByTestId('cb-spectator').count()) p.seenSpectator = true;
      if (hooks.onPeek && await page.getByTestId('cb-peek').count()) await hooks.onPeek(p);
      if (hooks.snap) {
        if (await page.getByTestId('cb-spectator').count()) await hooks.snap(p, 'spectator');
        if (await page.getByTestId('cb-peek').count()) await hooks.snap(p, 'peek');
        if (await page.getByTestId('cb-window').count()) await hooks.snap(p, 'window');
        if (await page.getByTestId('cb-reinsert-confirm').count()) await hooks.snap(p, 'reinsert');
      }
      if (await page.getByTestId('cb-reinsert-confirm').count()) {
        const slider = page.getByTestId('cb-pos');
        const max = Number(await slider.getAttribute('max'));
        await slider.fill(String(1 + Math.floor(rand() * max)), T);
        await page.getByTestId('cb-reinsert-confirm').click(T);
        return 'acted';
      }
      if (await page.getByTestId('cb-nope').count() && rand() < 0.4) { await page.getByTestId('cb-nope').click(T); return 'acted'; }
      const draw = page.getByTestId('cb-draw');
      if (await draw.count() && await draw.isEnabled()) {
        if (rand() < (hooks.playBias ?? 0.45)) {
          for (const a of actions.sort(() => rand() - 0.5)) {
            if (await page.getByTestId(`card-${a}`).count()) {
              await page.getByTestId(`card-${a}`).click(T);
              await page.getByTestId('cb-play').click(T);
              return 'acted';
            }
          }
        }
        if (rand() < (hooks.pairBias ?? 0.5)) {
          for (const c of cats) {
            const card = page.getByTestId(`card-${c}`);
            if (await card.count() && /\(\d\)/.test((await card.getAttribute('aria-label')) ?? '')) {
              await card.click(T);
              await page.getByTestId('cb-pair').click(T);
              await page.locator('[data-testid^="target-"]').first().click(T);
              return 'acted';
            }
          }
        }
        await draw.click(T);
        return 'acted';
      }
    } catch { /* الحالة تغيّرت بين القراءة والنقر: نعيد */ }
    return 'idle';
  };
}

export async function runBots(players: Player[], rand: () => number, maxMs = 240_000, hooks: BotHooks = {}): Promise<void> {
  const step = makeBot(rand, hooks);
  const start = Date.now();
  await Promise.all(players.map(async (p) => {
    while (Date.now() - start < maxMs) {
      const r = await step(p);
      if (r === 'end') return;
      await sleep(r === 'acted' ? 120 : 250);
    }
    throw new Error(`انتهى الوقت دون نهاية مباراة (${p.name})`);
  }));
}

export const mulberry = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
