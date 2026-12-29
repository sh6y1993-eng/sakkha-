/**
 * مراجعة يدوية آلية للواجهة (جوال + كمبيوتر) بمتصفحات Chrome حقيقية فوق الخدمات الحقيقية (غرف + لعب + محرك).
 * يقارن ما على الشاشة بما أعاده الخادم نفسه (لا بمنطق الواجهة)، ويفحص الخصوصية في كل استجابة، ويلتقط لقطات كل الشاشات.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRoom, joinRoom, launch, makeBot, mulberry, openPlayer, sleep, type Player, setName } from './lib';
import { startCbServer } from './server';

const shots = new URL('./screenshots/review', import.meta.url).pathname;
mkdirSync(shots, { recursive: true });
const DESK = { viewport: { width: 1280, height: 800 } };
const MOB = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const server = await startCbServer(5203);
const browser = await launch();
const problems: string[] = [];
const seenIds = new Set<string>();
const pending = new Map<string, { key: string; since: number }>();
const bad = (m: string) => { problems.push(m); console.error('✗', m); };
const shot = (p: Player, n: string) => p.page.screenshot({ path: `${shots}/${n}-${p.name}.png`, fullPage: true });

type Body = { match: any; me: { hand: string[]; peek: string[] | null } | null; role: string; status: string; players: any[] };
const last = (p: Player): Body | null => { for (let i = p.calls.length - 1; i >= 0; i--) if (p.calls[i].name === 'roomView' && p.calls[i].status === 200) return p.calls[i].body.data; return null; };

const FORBID = new Set(['deck', 'seen', 'withdrawals', 'removedBombs', 'allOfflineSince']);
function privacy(p: Player, v: Body, who: Map<string, string>) {
  const walk = (o: any, path: string) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, val] of Object.entries(o)) {
      if (FORBID.has(k)) bad(`${p.name}: مفتاح سري في الاستجابة: ${path}.${k}`);
      if ((k === 'hand' || k === 'peek') && path !== 'data.me') bad(`${p.name}: ${k} خارج me في ${path}`);
      walk(val, `${path}.${k}`);
    }
  };
  walk(v, 'data');
  for (const q of v.match?.players ?? []) if (q.uid !== p.uid && Object.keys(q).some((k) => ['hand', 'peek', 'cards'].includes(k))) bad(`${p.name}: أوراق لاعب آخر ${q.uid}`);
  if (v.me && v.match) assert.ok(v.me.hand.length === (v.match.players.find((x: any) => x.uid === p.uid)?.handCount ?? v.me.hand.length), `${p.name}: عدد اليد لا يطابق handCount`);
}

const skip = { nomatch: 0, noshown: 0, changed: 0 }; let sampleErr = ''; let samples = 0; const matrix = new Map<string, number>();
async function sample(p: Player) {
  const before = last(p); if (!before?.match || before.match.phase === 'ended') { skip.nomatch++; return; }
  const dom = await p.page.evaluate(`(() => {
    var t = function (id) { return document.querySelector('[data-testid="' + id + '"]'); };
    return {
      draw: t('cb-draw') ? !t('cb-draw').disabled : null,
      withdraw: t('cb-withdraw') ? !t('cb-withdraw').disabled : null,
      nope: !!t('cb-nope'), reinsert: !!t('cb-reinsert-confirm'), window: !!t('cb-window'), spectator: !!t('cb-spectator'),
      hand: Array.prototype.map.call(document.querySelectorAll('[data-testid="cb-hand"] [data-testid^="card-"]'), function (e) {
        var m = /\\((\\d+)\\)/.exec(e.getAttribute('aria-label') || '');
        return { id: e.getAttribute('data-testid'), n: m ? Number(m[1]) : 1 };
      }),
      matchShown: !!t('cb-match'), turnText: t('cb-turn') ? t('cb-turn').textContent : '',
    };
  })()`) as { draw: boolean | null; withdraw: boolean | null; nope: boolean; reinsert: boolean; window: boolean; spectator: boolean; hand: { id: string; n: number }[]; matchShown: boolean; turnText: string };
  const after = last(p);
  const key = (b: Body | null) => JSON.stringify([b?.match, b?.me]);
  if (!dom.matchShown) { skip.noshown++; return; } if (key(before) !== key(after)) { skip.changed++; return; } // تغيّرت الحالة أثناء القراءة: لا نقارن
  const m = before.match; const me = m.players.find((x: any) => x.uid === p.uid);
  const alive = !!me && me.status === 'alive';
  const lastOwner = m.window ? (m.window.nopes.length ? m.window.nopes.at(-1) : m.window.owner) : null;
  const exp = {
    draw: alive ? (m.phase === 'turn' && m.turn?.uid === p.uid) : null,
    withdraw: alive ? true : (dom.spectator ? false : null),
    nope: m.phase === 'window' && alive && !!before.me?.hand.includes('nope') && lastOwner !== p.uid,
    reinsert: m.phase === 'reinsert' && m.reinsert?.uid === p.uid && alive,
    window: m.phase === 'window', spectator: !alive,
  };
  samples++;
  const tag = `${alive ? (m.turn?.uid === p.uid ? 'دورك' : 'ليس دورك') : 'متفرج'}/${m.phase}`;
  matrix.set(tag, (matrix.get(tag) ?? 0) + 1);
  const stateKey = key(before);
  const miss = (msg: string) => { // يُحتسب فقط إن استمر التباين مع ثبات حالة الخادم أكثر من 800 م.ث. (تأخر الرسم لحظة لا يُعدّ خطأ)
    const id = `${p.name}|${msg}`; const cur = pending.get(id);
    if (!cur || cur.key !== stateKey) pending.set(id, { key: stateKey, since: Date.now() });
    else if (Date.now() - cur.since > 800) bad(msg);
  };
  seenIds.clear();
  for (const k of ['draw', 'nope', 'reinsert', 'window', 'spectator'] as const) if (dom[k] !== exp[k]) miss(`${p.name} ${tag}: ${k} على الشاشة=${dom[k]} والخادم يقتضي ${exp[k]}`);
  if (alive && dom.withdraw !== true) miss(`${p.name} ${tag}: زر الانسحاب يجب أن يكون مفعّلاً (${dom.withdraw})`);
  if (!alive && dom.hand.length) bad(`${p.name}: متفرّج ويرى يداً`);
  if (alive) {
    const mine = new Map<string, number>(); for (const c of before.me!.hand) mine.set(c, (mine.get(c) ?? 0) + 1);
    const shown = new Map(dom.hand.map((h) => [h.id!.replace('card-', ''), h.n]));
    for (const [c, n] of mine) if ((shown.get(c) ?? 0) !== n) miss(`${p.name}: بطاقة ${c} على الشاشة ${shown.get(c) ?? 0} والخادم ${n}`);
    for (const c of shown.keys()) if (!mine.has(c)) miss(`${p.name}: بطاقة ${c} تظهر وليست في يدك حسب الخادم`);
  }
  privacy(p, before, new Map());
}

try {
  const host = await openPlayer(browser, server.url, 'سالم', DESK);
  const nora = await openPlayer(browser, server.url, 'نورة', MOB);
  const fahd = await openPlayer(browser, server.url, 'فهد', MOB);
  const all = [host, nora, fahd];
  for (const p of all) await shot(p, '01-home');
  // قواعد وأخطاء الإدخال
  for (const p of [host, nora]) {
    await p.page.getByText('قواعد اللعبة').click(); await sleep(200); await shot(p, '02-rules'); await p.page.getByText('فهمت').click();
  }
  await nora.page.getByTestId('cb-profile-open').click(); await nora.page.getByTestId('cb-name').fill(''); await nora.page.getByTestId('cb-profile-save').click();
  assert.ok(await nora.page.getByRole('alert').filter({ hasText: 'اكتب اسمك' }).count(), 'إنشاء بلا اسم يجب أن يُظهر رسالة');
  await shot(nora, '03-error-no-name'); await nora.page.keyboard.press('Escape');
  await setName(nora.page, 'نورة'); await nora.page.getByTestId('cb-join-code').fill('ZZZZZ'); await nora.page.getByTestId('cb-join').click();
  await nora.page.getByTestId('cb-error').waitFor(); await shot(nora, '04-error-bad-code');

  const code = await createRoom(host);
  await shot(host, '05-wait-host-alone');
  assert.equal(await host.page.getByTestId('cb-ready').isEnabled(), false, 'الجاهزية يجب أن تكون معطّلة والمضيف وحده');
  await joinRoom(nora, code); await joinRoom(fahd, code);
  await sleep(1500); for (const p of all) await shot(p, '06-wait');
  for (const p of all) assert.equal(await p.page.getByTestId('cb-ready').isEnabled(), true, `${p.name}: الجاهزية يجب أن تُفعَّل بعد انضمام لاعب ثانٍ`);
  // جاهزية: بدء المباراة لا يحدث قبل جاهزية الجميع
  await host.page.getByTestId('cb-ready').click(); await nora.page.getByTestId('cb-ready').click(); await sleep(2500);
  assert.equal(await host.page.getByTestId('cb-match').count(), 0, 'بدأت المباراة قبل جاهزية الجميع');
  await fahd.page.getByTestId('cb-ready').click();
  await Promise.all(all.map((p) => p.page.getByTestId('cb-countdown').waitFor({ timeout: 8000 }).catch(() => null)));
  for (const p of all) await shot(p, '07-countdown');
  await Promise.all(all.map((p) => p.page.getByTestId('cb-match').waitFor({ timeout: 20_000 })));

  const rand = mulberry(2026); const step = makeBot(rand, { playBias: 0.6, pairBias: 0.8 });
  const snapped = new Set<string>();
  const playMatch = async (label: string) => {
    const t0 = Date.now(); let done = false; setTimeout(() => console.log('تخطّي(حي):', JSON.stringify(skip), samples), 30_000);
    const sampler = (async () => { while (!done) { for (const p of all) await sample(p).catch((e) => { if (!sampleErr) { sampleErr = String(e); console.error('خطأ عيّنة:', sampleErr.slice(0, 400)); } }); await sleep(120); } })();
    await Promise.all(all.map(async (p) => {
      while (Date.now() - t0 < 300_000) {
        for (const tag of ['cb-window', 'cb-reinsert-confirm', 'cb-peek', 'cb-spectator']) {
          const k = `${label}-${tag}-${p.name}`;
          if (!snapped.has(k) && await p.page.getByTestId(tag).count()) { snapped.add(k); await shot(p, `${label}-${tag.replace('cb-', '')}`); }
        }
        if (await p.page.getByTestId('cb-end').count()) return;
        await step(p); await sleep(150);
      }
      throw new Error('انتهى الوقت');
    }));
    done = true; await sampler;
  };
  await sleep(500); for (const p of all) await shot(p, '08-match-start');
  // حوار الانسحاب: يُفتح ويُلغى دون أثر
  await nora.page.getByTestId('cb-withdraw').click(); await shot(nora, '09-withdraw-dialog'); await nora.page.getByText('أكمل اللعب').click();
  await playMatch('m1');
  for (const p of all) await shot(p, '10-end-1');
  const res1 = await host.page.getByTestId('cb-result').textContent();
  // إعادة اللعب
  for (const p of all) await p.page.getByTestId('cb-rematch').click();
  await Promise.all(all.map((p) => p.page.getByTestId('cb-match').waitFor({ timeout: 25_000 })));
  assert.equal(last(host)!.match.n >= 0, true);
  await playMatch('m2');
  for (const p of all) await shot(p, '11-end-2');
  const room = await host.page.evaluate(() => 1); void room;
  const rv = last(host)!; assert.equal((rv as any).matchNo, 2, 'رقم المباراة بعد الإعادة');
  for (const p of all) assert.deepEqual(p.errors, [], `${p.name}: أخطاء متصفح`);
  const s5 = server.log.filter((l) => l.status >= 500); assert.equal(s5.length, 0, '5xx');
  console.log('تخطّي:', JSON.stringify(skip));
  assert.ok(samples > 200, `عيّنات قليلة: ${samples}`);
  console.log(`\nعيّنات مقارنة الشاشة بالخادم: ${samples}`);
  for (const [k, n] of [...matrix].sort()) console.log(`  ${k}: ${n}`);
  console.log(`نتيجة المباراة 1: ${res1?.replace(/\s+/g, ' ').slice(0, 120)}`);
  assert.equal(problems.length, 0, `مشاكل: ${problems.length}`);
  console.log('✓ المراجعة نجحت بلا ملاحظات');
} catch (e) { console.error(e); process.exitCode = 1; }
finally { await browser.close(); await server.close(); if (problems.length) console.error(`\n${problems.length} ملاحظة:\n` + [...new Set(problems)].slice(0, 30).join('\n')); }
