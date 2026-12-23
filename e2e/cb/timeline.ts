/** يطبع تسلسل اكتشاف الانقطاع الصامت بالمللي ثانية من خدمات اللعب الحقيقية (ذاكرة)، بخطوة 500 م.ث. للقراءة فقط. */
import { CbPlayService } from '../../supabase/functions/_shared/catbomb/play.ts';
import { CbRoomService } from '../../supabase/functions/_shared/catbomb/rooms.ts';
import { MemoryCbStore } from '../../supabase/functions/_shared/catbomb/store.ts';
import type { CbState } from '../../supabase/functions/_shared/catbomb/types.ts';
import { seeded } from '../../supabase/tests/catbomb/helpers.ts';

async function run(title: string, silentFirstActive: boolean, lastBeatOfSilent: number, allSilent = false) {
  const store = new MemoryCbStore(); let clock = 1_000_000; let n = 0; const r = seeded(11);
  const rooms = new CbRoomService({ store, now: () => clock, randomInt: (k) => r.int(k), newId: () => `m${++n}` });
  const play = new CbPlayService(rooms);
  const { code } = await rooms.createRoom('A', 'أ'); await rooms.joinRoom('B', 'ب', code); await rooms.joinRoom('C', 'ج', code);
  for (const u of ['A', 'B', 'C']) await rooms.setReady(u, code, true);
  clock += 3000; await rooms.startMatch('A', code);
  const T0 = clock;
  const st = async () => store.run(async (tx) => { const m = await tx.get<{ state: CbState }>(`cbMatches/m1`); return m!.state; });
  let s = await st();
  const active = s.players[s.turn.seat].uid;
  const silent = silentFirstActive ? active : s.players.find((p) => p.uid !== active)!.uid;
  const others = ['A', 'B', 'C'].filter((u) => u !== silent);
  console.log(`\n=== ${title} ===\nT0=بدء المباراة؛ صاحب الدور=${active}؛ الصامت=${silent}${allSilent ? ' (والجميع يصمتون)' : ''}`);
  console.log(`مؤقت الدور 25000، سماح الانقطاع 10000، الصمت 12000 (>)، نبضة 6000`);
  const log = (t: number, m: string) => console.log(`T0+${String(t).padStart(6)} م.ث.  ${m}`);
  let prev = '';
  for (let t = 0; t <= 110_000; t += 500) {
    clock = T0 + t;
    if (t % 6000 === 0) {
      if (t <= lastBeatOfSilent) { await play.heartbeat(silent, code); if (t > 0) log(t, `نبضة من ${silent} (آخر ظهور له)`); }
      if (!allSilent) for (const u of others) await play.heartbeat(u, code).catch(() => {});
    }
    if (!allSilent) await play.tick(others[0], code).catch(() => {});
    else if (t % 500 === 0 && t === 80_000) await play.heartbeat(others[0], code);
    s = await st();
    const sp = s.players.find((p) => p.uid === silent)!;
    const key = `${sp.offlineSince}|${s.turn.seat}|${s.phase}|${s.players.map((p) => p.status).join()}|${s.allOfflineSince}|${s.phase}`;
    if (key !== prev) { log(t, `offlineSince(${silent})=${sp.offlineSince === null ? 'null' : 'T0+' + (sp.offlineSince - T0)}، دور=${s.players[s.turn.seat].uid}، مرحلة=${s.phase}، حالات=${s.players.map((p) => p.uid + ':' + p.status).join(' ')}${s.allOfflineSince !== null ? '، allOfflineSince=T0+' + (s.allOfflineSince - T0) : ''}`); prev = key; }
    if (s.phase === 'ended') { log(t, `انتهت: ${JSON.stringify(s.result?.status)} ${s.result?.voidReason ?? ''}`); break; }
    if (!allSilent && silentFirstActive && sp.status !== 'alive') break;
  }
}
await run('١) الصامت هو صاحب الدور، آخر نبضة له T0+3000', true, 3000);
await run('٢) الصامت ليس صاحب الدور (دوره يأتي بعد سحب المتصل)، آخر نبضة T0+3000', false, 3000);
await run('٣) الجميع صامتون من T0 (لا أحد يستدعي الخدمة حتى T0+80000)', true, 0, true);
