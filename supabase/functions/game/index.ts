// Edge Function (Deno): المصدر الوحيد لتغيير حالة اللعبة.
import { randomBytes, randomInt } from 'node:crypto';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders as cors } from 'npm:@supabase/supabase-js@2/cors';
import postgres from 'npm:postgres@3';
import { dispatch } from '../_shared/api.ts';
import { pgStore, type Db, type Query } from '../_shared/pgStore.ts';
import { GameService } from '../_shared/service.ts';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });

const db: Db = {
  transaction: <T>(fn: (query: Query) => Promise<T>) =>
    sql.begin('isolation level serializable', (t) =>
      fn((text, params = []) => t.unsafe(text, params as never[]))) as Promise<T>,
};

const service = new GameService({
  store: pgStore(db),
  randomInt: (n) => randomInt(n),
  newId: () => randomBytes(15).toString('base64url'),
  now: () => Date.now(),
});

const publishable = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}').default
  ?? Deno.env.get('SUPABASE_ANON_KEY')!;
const auth = createClient(Deno.env.get('SUPABASE_URL')!, publishable, { auth: { persistSession: false } }).auth;

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { message: 'طريقة غير مسموحة' });

  // الهوية من رمز الدخول الموثّق فقط، لا من جسم الطلب
  const token = req.headers.get('Authorization')?.replace(/^Bearer /i, '') ?? '';
  const { data } = await auth.getUser(token);
  if (!data.user) return reply(401, { message: 'سجّل الدخول أولاً' });

  const result = await dispatch(service, data.user.id, await req.json().catch(() => null));
  return reply(result.status, result.body);
});
