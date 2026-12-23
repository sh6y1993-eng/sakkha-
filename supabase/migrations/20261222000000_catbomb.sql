-- قنبلة القط: غرف، أعضاء، جاهزية، إعادة، ومباريات.
-- معزول تماماً عن صكّها: كل الكائنات بالبادئة cb_، ولا مفتاح أجنبي ولا سياسة ولا دالة تمس جداول صكّها.
-- العميل يقرأ فقط (RLS)؛ الكتابة كلها من دالة catbomb (دور الخدمة).
-- الأزمنة أعداد صحيحة بالميلي ثانية (bigint) كما تُمرَّر من الخدمة، لا timestamptz.
-- الاحتفاظ: الغرف المغلقة والمباريات المنتهية تُحذف بعد 7 أيام من إغلاقها/نهايتها الفعلية، تنظيفاً كسولاً
-- عبر cb_sweep (تستدعيها خدمة catbomb عند أول تواصل لاحق، بلا pg_cron). لا تُحذف أبداً مباراة غير منتهية (ended_at فارغ).

-- ───────────── المباريات ─────────────
-- سرّي: الحالة الكاملة وترتيب الرزمة. لا وصول للعميل إطلاقاً.
create table public.cb_matches (
  id text primary key,
  room_code text not null,            -- بلا مفتاح أجنبي عمداً: رمز الغرفة يُعاد استخدامه بعد إغلاقها
  state jsonb not null,
  created_at bigint not null check (created_at >= 0),
  -- وقت نهاية المباراة أو إلغائها بإغلاق غرفتها (null = جارية أو غير مؤكدة الانتهاء فلا تُحذف). يُكتب مرة واحدة وتُحسب منه مدة الاحتفاظ.
  ended_at bigint check (ended_at is null or ended_at >= 0)
);
create index cb_matches_room_idx on public.cb_matches (room_code, created_at desc);
create index cb_matches_ended_idx on public.cb_matches (ended_at) where ended_at is not null;
create index cb_matches_open_idx on public.cb_matches (created_at) where ended_at is null;

-- علني: ما يراه كل من في الغرفة (لاعبين ومتفرجين). لا يحوي رزمة ولا أيدي.
create table public.cb_match_views (
  match_id text primary key references public.cb_matches (id) on delete cascade deferrable initially deferred,
  room_code text not null,
  view jsonb not null
);

-- خاص: يد اللاعب ولمحته (peek) في صفه وحده.
create table public.cb_hands (
  match_id text not null references public.cb_matches (id) on delete cascade deferrable initially deferred,
  user_id uuid not null,
  data jsonb not null,
  primary key (match_id, user_id)
);

-- ───────────── الغرف ─────────────
create table public.cb_rooms (
  code text primary key check (code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][0-9]{4}$'),  -- حرف (بلا I وL وO) + 4 أرقام
  host_uid uuid not null,
  status text not null check (status in ('waiting', 'playing', 'finished', 'closed')),
  start_at bigint,                    -- موعد نهاية العدّ التنازلي أثناء الانتظار، وإلا null
  match_id text references public.cb_matches (id) on delete set null deferrable initially deferred,
  match_no integer not null default 0 check (match_no >= 0),
  match_players uuid[] not null default '{}',   -- من شاركوا في المباراة الحالية/الأخيرة
  created_at bigint not null check (created_at >= 0),
  updated_at bigint not null check (updated_at >= 0),
  closed_at bigint check (closed_at is null or closed_at >= 0),   -- وقت الإغلاق الفعلي؛ منه تبدأ مدة الاحتفاظ
  constraint cb_rooms_closed_at check ((status = 'closed') = (closed_at is not null)),
  constraint cb_rooms_countdown_only_waiting check (start_at is null or status = 'waiting'),
  constraint cb_rooms_match_link check (match_id is null or match_no > 0),   -- قد يصير match_id فارغاً بعد حذف مباراة قديمة لغرفة مغلقة
  constraint cb_rooms_active_has_match check (status not in ('playing', 'finished') or match_id is not null),
  constraint cb_rooms_match_players_max check (cardinality(match_players) <= 6)
);
create index cb_rooms_match_idx on public.cb_rooms (match_id) where match_id is not null;
create index cb_rooms_status_idx on public.cb_rooms (status, updated_at);   -- إغلاق المهجورة كسولاً
create index cb_rooms_closed_idx on public.cb_rooms (closed_at) where status = 'closed';   -- حذف المغلقة القديمة

-- الأعضاء + الجاهزية + طلب الإعادة. الحد الأقصى 6 يُفرض بالمفتاح: ord بين 0 و5 وفريد داخل الغرفة.
create table public.cb_room_members (
  room_code text not null references public.cb_rooms (code) on delete cascade,
  user_id uuid not null,
  ord smallint not null check (ord between 0 and 5),   -- ترتيب الانضمام (يحدد المضيف الجديد)
  name text not null check (char_length(name) between 1 and 20),
  avatar smallint not null default 0 check (avatar between 0 and 9),
  ready boolean not null default false,
  rematch boolean not null default false,
  primary key (room_code, user_id),
  constraint cb_room_members_ord_unique unique (room_code, ord) deferrable initially deferred
);
create index cb_room_members_user_idx on public.cb_room_members (user_id);

-- مؤشر «غرفتي»: صف واحد لكل لاعب (المفتاح الأساسي) ⇒ لاعب في غرفة واحدة، والتزامن يُحسم بالتسلسل.
create table public.cb_user_rooms (
  user_id uuid primary key,
  room_code text not null references public.cb_rooms (code) on delete cascade deferrable initially deferred
);
create index cb_user_rooms_room_idx on public.cb_user_rooms (room_code);

-- ───────────── ثوابت التكامل (تُفحص عند الإتمام) ─────────────
-- تُفحص عند COMMIT لأن الخدمة تكتب الغرفة وأعضاءها في معاملة واحدة وبترتيب غير ثابت.
create function public.cb_check_room(p_code text) returns void
language plpgsql set search_path = '' as $$
declare
  r public.cb_rooms%rowtype;
  n integer;
  top integer;
begin
  select * into r from public.cb_rooms where code = p_code;
  if not found then return; end if;
  select count(*), coalesce(max(ord), -1) into n, top from public.cb_room_members where room_code = p_code;
  if n > 0 and top <> n - 1 then
    raise exception 'cb: ترتيب أعضاء الغرفة % غير متصل', p_code using errcode = '23514';
  end if;
  if r.status <> 'closed' then
    if n < 1 then
      raise exception 'cb: الغرفة % المفتوحة بلا أعضاء', p_code using errcode = '23514';
    end if;
    if not exists (select 1 from public.cb_room_members where room_code = p_code and user_id = r.host_uid) then
      raise exception 'cb: مضيف الغرفة % ليس عضواً فيها', p_code using errcode = '23514';
    end if;
  end if;
  -- كل عضو في غرفة مفتوحة مؤشَّر إليها: لاعب واحد لا يملك إلا مؤشراً واحداً ⇒ عضوية فعلية في غرفة مفتوحة واحدة فقط
  if r.status <> 'closed' and exists (
    select 1 from public.cb_room_members m
    where m.room_code = p_code and not exists (select 1 from public.cb_user_rooms u where u.user_id = m.user_id and u.room_code = p_code)
  ) then
    raise exception 'cb: عضو في الغرفة المفتوحة % ليس مؤشَّراً إليها', p_code using errcode = '23514';
  end if;
  if r.start_at is not null and (n < 2 or exists (select 1 from public.cb_room_members where room_code = p_code and not ready)) then
    raise exception 'cb: عدّ تنازلي في الغرفة % ولاعبوها ليسوا جميعاً جاهزين', p_code using errcode = '23514';
  end if;
  if r.status <> 'waiting' and exists (select 1 from public.cb_room_members where room_code = p_code and ready) then
    raise exception 'cb: جاهزية خارج مرحلة الانتظار في الغرفة %', p_code using errcode = '23514';
  end if;
  if r.status <> 'finished' and exists (select 1 from public.cb_room_members where room_code = p_code and rematch) then
    raise exception 'cb: طلب إعادة خارج مرحلة النهاية في الغرفة %', p_code using errcode = '23514';
  end if;
end $$;

-- مؤشر لاعب إلى غرفة مفتوحة يتطلب أن يكون عضواً فيها.
create function public.cb_check_pointer(p_user uuid, p_code text) returns void
language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.cb_user_rooms u join public.cb_rooms r on r.code = u.room_code
    where u.user_id = p_user and u.room_code = p_code and r.status <> 'closed'
  ) and not exists (select 1 from public.cb_room_members where room_code = p_code and user_id = p_user) then
    raise exception 'cb: اللاعب % مؤشَّر إلى الغرفة % وليس عضواً فيها', p_user, p_code using errcode = '23514';
  end if;
end $$;

create function public.cb_validate() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'cb_rooms' then
    perform public.cb_check_room(new.code);
  elsif tg_table_name = 'cb_room_members' then
    if tg_op <> 'DELETE' then
      perform public.cb_check_room(new.room_code);
      perform public.cb_check_pointer(new.user_id, new.room_code);
    end if;
    if tg_op <> 'INSERT' then
      perform public.cb_check_room(old.room_code);
      perform public.cb_check_pointer(old.user_id, old.room_code);
    end if;
  else -- cb_user_rooms
    if tg_op <> 'DELETE' then
      perform public.cb_check_pointer(new.user_id, new.room_code);
      perform public.cb_check_room(new.room_code);
    end if;
    if tg_op <> 'INSERT' then perform public.cb_check_room(old.room_code); end if;   -- نقل/حذف المؤشر لا يترك عضواً بلا مؤشر
  end if;
  return null;
end $$;

create constraint trigger cb_rooms_valid after insert or update on public.cb_rooms
  deferrable initially deferred for each row execute function public.cb_validate();
create constraint trigger cb_members_valid after insert or update or delete on public.cb_room_members
  deferrable initially deferred for each row execute function public.cb_validate();
create constraint trigger cb_pointers_valid after insert or update or delete on public.cb_user_rooms
  deferrable initially deferred for each row execute function public.cb_validate();

-- ───────────── التنظيف الكسول والاحتفاظ ─────────────
-- تستدعيها خدمة catbomb فقط (دور الخدمة؛ لا تنفيذ للعميل). كل خطوة محدودة بـ p_limit صفاً.
create function public.cb_sweep(
  p_now bigint, p_retention bigint, p_idle_waiting bigint, p_idle_playing bigint, p_limit integer default 200
) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_cutoff bigint := p_now - p_retention;
  v_codes text[];
  v_closed integer;
  v_rooms integer;
  v_matches integer;
begin
  -- 1) غلق الغرف المهجورة (تُنهى مباراتها غير المنتهية بدل حذفها فوراً؛ يبدأ الاحتفاظ من الآن)
  select coalesce(array_agg(code), '{}') into v_codes from (
    select r.code from public.cb_rooms r
    where r.status <> 'closed'
      and r.updated_at < p_now - case when r.status = 'playing' then p_idle_playing else p_idle_waiting end
    order by r.updated_at limit p_limit for update skip locked
  ) c;
  update public.cb_matches set ended_at = p_now
    where ended_at is null and id in (select match_id from public.cb_rooms where code = any (v_codes) and match_id is not null);
  update public.cb_room_members set ready = false, rematch = false where room_code = any (v_codes);
  update public.cb_rooms set status = 'closed', start_at = null, closed_at = p_now where code = any (v_codes);
  get diagnostics v_closed = row_count;

  -- 2) حذف الغرف المغلقة منذ أكثر من مدة الاحتفاظ (الأعضاء والمؤشرات تُحذف معها)
  delete from public.cb_rooms where code in (
    select code from public.cb_rooms where status = 'closed' and closed_at < v_cutoff order by closed_at limit p_limit
  );
  get diagnostics v_rooms = row_count;

  -- 3) حذف المباريات التي ثبت انتهاؤها أو إلغاؤها (ended_at غير فارغ) منذ أكثر من مدة الاحتفاظ، ولا تشير إليها غرفة مفتوحة.
  --    المباراة غير المنتهية (ended_at فارغ) لا تُحذف أبداً، حتى لو لم توجد غرفة تشير إليها: تُترك احتياطياً.
  --    الغرف المغلقة التي كانت تشير إلى مباراة محذوفة يصير match_id فيها null تلقائياً (on delete set null).
  delete from public.cb_matches where id in (
    select x.id from public.cb_matches x
    where x.ended_at is not null and x.ended_at < v_cutoff
      and not exists (select 1 from public.cb_rooms r where r.match_id = x.id and r.status <> 'closed')
    order by x.ended_at limit p_limit
  );
  get diagnostics v_matches = row_count;
  return jsonb_build_object('closed', v_closed, 'rooms', v_rooms, 'matches', v_matches);
end $$;

-- ───────────── الصلاحيات و RLS ─────────────
alter table public.cb_matches enable row level security;
alter table public.cb_match_views enable row level security;
alter table public.cb_hands enable row level security;
alter table public.cb_rooms enable row level security;
alter table public.cb_room_members enable row level security;
alter table public.cb_user_rooms enable row level security;

-- نسحب أي منح تلقائي ثم نمنح القراءة فقط على ما يحق للعميل رؤيته.
-- cb_matches (سرّي) و cb_user_rooms: لا وصول للعميل.
revoke all on public.cb_matches, public.cb_match_views, public.cb_hands, public.cb_rooms,
  public.cb_room_members, public.cb_user_rooms from anon, authenticated;
grant select on public.cb_match_views, public.cb_hands, public.cb_rooms, public.cb_room_members to authenticated;

-- دوال مساعدة للسياسات (security definer لتفادي الاستدعاء الذاتي لـ RLS)
create function public.cb_is_member(p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cb_room_members m where m.room_code = p_code and m.user_id = (select auth.uid()))
$$;

-- المباراة الحالية لغرفة أنا عضو فيها. only_playing: لا نكشف الأيدي بعد انتهاء المباراة.
create function public.cb_can_see_match(p_match text, p_only_playing boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cb_rooms r join public.cb_room_members m on m.room_code = r.code
    where r.match_id = p_match and m.user_id = (select auth.uid())
      and (r.status = 'playing' or (not p_only_playing and r.status = 'finished'))
  )
$$;

revoke all on function public.cb_is_member(text), public.cb_can_see_match(text, boolean),
  public.cb_check_room(text), public.cb_check_pointer(uuid, text),
  public.cb_sweep(bigint, bigint, bigint, bigint, integer) from public, anon, authenticated;
grant execute on function public.cb_is_member(text), public.cb_can_see_match(text, boolean) to authenticated;

create policy "cb room members" on public.cb_rooms for select to authenticated
  using (public.cb_is_member(code));
create policy "cb co-members" on public.cb_room_members for select to authenticated
  using (public.cb_is_member(room_code));
create policy "cb public view" on public.cb_match_views for select to authenticated
  using (public.cb_can_see_match(match_id, false));
create policy "cb own hand" on public.cb_hands for select to authenticated
  using (user_id = (select auth.uid()) and public.cb_can_see_match(match_id, true));

-- المزامنة اللحظية (تحترم RLS)
alter publication supabase_realtime add table
  public.cb_rooms, public.cb_room_members, public.cb_match_views, public.cb_hands;

-- ───────────── للرجوع (لا يُنفَّذ تلقائياً؛ الترحيلات للأمام فقط) ─────────────
-- drop table public.cb_user_rooms, public.cb_room_members, public.cb_hands, public.cb_match_views,
--   public.cb_rooms, public.cb_matches cascade;
-- drop function public.cb_validate(), public.cb_check_pointer(uuid, text), public.cb_check_room(text),
--   public.cb_is_member(text), public.cb_can_see_match(text, boolean), public.cb_sweep(bigint, bigint, bigint, bigint, integer);
