-- yui貓 Discord bot × Pawprint 自助小組：小組裡發生的事（有人加入、離開），
-- 讓 bot 送到小組綁定的 Discord 頻道。
--
-- 事件由 trigger 寫入，Web App 的程式不用改；bot 每輪讀還沒送的事件，送完在 team_event_deliveries 記一筆。
-- 只送「頻道綁定之後」發生、且一天內的事件，綁定前的舊事不會一次湧進頻道。

create table public.team_events (
  id         bigint generated always as identity primary key,
  team_id    uuid not null references pawprint_team.teams (id) on delete cascade,
  kind       text not null check (kind in ('member_joined', 'member_left')),
  account_id uuid references pawprint_team.accounts (id) on delete set null, -- 事件的主角
  created_at timestamptz not null default clock_timestamp()
);
create index team_events_team_created_idx on public.team_events (team_id, created_at);
comment on table public.team_events is 'Pawprint 小組事件（trigger 寫入），yui貓 bot 送到綁定的 Discord 頻道。';

create table public.team_event_deliveries (
  event_id           bigint not null references public.team_events (id) on delete cascade,
  link_id            uuid not null references public.team_discord_links (id) on delete cascade,
  state              text not null check (state in ('sent', 'failed', 'unknown')),
  attempts           integer not null default 1 check (attempts >= 1),
  discord_message_id text,
  last_error         text,
  updated_at         timestamptz not null default now(),
  primary key (event_id, link_id)
);
comment on table public.team_event_deliveries is '每個事件送到每個綁定頻道的結果。sent／unknown 不重送；failed 最多試 3 次。';

create function public.pawprint_members_event() returns trigger
  language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_op = 'INSERT' then
    -- 建立小組時的 owner 不算「加入」。
    if new.role = 'member' then
      insert into public.team_events (team_id, kind, account_id) values (new.team_id, 'member_joined', new.account_id);
    end if;
    return new;
  end if;
  -- 小組整個刪掉時（cascade）不必通知；只有小組還在時才記「離開」。
  if exists (select 1 from pawprint_team.teams where id = old.team_id) then
    insert into public.team_events (team_id, kind, account_id) values (old.team_id, 'member_left', old.account_id);
  end if;
  return old;
end $$;

create trigger pawprint_members_event after insert or delete on pawprint_team.members
  for each row execute function public.pawprint_members_event();

alter table public.team_events enable row level security;
alter table public.team_event_deliveries enable row level security;
revoke all on table public.team_events, public.team_event_deliveries from anon, authenticated;
grant select, insert, update, delete on table public.team_events, public.team_event_deliveries to service_role;
create policy team_events_service_role on public.team_events for all to service_role using (true) with check (true);
create policy team_event_deliveries_service_role on public.team_event_deliveries for all to service_role using (true) with check (true);
revoke execute on function public.pawprint_members_event() from public, anon, authenticated;
