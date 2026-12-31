/**
 * ربط الواجهة بالخادم: دخول، استعادة الغرفة، استطلاع عرض الغرفة، نبضة الحضور (6 ث)، حسم المهل (tick)،
 * وبدء المباراة بعد العدّ. كل القرارات من الخادم؛ هنا نقل وجدولة فقط.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { transport } from '@cbtransport';
import { HEARTBEAT_MS } from '../../../supabase/functions/_shared/catbomb/constants';
import type { RoomView } from '../../../supabase/functions/_shared/catbomb/rooms';
import { feedFrom, nextDue, skew } from './logic';
import type { ShopSlot, WalletView } from './shop';
import { soundFor } from './sounds';
import { play } from '../sound';
import { getSettings } from '../settings';
import type { PublicView } from '../../../supabase/functions/_shared/catbomb/view';

const POLL_MS = 1000;
const TICK_SAFETY_MS = 4000;
const BOT_TICK_MS = 1000; // ضد البوت: الخادم لا يلعب إلا حين يُستدعى، فنستدعيه كل ثانية
const TOUCH_MS = 120_000;
const KEY = 'catbomb.profile';

export interface Profile { name: string; avatar: number }
export function loadProfile(): Profile {
  try { const p = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (p && typeof p.name === 'string') return { name: p.name, avatar: Number(p.avatar) || 0 }; } catch { /* غير متاح */ }
  // لا ملف خاص بعد: نبدأ من اسم وصورة صكّها كي لا يكتبهما اللاعب مرتين
  const st = getSettings();
  return { name: st.name ?? '', avatar: (Number(st.avatar) || 0) % 10 };
}
export function saveProfile(p: Profile) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* غير متاح */ } }

export const messageOf = (e: unknown): string => {
  const m = (e as { message?: string }).message ?? '';
  // رسائل الخادم عربية جاهزة للعرض، وما عداها عطل اتصال
  return /[؀-ۿ]/.test(m) ? m : 'تعذّر الاتصال بالخادم. تأكد من الإنترنت وحاول مرة أخرى.';
};
const codeOf = (e: unknown) => (e as { code?: string }).code ?? '';

export interface CbApp {
  ready: boolean;
  uid: string | null;
  view: RoomView | null;
  code: string | null;
  /** فرق ساعة الخادم عن الجهاز (مللي ثانية). */
  offset: number;
  busy: boolean;
  error: string;
  /** انقطاع الاتصال بالخادم (فشل الاستطلاع المتكرر). */
  offline: boolean;
  feed: string[];
  xp: { cb: number; sakkha: number } | null;
  /** محفظة العملات والمتجر (من الخادم وحده). */
  wallet: WalletView | null;
  refreshWallet(): Promise<void>;
  claimDaily(): Promise<boolean>;
  buyItem(item: string): Promise<boolean>;
  equipItem(slot: ShopSlot, item: string | null): Promise<boolean>;
  create(name: string, avatar: number): Promise<void>;
  /** غرفة ضد البوت: صعوبته من خبرتك (يحددها الخادم). */
  createBot(name: string, avatar: number): Promise<void>;
  join(name: string, code: string, avatar: number): Promise<boolean>;
  ready_(ready: boolean): Promise<void>;
  leave(): Promise<void>;
  act(action: object): Promise<boolean>;
  rematch(want: boolean): Promise<void>;
  dismissError(): void;
  refresh(): Promise<void>;
}

export function useCatBomb(): CbApp {
  const t = transport;
  const [ready, setReady] = useState(false);
  const [uid, setUid] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [view, setView] = useState<RoomView | null>(null);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [feed, setFeed] = useState<string[]>([]);
  const [xp, setXp] = useState<{ cb: number; sakkha: number } | null>(null);
  const [wallet, setWallet] = useState<WalletView | null>(null);
  const codeRef = useRef<string | null>(null);
  const prevMatch = useRef<PublicView | null>(null);
  const viewRef = useRef<RoomView | null>(null);
  const offsetRef = useRef(0);
  const uidRef = useRef<string | null>(null);
  const fails = useRef(0);
  codeRef.current = code; viewRef.current = view; offsetRef.current = offset; uidRef.current = uid;

  const call = useCallback(async <T,>(name: string, data: object = {}): Promise<T> => t!.call<T>(name, data), [t]);
  const refreshXp = useCallback(() => { t?.xp?.().then(setXp, () => {}); }, [t]);

  // دخول + استعادة الغرفة الحالية بعد إعادة تحميل الصفحة
  useEffect(() => {
    if (!t) { setError('Supabase غير مهيأ'); setReady(true); return; }
    let live = true;
    (async () => {
      try {
        const id = await t.signIn();
        if (!live) return;
        setUid(id);
        const cur = await call<{ code: string | null }>('currentRoom');
        if (live && cur.code) setCode(cur.code);
        refreshXp();
        void call<WalletView>('wallet').then((w) => { if (live) setWallet(w); }, () => {});
      } catch (e) { if (live) setError(messageOf(e)); }
      finally { if (live) setReady(true); }
    })();
    return () => { live = false; };
  }, [t, call, refreshXp]);

  const clear = useCallback((msg = '') => {
    setCode(null); setView(null); prevMatch.current = null; setFeed([]);
    if (msg) setError(msg);
    history.replaceState(null, '', location.pathname);
  }, []);

  const names = useCallback((v: RoomView) => (u: string) => v.players.find((p) => p.uid === u)?.name ?? 'لاعب', []);

  const pull = useCallback(async () => {
    const c = codeRef.current;
    if (!c) return;
    const sent = Date.now();
    try {
      const v = await call<RoomView>('roomView', { code: c });
      if (codeRef.current !== c) return;
      fails.current = 0; setOffline(false);
      setOffset(skew(v.serverNow, Math.round((sent + Date.now()) / 2)));
      if (v.match) {
        const snd = uidRef.current ? soundFor(prevMatch.current, v.match, uidRef.current) : null;
        if (snd) play(snd);
        const lines = feedFrom(prevMatch.current, v.match, names(v));
        if (lines.length) setFeed((f) => [...f, ...lines].slice(-6));
        prevMatch.current = v.match;
      } else prevMatch.current = null;
      if (v.match?.phase === 'ended' && !viewRef.current?.match?.result) refreshXp();
      setView(v);
    } catch (e) {
      const k = codeOf(e);
      if (k === 'no-room' || k === 'not-member') clear('الغرفة أُغلقت أو انتهت.');
      else if (++fails.current >= 2) setOffline(true);
    }
  }, [call, clear, names, refreshXp]);

  // استطلاع منتظم
  useEffect(() => {
    if (!code) return;
    let live = true; let timer: ReturnType<typeof setTimeout>;
    const loop = async () => { await pull(); if (live) timer = setTimeout(loop, POLL_MS); };
    void loop();
    return () => { live = false; clearTimeout(timer); };
  }, [code, pull]);

  // نبضة الحضور كل 6 ث أثناء المباراة، ونبضة بقاء الغرفة أثناء الانتظار
  const status = view?.status;
  useEffect(() => {
    if (!code || !status) return;
    if (status === 'playing') {
      const beat = () => { void call('heartbeat', { code }).catch(() => {}); };
      beat();
      const id = setInterval(beat, HEARTBEAT_MS);
      const gone = () => { void call('disconnect', { code }).catch(() => {}); };
      addEventListener('pagehide', gone);
      return () => { clearInterval(id); removeEventListener('pagehide', gone); };
    }
    const id = setInterval(() => { void call('touch', { code }).catch(() => {}); }, TOUCH_MS);
    return () => clearInterval(id);
  }, [code, status, call]);

  // حسم المهل: عند الموعد، وكل 4 ث احتياطاً (الخادم لا يكتب شيئاً إن لم يستحق شيء)
  const due = view ? nextDue(view) : null;
  useEffect(() => {
    if (!code || status !== 'playing') return;
    const fire = () => { void call('tick', { code }).then(() => pull()).catch(() => {}); };
    const wait = due === null ? null : Math.max(0, due - (Date.now() + offsetRef.current)) + 150;
    const one = wait === null ? undefined : setTimeout(fire, wait);
    const safety = setInterval(fire, view?.solo ? BOT_TICK_MS : TICK_SAFETY_MS);
    return () => { clearTimeout(one); clearInterval(safety); };
  }, [code, status, due, call, pull, view?.solo]);

  // بدء المباراة بعد انتهاء العدّ (أي عضو يستدعيها والخادم يضمن مرة واحدة)
  const startAt = view?.status === 'waiting' ? view.startAt : null;
  useEffect(() => {
    if (!code || startAt === null) return;
    const wait = Math.max(0, startAt - (Date.now() + offsetRef.current)) + 100;
    const id = setTimeout(() => { void call('startMatch', { code }).then(() => pull()).catch(() => {}); }, wait);
    return () => clearTimeout(id);
  }, [code, startAt, call, pull]);

  useEffect(() => { if (!error) return; const id = setTimeout(() => setError(''), 5000); return () => clearTimeout(id); }, [error]);

  const guarded = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true); setError('');
    try { return await fn(); } catch (e) { setError(messageOf(e)); return null; } finally { setBusy(false); }
  }, []);

  const enter = useCallback((c: string) => {
    setCode(c); setView(null); prevMatch.current = null; setFeed([]);
    history.replaceState(null, '', `?cb=${c}`);
  }, []);

  return {
    ready, uid, view, code, offset, busy, error, offline, feed, xp, wallet,
    async refreshWallet() { await call<WalletView>('wallet').then(setWallet, () => {}); },
    async claimDaily() { const r = await guarded(() => call<WalletView>('claimDaily')); if (r) setWallet(r); return !!r; },
    async buyItem(item) { const r = await guarded(() => call<WalletView>('buyItem', { item })); if (r) setWallet(r); return !!r; },
    async equipItem(slot, item) { const r = await guarded(() => call<WalletView>('equipItem', { slot, item })); if (r) setWallet(r); return !!r; },
    async create(name, avatar) {
      const r = await guarded(() => call<{ code: string }>('createRoom', { name, avatar }));
      if (r) enter(r.code);
    },
    async createBot(name, avatar) {
      const r = await guarded(() => call<{ code: string }>('createBotRoom', { name, avatar }));
      if (r) enter(r.code);
    },
    async join(name, c, avatar) {
      try {
        setBusy(true); setError('');
        const r = await call<{ code: string }>('joinRoom', { name, code: c, avatar });
        enter(r.code);
        return true;
      } catch (e) {
        // اللاعب في غرفة أخرى: نعيده إليها بدل أن يعلق
        const other = (e as { data?: { code?: string } }).data?.code;
        if (codeOf(e) === 'in-other-room' && other) { enter(other); setError('كنت في غرفة أخرى، رجّعناك لها. غادرها أولاً إن أردت غيرها.'); }
        else setError(messageOf(e));
        return false;
      } finally { setBusy(false); }
    },
    async ready_(r) { if (code && (await guarded(() => call('setReady', { code, ready: r })))) await pull(); },
    async leave() {
      if (!code) return;
      if (await guarded(() => call('leaveRoom', { code }))) clear();
    },
    async act(action) {
      if (!code) return false;
      const r = await guarded(() => call('act', { code, action }));
      await pull();
      return r !== null;
    },
    async rematch(want) { if (code && (await guarded(() => call('requestRematch', { code, want })))) await pull(); },
    dismissError: () => setError(''),
    refresh: pull,
  };
}
