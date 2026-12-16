-- صَكّها: الجداول والصلاحيات. العميل يقرأ فقط (عدا نبضة الاتصال)، والكتابة من دالة game.

create table public.users (id uuid primary key, data jsonb not null);
create table public.rooms (code text primary key, player_uids uuid[] not null, data jsonb not null);
create table public.presence (
  room_code text not null, user_id uuid not null, at timestamptz not null default now(),
  primary key (room_code, user_id)
);
create table public.matches (id text primary key, player_uids uuid[] not null, data jsonb not null);
create table public.hands (match_id text not null, user_id uuid not null, data jsonb not null, primary key (match_id, user_id));
create table public.match_events (match_id text not null, n int not null, data jsonb not null, primary key (match_id, n));
create table public.player_stats (user_id uuid primary key, data jsonb not null);
-- سرّي: ترتيب الرزمة والحالة الكاملة
create table public.match_secrets (match_id text primary key, data jsonb not null);
create table public.matchmaking (id text primary key, data jsonb not null);

alter table public.users enable row level security;
alter table public.rooms enable row level security;
alter table public.presence enable row level security;
alter table public.matches enable row level security;
alter table public.hands enable row level security;
alter table public.match_events enable row level security;
alter table public.player_stats enable row level security;
alter table public.match_secrets enable row level security;
alter table public.matchmaking enable row level security;

-- صلاحيات صريحة: نسحب أي منح تلقائي ثم نمنح الحد الأدنى
revoke all on public.users, public.rooms, public.presence, public.matches, public.hands,
  public.match_events, public.player_stats, public.match_secrets, public.matchmaking
  from anon, authenticated;
grant select on public.users, public.rooms, public.presence, public.matches, public.hands,
  public.match_events, public.player_stats to authenticated;
grant insert, update on public.presence to authenticated;

create policy "own profile" on public.users for select to authenticated
  using (id = (select auth.uid()));
create policy "own stats" on public.player_stats for select to authenticated
  using (user_id = (select auth.uid()));
create policy "room members" on public.rooms for select to authenticated
  using ((select auth.uid()) = any (player_uids));
create policy "match players" on public.matches for select to authenticated
  using ((select auth.uid()) = any (player_uids));
create policy "own hand" on public.hands for select to authenticated
  using (user_id = (select auth.uid()));
create policy "match events" on public.match_events for select to authenticated
  using (exists (select 1 from public.matches m
                 where m.id = match_id and (select auth.uid()) = any (m.player_uids)));

create policy "see presence" on public.presence for select to authenticated
  using (exists (select 1 from public.rooms r
                 where r.code = room_code and (select auth.uid()) = any (r.player_uids)));
create policy "add own presence" on public.presence for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.rooms r where r.code = room_code and (select auth.uid()) = any (r.player_uids)));
create policy "update own presence" on public.presence for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.rooms r where r.code = room_code and (select auth.uid()) = any (r.player_uids)));

-- وقت النبضة من الخادم دائماً
create function public.presence_stamp() returns trigger language plpgsql set search_path = '' as $$
begin
  new.at := now();
  return new;
end $$;
create trigger presence_stamp before insert or update on public.presence
  for each row execute function public.presence_stamp();

-- المزامنة اللحظية (تحترم RLS)
alter publication supabase_realtime add table
  public.rooms, public.presence, public.matches, public.hands, public.match_events;
