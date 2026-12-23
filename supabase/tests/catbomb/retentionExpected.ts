/** الملاحظات المتوقعة لسيناريو الاحتفاظ (مشتركة بين مخزن الذاكرة وPostgres). t0 = بداية السيناريو. */
const base = () => ({
  rooms: { R1: 'playing', R2: 'closed', R3: 'playing' },
  matches: { M1: 'live', M2: 'live', M3: 'live' },
  ended: { M1: null, M2: 'tE2', M3: null },
  closedAt: { R1: null, R2: 'tC2', R3: null },
  hands: { M1x: 'yes', M3x: 'yes', ptrX2: 'no' },
});
const step = (sweep: unknown, patch: Record<string, Record<string, unknown>>) => {
  const o = base() as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) o[k] = { ...(o[k] as object), ...v };
  return { sweep, ...o };
};
// بعد sweep1: R3 أُغلقت (مهجورة) ومباراتها أُنهيت الآن
const afterAbandon = { rooms: { R3: 'closed' }, closedAt: { R3: 'sweep1' }, ended: { M3: 'sweep1' } };
// بعد حذف مباراة R2 (انتهت قبل إغلاق الغرفة): تبقى الغرفة المغلقة بلا مباراة
const afterM2 = { ...afterAbandon, rooms: { ...afterAbandon.rooms, R2: 'closed/no-match' }, matches: { M2: 'gone' }, ended: { ...afterAbandon.ended, M2: null } };
const afterR2 = { ...afterM2, rooms: { ...afterM2.rooms, R2: 'gone' }, closedAt: { ...afterAbandon.closedAt, R2: null } };
const afterR3 = {
  rooms: { ...afterR2.rooms, R3: 'gone' }, matches: { M2: 'gone', M3: 'gone' }, ended: { M2: null, M3: null },
  closedAt: { R2: null, R3: null }, hands: { M3x: 'no' },
};

export const EXPECTED_RETENTION = [
  step('start', {}),
  step({ closed: 1, rooms: 0, matches: 0 }, afterAbandon),
  step({ closed: 0, rooms: 0, matches: 1 }, afterM2),
  step({ closed: 0, rooms: 0, matches: 0 }, afterM2),
  step({ closed: 0, rooms: 1, matches: 0 }, afterR2),
  step({ closed: 0, rooms: 0, matches: 0 }, afterR2),
  step({ closed: 0, rooms: 1, matches: 1 }, afterR3),
];
