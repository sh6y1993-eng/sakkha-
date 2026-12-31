-- فجّرها: العملات والمتجر. ترحيل محلي، لم يُطبَّق على Supabase بعد.
-- جدولان مستقلان ببادئة cb_ بلا أي صلة بجداول صكّها.
--  cb_coin_log : سجل العملات دائم ولا يُعدَّل. الرصيد = مجموع المبالغ (الإنفاق سالب).
--                المفتاح (user_id, ref) يمنع التكرار: 'start' مرة، 'match:<id>' مرة لكل مباراة،
--                'daily:<yyyy-mm-dd>' مرة في اليوم، 'buy:<item>' مرة لكل عنصر.
--  cb_equipped : المظاهر المجهّزة حالياً (شكلية فقط).
-- الكتابة والقراءة من دالة catbomb (اتصال قاعدة البيانات المباشر) فقط: لا صلاحية لأي دور تطبيقي.

create table public.cb_coin_log (
  user_id uuid not null,
  ref text not null check (length(ref) between 1 and 80),
  amount integer not null check (amount <> 0),
  created_at bigint not null check (created_at >= 0),
  primary key (user_id, ref)
);

create table public.cb_equipped (
  user_id uuid primary key,
  back text,
  pic text,
  frame text,
  title text
);

alter table public.cb_coin_log enable row level security;
alter table public.cb_equipped enable row level security;
revoke all on public.cb_coin_log from anon, authenticated;
revoke all on public.cb_equipped from anon, authenticated;

-- للرجوع (لا يُنفَّذ تلقائياً؛ الترحيلات للأمام فقط)
-- drop table public.cb_equipped; drop table public.cb_coin_log;
