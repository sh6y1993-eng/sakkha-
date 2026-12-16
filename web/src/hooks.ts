import { useEffect, useState } from 'react';
import { backend } from '@backend';

export function useDoc<T>(path: string | null) {
  const [snap, setSnap] = useState<{ path: string | null; data?: T; loaded: boolean; fromCache: boolean; error?: Error }>(
    { path: null, loaded: false, fromCache: false },
  );
  useEffect(() => {
    if (!path || !backend) return;
    return backend.watchDoc<T>(
      path,
      (data, fromCache) => setSnap({ path, data, loaded: true, fromCache }),
      (error) => setSnap({ path, loaded: true, fromCache: false, error }),
    );
  }, [path]);
  return snap.path === path ? snap : { path, loaded: false, fromCache: false, data: undefined, error: undefined };
}

export function useList<T>(path: string | null) {
  const [snap, setSnap] = useState<{ path: string | null; rows: T[] }>({ path: null, rows: [] });
  useEffect(() => {
    if (!path || !backend) return;
    return backend.watchList<T>(path, (rows) => setSnap({ path, rows }), () => setSnap({ path, rows: [] }));
  }, [path]);
  return snap.path === path ? snap.rows : null;
}

const BEAT_MS = 12_000;
const STALE_MS = 35_000;

/** يرسل نبضتي ويستنتج اتصال الخصم من تغيّر نبضته (لا يعتمد على ساعة الجهاز). */
export function usePresence(code: string | null, me: string, other: string | null) {
  useEffect(() => {
    if (!code || !backend) return;
    const beat = () => void backend!.beat(`rooms/${code}/presence/${me}`).catch(() => {});
    beat();
    const timer = setInterval(beat, BEAT_MS);
    const wake = () => document.visibilityState === 'visible' && beat();
    addEventListener('online', beat);
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearInterval(timer);
      removeEventListener('online', beat);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [code, me]);

  const [connected, setConnected] = useState(true);
  useEffect(() => {
    setConnected(true);
    if (!code || !other || !backend) return;
    let lastSeen = Date.now();
    let previous: number | null = null;
    const stop = backend.watchDoc<{ at: number | { toMillis(): number } }>(`rooms/${code}/presence/${other}`, (d) => {
      if (!d?.at) return;
      const at = typeof d.at === 'number' ? d.at : d.at.toMillis();
      if (previous === null) {
        if (Math.abs(Date.now() - at) > 120_000) lastSeen = 0;
      } else if (at !== previous) lastSeen = Date.now();
      previous = at;
      setConnected(Date.now() - lastSeen < STALE_MS);
    });
    const timer = setInterval(() => setConnected(Date.now() - lastSeen < STALE_MS), 3000);
    return () => { stop(); clearInterval(timer); };
  }, [code, other]);
  return connected;
}

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    addEventListener('online', update);
    addEventListener('offline', update);
    return () => { removeEventListener('online', update); removeEventListener('offline', update); };
  }, []);
  return online;
}
