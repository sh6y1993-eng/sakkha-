import { useSyncExternalStore } from 'react';

export interface Settings { name: string; avatar: number; title: number; sound: boolean; volume: number; calm: boolean }

const KEY = 'sakkha.settings';
const defaults: Settings = { name: '', avatar: 0, title: 0, sound: true, volume: 0.6, calm: false };

function load(): Settings {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return defaults; }
}

let current = load();
const listeners = new Set<() => void>();

export const getSettings = () => current;
export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* تخزين غير متاح */ }
  listeners.forEach((l) => l());
}
export const useSettings = () =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getSettings);
