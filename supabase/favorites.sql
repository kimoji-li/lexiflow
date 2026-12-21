-- Run once in this project's Supabase SQL Editor.
begin;
create table if not exists public.lexiflow_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  word text not null check (length(word) between 1 and 100),
  saved boolean not null default true,
  primary key (user_id, word)
);
alter table public.lexiflow_favorites enable row level security;
revoke all on public.lexiflow_favorites from anon, authenticated;
grant select, insert, update on public.lexiflow_favorites to authenticated;
create policy "lexiflow_read_own" on public.lexiflow_favorites
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "lexiflow_insert_own" on public.lexiflow_favorites
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "lexiflow_update_own" on public.lexiflow_favorites
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
commit;
