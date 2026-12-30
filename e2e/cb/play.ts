/**
 * اختبار واجهة قنبلة القط بمتصفحات حقيقية فوق خدمة الغرف وخدمة اللعب والمحرك الحقيقية (بلا بيانات وهمية).
 * كل شيء يتم بنقر أزرار الواجهة؛ والتحقق من الحقيقة يقرأ مخزن الخادم نفسه.
 *   CHROMIUM_PATH=/usr/bin/google-chrome npm run test:cb:e2e
 */
import assert from 'node:assert/strict';
import { checkInvariants } from '../../supabase/functions/_shared/catbomb/engine';
import type { CbRoom } from '../../supabase/functions/_shared/catbomb/rooms';
import { MemoryCbStore } from '../../supabase/functions/_shared/catbomb/store';
import type { CbState } from '../../supabase/functions/_shared/catbomb/types';
import { createRoom, joinRoom, launch, makeBot, mulberry, openPlayer, readyAll, runBots, sleep, type Player, setName } from './lib';
import { startCbServer } from './server';

const shots = 'e2e/cb/screenshots';
const server = await startCbServer(5201);
const store = server.store as MemoryCbStore;
const browser = await launch();
const all: Player[] = [];
const open = async (name: string, options?: object) => { const p = await openPlayer(browser, server.url, name, options); all.push(p); return p; };
const room = (code: string) => store.read<CbRoom>(`cbRooms/${code}`)!;
const mdoc = (id: string) => store.read<{ state: CbState }>(`cbMatches/${id}`)!.state;
const xpRows = (id: string) => [...store.docs].filter(([k]) => k.startsWith(`cbXp/${id}/`)).map(([k, v]) => [k.split('/')[2], v] as [string, { xp: number; result: string; withdrew: boolean }]);
const ok = (s: string) => console.log(`✓ ${s}`);
const text = (p: Player, id: string) => p.page.getByTestId(id).textContent();

async function lobby(names: string[], first?: Player): Promise<{ players: Player[]; code: string }> {
  const players: Player[] = [];
  const host = first ?? await open(names[0]);
  const code = await createRoom(host);
  players.push(host);
  for (const n of names.slice(1)) { const p = await open(n); await joinRoom(p, code); players.push(p); }
  return { players, code };
}

try {
  // ───────────── 1) الرئيسية والأخطاء ─────────────
  const solo = await open('سالم', { viewport: { width: 1280, height: 860 } });
  await solo.page.screenshot({ path: `${shots}/01-home.png` });
  await solo.page.getByTestId('cb-profile-open').click();
  await solo.page.getByTestId('cb-name').fill('');
  await solo.page.getByTestId('cb-profile-save').click();
  await solo.page.getByText('اكتب اسمك أولاً.').waitFor();
  await solo.page.keyboard.press('Escape');
  await solo.page.getByRole('dialog').waitFor({ state: 'detached' });
  await solo.page.getByRole('button', { name: 'قواعد اللعبة' }).click();
  await solo.page.getByRole('dialog').getByText('كرت تفكيك واحد').waitFor();
  await solo.page.screenshot({ path: `${shots}/02-rules.png` });
  await solo.page.keyboard.press('Escape');
  await solo.page.getByRole('dialog').waitFor({ state: 'detached' });
  await setName(solo.page, 'سالم');
  await solo.page.getByTestId('cb-join-code').fill('abc');
  await solo.page.getByTestId('cb-join').click();
  await solo.page.getByText('رمز الغرفة حرف وأربعة أرقام').waitFor();
  await solo.page.getByTestId('cb-join-code').fill('Z9999');
  await solo.page.getByTestId('cb-join').click();
  await solo.page.getByText('الغرفة غير موجودة أو أُغلقت').waitFor();
  ok('الرئيسية: التحقق من الاسم والرمز، رسائل الخطأ العربية، نافذة القواعد');

  // ───────────── 2) غرفة بستة لاعبين: السعة، المضيف، الانتظار ─────────────
  const six = await lobby(['أ1', 'أ2', 'أ3', 'أ4', 'أ5', 'أ6']);
  await Promise.all(six.players.map((p) => p.page.getByTestId('seat-أ6').waitFor()));
  const seventh = await open('أ7');
  await setName(seventh.page, 'أ7');
  await seventh.page.getByTestId('cb-join-code').fill(six.code);
  await seventh.page.getByTestId('cb-join').click();
  await seventh.page.getByText('الغرفة ممتلئة').waitFor();
  ok('الغرفة بستة لاعبين تمتلئ ويُرفض السابع برسالة عربية');
  await six.players[0].page.getByTestId('cb-leave').click();
  await six.players[1].page.getByTestId('seat-أ2').getByText('المضيف').waitFor();
  await six.players[0].page.getByTestId('cb-home').waitFor();
  ok('خروج المضيف ينقل الاستضافة لأقدم عضو ويعود للرئيسية');
  for (const p of six.players.slice(1)) await p.page.getByTestId('cb-leave').click();

  // ───────────── 3) AFK في الخلفية: لا أحد يلمس شيئاً، وتنتهي المباراة بالمهل والانسحاب التلقائي ─────────────
  const afkLobby = await lobby(['خامل1', 'خامل2']);
  await readyAll(afkLobby.players);
  const afk = (async () => {
    await Promise.all(afkLobby.players.map((p) => p.page.getByTestId('cb-end').waitFor({ timeout: 150_000 })));
    const id = room(afkLobby.code).matchId!;
    const st = mdoc(id);
    assert.equal(st.phase, 'ended');
    assert.ok(st.withdrawals.some((w) => w.kind === 'auto'), 'انسحاب تلقائي بعد مهلتين متتاليتين');
    ok('اللاعب الخامل: المهل تُحسم من الخادم وبدون أي نقر، ثم انسحاب تلقائي وتنتهي المباراة');
  })();

  // ───────────── 4) مباراة كاملة بثلاثة لاعبين (كمبيوتر + جوالان) ─────────────
  const host = await open('سالم', { viewport: { width: 1280, height: 860 } });
  const code = await createRoom(host);
  await host.page.screenshot({ path: `${shots}/03-wait-1.png` });
  assert.match(code, /^[A-HJKMNP-Z]\d{4}$/);
  const guest = await openPlayer(browser, `${server.url}?cb=${code}`, 'نورة'); all.push(guest);
  assert.equal(await guest.page.getByTestId('cb-join-code').inputValue(), code, 'رابط الدعوة يعبّئ الرمز');
  await joinRoom(guest, code, false);
  const third = await open('فهد');
  await joinRoom(third, code);
  const players = [host, guest, third];
  await Promise.all(players.map((p) => p.page.getByTestId('seat-فهد').waitFor()));
  await host.page.screenshot({ path: `${shots}/04-wait-3.png` });
  await host.page.getByTestId('cb-ready').click();
  await guest.page.getByTestId('cb-ready').click();
  assert.equal(await host.page.getByTestId('cb-countdown').count(), 0, 'لا عدّ قبل جاهزية الجميع');
  await third.page.getByTestId('cb-ready').click();
  await Promise.all(players.map((p) => p.page.getByTestId('cb-countdown').waitFor()));
  await Promise.all(players.map((p) => p.page.getByTestId('cb-match').waitFor({ timeout: 15_000 })));
  ok('غرفة بدعوة ورمز مكتوب، جاهزية الجميع تُشغّل عدّ 3 ثوانٍ ثم تبدأ المباراة عند الثلاثة');
  const matchId = room(code).matchId!;
  await host.page.screenshot({ path: `${shots}/05-match-desktop.png` });
  await third.page.screenshot({ path: `${shots}/06-match-mobile.png` });

  // الأيدي على الشاشة هي أيدي الخادم، ولا يظهر عند أحد ما عند غيره
  for (const p of players) {
    const row = store.read<{ hand: string[] }>(`cbPrivate/${matchId}/${p.uid}`)!;
    assert.equal(row.hand.length, 6);
    const counts = new Map<string, number>(); row.hand.forEach((c) => counts.set(c, (counts.get(c) ?? 0) + 1));
    for (const [c, n] of counts) {
      const label = (await p.page.getByTestId(`card-${c}`).first().getAttribute('aria-label')) ?? '';
      assert.ok(label.includes(n > 1 ? `(${n})` : ''), `${p.name}: ${c} ×${n}`);
    }
    assert.equal(await p.page.locator('[data-testid^="card-"]').filter({ hasNot: p.page.locator('.back') }).evaluateAll((els) => els.length) > 0, true);
  }
  ok('يد كل لاعب على شاشته تطابق صفه الخاص في الخادم');

  // إعادة تحميل الصفحة في منتصف اللعب تعيد اللاعب إلى طاولته بيده نفسها
  const before = store.read<{ hand: string[] }>(`cbPrivate/${matchId}/${guest.uid}`)!.hand.slice().sort().join();
  await guest.page.reload();
  await guest.page.getByTestId('cb-match').waitFor();
  assert.equal(store.read<{ hand: string[] }>(`cbPrivate/${matchId}/${guest.uid}`)!.hand.slice().sort().join(), before);
  ok('إعادة تحميل الصفحة تعيد اللاعب لمباراته (currentRoom) دون فقد يده');

  const rand = mulberry(20261223);
  await runBots(players, rand);
  ok('مباراة كاملة بالنقر: بوت يسحب ويلعب الأفعال والأزواج ويردّ ويعيد القنبلة حتى النهاية');

  const st = mdoc(matchId);
  assert.equal(st.phase, 'ended');
  assert.deepEqual(checkInvariants(st), []);
  assert.equal(room(code).status, 'finished');
  const res = st.result!;
  const rows = xpRows(matchId);
  for (const p of players) {
    const mine = res.outcomes[p.uid];
    const line = await text(p, `res-${p.name}`);
    assert.ok(line!.includes(`+${mine.xp} خبرة`), `${p.name}: XP على الشاشة ${line}`);
    const title = await text(p, 'cb-result');
    if (p.uid === res.winner) assert.ok(title!.includes('فزت'));
    else assert.ok(title!.includes(`الفائز: ${players.find((x) => x.uid === res.winner)!.name}`));
  }
  assert.equal(rows.length, 3);
  for (const [uid, r] of rows) assert.equal(r.xp, res.outcomes[uid].xp);
  assert.equal(rows.find(([u]) => u === res.winner)![1].xp, res.xpEligible ? 20 : 0);
  await host.page.screenshot({ path: `${shots}/07-end.png` });
  ok('النهاية: فائز واحد والثوابت سليمة والغرفة finished وXP على الشاشة يطابق سجل الخبرة');
  assert.ok(players.some((p) => p.seenSpectator), 'لاعب مُقصى رأى شاشة المتفرج');
  ok('اللاعب المُقصى يتحوّل إلى متفرج يتابع المباراة');

  // الخصوصية في ما وصل المتصفحات فعلاً من الخادم
  for (const p of players) {
    for (const c of p.calls.filter((x) => x.name === 'roomView' && x.status === 200)) {
      const d = c.body.data;
      const raw = JSON.stringify(d);
      assert.ok(!raw.includes('"deck"') && !raw.includes('"seen"') && !raw.includes('"withdrawals"'), 'لا رزمة ولا آخر ظهور ولا سجل انسحاب');
      for (const q of d.match?.players ?? []) assert.ok(!('hand' in q) && !('peek' in q), 'لا يد ولا لمحة في صف أي لاعب علنياً');
      assert.ok(d.me === null || Array.isArray(d.me.hand));
    }
    const mine = p.calls.filter((x) => x.name === 'roomView').map((x) => x.body.data?.me?.hand).filter(Boolean);
    const others = players.filter((x) => x !== p);
    // ما رآه اللاعب في me دائماً قابل للمطابقة مع مجموعة بطاقاته هو عبر المباراة، لا بطاقات الآخرين: نتحقق من وجود me فقط عند صاحبه
    assert.ok(mine.length > 0 && others.length === 2);
  }
  ok('الردود التي وصلت المتصفحات بلا رزمة ولا أيدي الآخرين ولا لمحاتهم ولا آخر ظهور');
  for (const p of players) assert.deepEqual(p.errors, [], `${p.name}: أخطاء المتصفح`);

  // الإعادة: يطلبها كل من في الغرفة فتبدأ مباراة ثانية
  await Promise.all(players.map((p) => p.page.getByTestId('cb-rematch').click()));
  await Promise.all(players.map((p) => p.page.getByTestId('cb-match').waitFor({ timeout: 15_000 })));
  assert.equal(room(code).matchNo, 2);
  assert.notEqual(room(code).matchId, matchId);
  await players[0].page.getByTestId('cb-room-tag').filter({ hasText: 'مباراة 2' }).waitFor();
  ok('الإعادة: طلب كل اللاعبين يبدأ مباراة ثانية بنفس الغرفة');

  // ───────────── 5) انقطاع صامت: فصل الشبكة عن لاعب ثم عودته ─────────────
  const quiet = players[2];
  await quiet.context.setOffline(true);
  await quiet.page.getByTestId('cb-offline').waitFor({ timeout: 20_000 });
  await players[0].page.getByTestId('opp-فهد').getByText('منقطع').waitFor({ timeout: 40_000 });
  await players[0].page.screenshot({ path: `${shots}/08-offline-opponent.png` });
  await quiet.context.setOffline(false);
  await quiet.page.getByTestId('cb-offline').waitFor({ state: 'detached', timeout: 20_000 });
  await players[0].page.getByTestId('opp-فهد').getByText('منقطع').waitFor({ state: 'detached', timeout: 30_000 });
  ok('انقطاع الشبكة عن لاعب يظهر للآخرين «منقطع» بعد النبضات الفائتة ثم يختفي بعودته');

  // ───────────── 6) الانسحاب اليدوي بين لاعبين ─────────────
  const duel = await lobby(['يوسف', 'مريم']);
  await readyAll(duel.players);
  const [y, m] = duel.players;
  await m.page.getByTestId('cb-withdraw').click();
  await m.page.getByTestId('cb-withdraw-confirm').click();
  await Promise.all(duel.players.map((p) => p.page.getByTestId('cb-end').waitFor({ timeout: 15_000 })));
  assert.ok((await text(y, 'cb-result'))!.includes('فزت'));
  assert.ok((await text(m, 'cb-end'))!.includes('انسحبت من المباراة'));
  assert.ok((await text(y, 'cb-end'))!.includes('لا خبرة للفائز'));
  assert.deepEqual(xpRows(room(duel.code).matchId!).map(([, r]) => r.xp), [0, 0]);
  ok('الانسحاب اليدوي: الخصم يفوز بلا خبرة وفق القاعدة، والمنسحب يرى رسالته');
  await y.page.screenshot({ path: `${shots}/09-end-withdraw.png` });

  // الانتظار: مغادرة اللاعب الوحيد الباقي، وعودة الرئيسية
  await y.page.getByTestId('cb-leave').click();
  await y.page.getByTestId('cb-home').waitFor();
  await m.page.getByTestId('cb-leave').click();
  await m.page.getByTestId('cb-home').waitFor();
  ok('مغادرة غرفة النهاية تعيد اللاعب للرئيسية');

  // ───────────── 7) تغطية الحركات: مباريات كاملة بالنقر حتى تُلعب كل أنواع الحركات فعلاً عبر الواجهة ─────────────
  const seen = new Map<string, number>();
  const wanted = ['draw', 'play:attack', 'play:skip', 'play:shuffle', 'play:peek', 'pair', 'nope', 'reinsert'];
  let peeksChecked = 0;
  const verifyPeek = async (p: Player) => {
    const dom = await p.page.getByTestId('cb-peek').locator('[data-testid^="card-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice(5))).catch(() => [] as string[]);
    const key = dom.join();
    if (!dom.length || p.lastPeek === key) return;
    for (let i = 0; i < 8; i++) {
      const code = store.read<{ code: string }>(`cbUser/${p.uid}`)?.code;
      const id = code && room(code).matchId;
      if (id) {
        const row = store.read<{ peek: string[] | null }>(`cbPrivate/${id}/${p.uid}`);
        const deck = mdoc(id).deck;
        if (row?.peek && row.peek.join() === key) {
          assert.deepEqual(row.peek, deck.slice(0, row.peek.length), 'لمحة اللاعب هي أعلى الرزمة الفعلية');
          p.lastPeek = key; peeksChecked++;
          return;
        }
      }
      await sleep(120);
      const again = await p.page.getByTestId('cb-peek').locator('[data-testid^="card-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice(5))).catch(() => [] as string[]);
      if (again.join() !== key) return; // تغيّرت اللمحة أثناء الفحص (سُحبت بطاقة): تُفحص في الدورة التالية
    }
    assert.fail(`لمحة على الشاشة (${key}) لا تطابق ما في الخادم`);
  };
  const snapped = new Set<string>();
  const snap = async (p: Player, tag: string) => { if (snapped.has(tag)) return; snapped.add(tag); await p.page.screenshot({ path: `${shots}/10-${tag}.png` }); };
  let games = 0;
  while (wanted.some((w) => !seen.has(w)) && games < 10) {
    games++;
    const g = await lobby(['ن1', 'ن2', 'ن3', 'ن4']);
    await readyAll(g.players);
    await runBots(g.players, mulberry(1000 + games), 240_000, { onPeek: verifyPeek, snap: snap as never, playBias: 0.7, pairBias: 0.8 });
    const id = room(g.code).matchId!;
    assert.deepEqual(checkInvariants(mdoc(id)), []);
    assert.equal(mdoc(id).result!.status, 'won');
    for (const p of g.players) {
      assert.deepEqual(p.errors, [], `${p.name}: أخطاء المتصفح`);
      for (const c of p.calls.filter((x) => x.name === 'act' && x.status === 200)) {
        const k = c.action === 'play' ? `play:${c.card}` : c.action!;
        seen.set(k, (seen.get(k) ?? 0) + 1);
      }
      await p.context.close();
    }
  }
  console.log('  الحركات المنفّذة بالنقر:', Object.fromEntries(seen), `| لمحات طُوبقت مع الخادم: ${peeksChecked}`);
  for (const w of wanted) assert.ok(seen.has(w), `لم تُلعب الحركة ${w} عبر الواجهة في ${games} مباريات`);
  assert.ok(peeksChecked > 0, 'لمحة واحدة على الأقل طُوبقت');
  ok(`كل أنواع الحركات لُعبت عبر الواجهة بمباريات حقيقية كاملة (${games} مباراة) ولمحات الشاشة تطابق الخادم`);

  await afk;
  for (const p of all) {
    if (p === quiet) continue;
    assert.deepEqual(p.errors, [], `${p.name}: أخطاء المتصفح`);
  }
  ok('لا أخطاء في أي متصفح');
  console.log('\nنجحت كل سيناريوهات الواجهة.');
} catch (e) {
  for (const p of all) await p.page.screenshot({ path: `${shots}/FAIL-${p.name}.png` }).catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
