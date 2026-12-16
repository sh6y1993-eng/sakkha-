-- ملف اللاعب العلني، الأصدقاء، ودعوات الغرف
create table public.profiles (
  user_id uuid primary key,
  code text not null unique,
  data jsonb not null
);
create table public.friendships (
  user_id uuid not null,
  friend_id uuid not null,
  at timestamptz not null default now(),
  data jsonb not null,
  primary key (user_id, friend_id)
);
create table public.invites (
  user_id uuid primary key,
  data jsonb not null
);

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.invites enable row level security;

revoke all on public.profiles, public.friendships, public.invites from anon, authenticated;
grant select on public.profiles, public.friendships, public.invites to authenticated;

create policy "own profile row" on public.profiles for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own friends" on public.friendships for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own invite" on public.invites for select to authenticated
  using (user_id = (select auth.uid()));

alter publication supabase_realtime add table public.friendships, public.invites;
