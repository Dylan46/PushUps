-- 100K Club database. Paste this whole file into Supabase → SQL Editor → Run.
-- Safe to re-run.

create table if not exists public.players (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 24),
  avatar      text not null default '💪' check (char_length(avatar) <= 16),
  color       text not null default '#FF5A36' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at  timestamptz not null default now()
);

create table if not exists public.entries (
  id          uuid primary key default gen_random_uuid(),
  player_id   uuid not null references public.players(id) on delete cascade,
  day         date not null check (day between '2026-01-01' and '2028-12-31'),
  reps        integer not null check (reps between 1 and 2000),
  created_at  timestamptz not null default now()
);

create index if not exists entries_player_day_idx on public.entries (player_id, day);

-- Row-level security: anyone with the app link can read and log.
-- (There is no login; this is a trust-your-mates app. Players can't be deleted from the app.)
alter table public.players enable row level security;
alter table public.entries enable row level security;

drop policy if exists "crew can read players"   on public.players;
drop policy if exists "crew can add players"    on public.players;
drop policy if exists "crew can edit players"   on public.players;
drop policy if exists "crew can read entries"   on public.entries;
drop policy if exists "crew can add entries"    on public.entries;
drop policy if exists "crew can edit entries"   on public.entries;
drop policy if exists "crew can delete entries" on public.entries;

create policy "crew can read players"   on public.players for select to anon, authenticated using (true);
create policy "crew can add players"    on public.players for insert to anon, authenticated with check (true);
create policy "crew can edit players"   on public.players for update to anon, authenticated using (true) with check (true);
create policy "crew can read entries"   on public.entries for select to anon, authenticated using (true);
create policy "crew can add entries"    on public.entries for insert to anon, authenticated with check (true);
create policy "crew can edit entries"   on public.entries for update to anon, authenticated using (true) with check (true);
create policy "crew can delete entries" on public.entries for delete to anon, authenticated using (true);

grant select, insert, update         on public.players to anon, authenticated;
grant select, insert, update, delete on public.entries to anon, authenticated;

-- Live updates: the leaderboard refreshes the moment a mate logs a set.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'players') then
    alter publication supabase_realtime add table public.players;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'entries') then
    alter publication supabase_realtime add table public.entries;
  end if;
end $$;
