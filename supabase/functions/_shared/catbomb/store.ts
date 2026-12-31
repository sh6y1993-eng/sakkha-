/**
 * واجهة التخزين لخدمة «قنبلة القط» + مخزن داخل الذاكرة (P2-أ).
 * الواجهة مطابقة بنيوياً لـ Store في صكّها (معاملة ذرّية، القراءات قبل الكتابات)، فيمكن لاحقاً
 * تنفيذها فوق Postgres (P2-ب) دون تغيير الخدمة. لا اعتماد على أي ملف من صكّها.
 */
export interface CbTx {
  get<T>(path: string): Promise<T | undefined>;
  set(path: string, data: object): void;
  delete(path: string): void;
}

export interface SweepParams {
  now: number;
  /** مدة الاحتفاظ بعد نهاية المباراة أو إغلاق الغرفة الفعلي. */
  retentionMs: number;
  idleWaitingMs: number;
  idlePlayingMs: number;
  /** أقصى عدد صفوف لكل خطوة (يحدّ كلفة التنظيف الواحد). */
  limit: number;
}
export interface SweepResult { closed: number; rooms: number; matches: number }

export interface CbStore {
  /** معاملة ذرّية. كل القراءات يجب أن تسبق أي كتابة. الاستثناء يلغي كل كتابات المعاملة. */
  run<T>(fn: (tx: CbTx) => Promise<T>): Promise<T>;
  /**
   * تنظيف كسول (بلا pg_cron): (1) يغلق الغرف المهجورة ويُنهي مباراتها غير المنتهية،
   * (2) يحذف الغرف المغلقة منذ أكثر من مدة الاحتفاظ مع أعضائها ومؤشراتها،
   * (3) يحذف المباريات المنتهية فعلاً (لها وقت نهاية) منذ أكثر من مدة الاحتفاظ إن لم تستخدمها غرفة مفتوحة.
   * لا يحذف أبداً مباراة غير منتهية، حتى لو لم تشر إليها غرفة.
   */
  sweep(p: SweepParams): Promise<SweepResult>;
}

/**
 * مخزن الذاكرة: معاملات متسلسلة، الكتابات تُطبَّق عند النجاح فقط، ويفرض نفس قيود Postgres/JSON:
 * لا قراءة بعد كتابة، لا undefined، لا مصفوفات متداخلة. للاختبار والتطوير المحلي فقط.
 */
export class MemoryCbStore implements CbStore {
  docs = new Map<string, unknown>();
  private queue: Promise<unknown> = Promise.resolve();

  run<T>(fn: (tx: CbTx) => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      const writes: [string, unknown][] = [];
      const value = await fn({
        get: async <D>(path: string) => {
          if (writes.length) throw new Error(`قراءة بعد كتابة: ${path}`);
          if (path.startsWith('cbXpTotal/')) return this.xpTotals(path) as D; // مسار افتراضي: مجموع خبرة لاعب
          if (path.startsWith('cbWallet/')) return this.wallet(path.split('/')[1]) as D; // مسار افتراضي: محفظة لاعب
          if (path.startsWith('cbCos/')) {
            const e = this.docs.get(`cbEquip/${path.split('/')[1]}`) as { pic?: string | null; frame?: string | null; title?: string | null } | undefined;
            return (e ? { pic: e.pic ?? null, frame: e.frame ?? null, title: e.title ?? null } : undefined) as D | undefined;
          }
          return structuredClone(this.docs.get(path)) as D | undefined;
        },
        set: (path, data) => {
          checkJson(data, path);
          // سجل العملات: مرة لكل مرجع (يطابق on conflict do nothing في Postgres)
          if (path.startsWith('cbCoin/') && (this.docs.has(path) || writes.some(([k]) => k === path))) return;
          writes.push([path, structuredClone(data)]);
        },
        delete: (path) => { writes.push([path, undefined]); },
      });
      for (const [path, data] of writes) {
        if (data === undefined) this.docs.delete(path);
        else this.docs.set(path, data);
      }
      return value;
    });
    this.queue = result.catch(() => {});
    return result;
  }

  /** نفس دلالات التنظيف في Postgres (cb_sweep). */
  sweep(p: SweepParams): Promise<SweepResult> {
    return this.run(async () => {
      type R = { code: string; status: string; matchId: string | null; updatedAt: number; closedAt?: number | null };
      const cutoff = p.now - p.retentionMs;
      const rooms = (): [string, R][] => [...this.docs].filter(([k]) => k.startsWith('cbRooms/')).map(([k, v]) => [k, v as R]);
      const matchDocs = (): [string, { createdAt: number }][] => [...this.docs].filter(([k]) => k.startsWith('cbMatches/')) as [string, { createdAt: number }][];
      const endOf = (id: string) => (this.docs.get(`cbMatchEnds/${id}`) as { endedAt: number } | undefined)?.endedAt;
      const out: SweepResult = { closed: 0, rooms: 0, matches: 0 };
      // 1) غلق المهجورة
      const expired = rooms().filter(([, r]) => r.status !== 'closed' && r.updatedAt < p.now - (r.status === 'playing' ? p.idlePlayingMs : p.idleWaitingMs))
        .sort((a, b) => a[1].updatedAt - b[1].updatedAt).slice(0, p.limit);
      for (const [k, r] of expired) {
        this.docs.set(k, { ...r, status: 'closed', closedAt: p.now, startAt: null, ready: [], rematch: [] } satisfies Record<string, unknown>);
        if (r.matchId && endOf(r.matchId) === undefined) this.docs.set(`cbMatchEnds/${r.matchId}`, { endedAt: p.now });
        out.closed++;
      }
      // 2) حذف الغرف المغلقة القديمة (مع مؤشراتها)
      const old = rooms().filter(([, r]) => r.status === 'closed' && (r.closedAt ?? Infinity) < cutoff)
        .sort((a, b) => (a[1].closedAt as number) - (b[1].closedAt as number)).slice(0, p.limit);
      for (const [k, r] of old) {
        this.docs.delete(k);
        for (const [pk, ptr] of [...this.docs]) if (pk.startsWith('cbUser/') && (ptr as { code: string }).code === r.code) this.docs.delete(pk);
        out.rooms++;
      }
      // 3) حذف المباريات
      const open = new Set(rooms().filter(([, r]) => r.status !== 'closed').map(([, r]) => r.matchId));
      // مباراة غير منتهية (بلا وقت نهاية) لا تُحذف أبداً؛ ولا مباراة تستخدمها غرفة مفتوحة
      const victims = matchDocs().filter(([k]) => {
        const id = k.slice('cbMatches/'.length);
        const e = endOf(id);
        return e !== undefined && e < cutoff && !open.has(id);
      }).sort((x, y) => (endOf(x[0].slice(10)) as number) - (endOf(y[0].slice(10)) as number)).slice(0, p.limit);
      for (const [k] of victims) {
        const id = k.slice('cbMatches/'.length);
        for (const dk of [k, `cbViews/${id}`, `cbMatchEnds/${id}`]) this.docs.delete(dk);
        for (const pk of [...this.docs.keys()]) if (pk.startsWith(`cbPrivate/${id}/`)) this.docs.delete(pk);
        for (const [rk, r] of rooms()) if (r.matchId === id) this.docs.set(rk, { ...r, matchId: null });
        out.matches++;
      }
      return out;
    });
  }

  /** cbWallet/{uid}: نفس شكل الاستعلام في Postgres. */
  private wallet(uid: string) {
    const rows = [...this.docs].filter(([k]) => k.startsWith(`cbCoin/${uid}/`)).map(([k, v]) => ({ ref: k.split('/').slice(2).join('/'), ...(v as { amount: number; at: number }) }));
    const e = this.docs.get(`cbEquip/${uid}`) as Record<string, string | null> | undefined;
    const dailies = rows.filter((r) => r.ref.startsWith('daily:')).map((r) => r.ref.slice(6)).sort();
    return {
      coins: rows.reduce((n, r) => n + r.amount, 0),
      started: rows.some((r) => r.ref === 'start'),
      daily: dailies.length ? dailies[dailies.length - 1] : null,
      items: rows.filter((r) => r.ref.startsWith('buy:')).sort((a, b) => a.at - b.at).map((r) => r.ref.slice(4)),
      equipped: e ? { back: e.back ?? null, pic: e.pic ?? null, frame: e.frame ?? null, title: e.title ?? null } : {},
    };
  }

  /** cbXpTotal/{uid}/{since}: مجموع خبرة اللاعب كلها، ومجموع خبرة مباريات البوت (معرّفها يبدأ بـ bot-) منذ since. */
  private xpTotals(path: string): { total: number; bot: number } {
    const [, uid, since] = path.split('/');
    let total = 0; let bot = 0;
    for (const [k, v] of this.docs) {
      const [root, matchId, u] = k.split('/');
      if (root !== 'cbXp' || u !== uid) continue;
      const row = v as { xp: number; at: number };
      total += row.xp;
      if (matchId.startsWith('bot-') && row.at >= Number(since)) bot += row.xp;
    }
    return { total, bot };
  }

  /** قراءة مباشرة لأغراض الاختبار والتشخيص. */
  read<T>(path: string): T | undefined { return this.docs.get(path) as T | undefined; }
}

function checkJson(v: unknown, path: string, inArray = false): void {
  if (v === undefined) throw new Error(`undefined في ${path}`);
  if (Array.isArray(v)) {
    if (inArray) throw new Error(`مصفوفة متداخلة في ${path}`);
    v.forEach((x) => checkJson(x, path, true));
  } else if (v && typeof v === 'object') {
    Object.values(v).forEach((x) => checkJson(x, path));
  }
}
