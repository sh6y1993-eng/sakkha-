-- قنبلة القط: سجل الخبرة (XP). ترحيل محلي، لم يُطبَّق على Supabase بعد.
-- جدول مستقل ببادئة cb_ بلا أي مفتاح أجنبي أو صلة بجداول صكّها: المستوى المشترك يُحسب عند القراءة
-- (خبرة صكّها كما هي + مجموع هذا السجل) دون أي كتابة في جدول أو كود تابع لصكّها.
-- السجل دائم: يبقى بعد حذف المباراة (الاحتفاظ 7 أيام)، لذا لا مفتاح أجنبي إلى cb_matches.

create table public.cb_xp_log (
  match_id text not null,
  user_id uuid not null,
  room_code text not null,
  match_no integer not null check (match_no > 0),
  xp integer not null check (xp >= 0),
  result text not null check (result in ('win', 'loss')),   -- المباراة الملغاة لا تُسجَّل
  withdrew boolean not null,
  created_at bigint not null check (created_at >= 0),
  -- صف واحد لكل لاعب في كل مباراة: تكرار نهاية المباراة لا يضاعف الخبرة
  primary key (match_id, user_id)
);
create index cb_xp_log_user_idx on public.cb_xp_log (user_id, created_at desc);

alter table public.cb_xp_log enable row level security;
revoke all on public.cb_xp_log from anon, authenticated;
grant select on public.cb_xp_log to authenticated;   -- الكتابة من دالة catbomb (دور الخدمة) فقط
create policy "cb own xp" on public.cb_xp_log for select to authenticated
  using (user_id = (select auth.uid()));

-- للرجوع (لا يُنفَّذ تلقائياً؛ الترحيلات للأمام فقط)
-- drop table public.cb_xp_log;
