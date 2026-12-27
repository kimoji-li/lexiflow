begin;
create table if not exists public.lexiflow_ai_cache (
  word text not null,
  version text not null,
  content jsonb,
  claim uuid,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  primary key(word, version)
);
create table if not exists public.lexiflow_ai_usage (
  owner text not null,
  day date not null default current_date,
  requests integer not null default 0,
  primary key(owner, day)
);
alter table public.lexiflow_ai_cache enable row level security;
alter table public.lexiflow_ai_usage enable row level security;
revoke all on public.lexiflow_ai_cache, public.lexiflow_ai_usage from anon, authenticated;
grant all on public.lexiflow_ai_cache, public.lexiflow_ai_usage to service_role;

create or replace function public.lexiflow_ai_reserve(p_word text, p_version text, p_user text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cached public.lexiflow_ai_cache; ticket uuid := gen_random_uuid();
begin
  -- Serialize the shared quota and word reservation within this transaction.
  perform pg_advisory_xact_lock(748219);
  select * into cached from public.lexiflow_ai_cache where word=p_word and version=p_version;
  if cached.content is not null then return jsonb_build_object('status','cached','content',cached.content); end if;
  if cached.locked_until > now() then return jsonb_build_object('status','busy'); end if;
  if coalesce((select requests from public.lexiflow_ai_usage where owner=p_user and day=current_date),0) >= 30
    or coalesce((select requests from public.lexiflow_ai_usage where owner='global' and day=current_date),0) >= 300
  then return jsonb_build_object('status','limit'); end if;
  insert into public.lexiflow_ai_usage(owner,requests) values(p_user,1),('global',1)
    on conflict(owner,day) do update set requests=lexiflow_ai_usage.requests+1;
  insert into public.lexiflow_ai_cache(word,version,claim,locked_until) values(p_word,p_version,ticket,now()+interval '120 seconds')
    on conflict(word,version) do update set claim=ticket,locked_until=excluded.locked_until;
  return jsonb_build_object('status','generate','claim',ticket);
end $$;
revoke all on function public.lexiflow_ai_reserve(text,text,text) from public, anon, authenticated;
grant execute on function public.lexiflow_ai_reserve(text,text,text) to service_role;
commit;
