-- yui貓 Discord bot × self-serve teams：哪個 Discord 頻道屬於哪個小組。
--
-- 一個頻道只屬於一個小組；一個小組可以接多個頻道（例如 #general 和 #進度）。
-- 只有該組的 owner（或 Web App 管理員）能在 Discord 用 /link-team 綁定或解除。
-- bot 用它決定 /board 要開哪個小組的白板，之後也用來決定小組通知要送到哪個頻道。

create table public.team_discord_links (
  id         uuid primary key default gen_random_uuid(),
  team_id    text not null references public.teams (id) on delete cascade,
  guild_id   text not null check (guild_id ~ '^[0-9]{5,25}$'),
  channel_id text not null check (channel_id ~ '^[0-9]{5,25}$'),
  linked_by  uuid references public.web_accounts (id) on delete set null,
  linked_at  timestamptz not null default now(),
  unique (guild_id, channel_id)
);
create index team_discord_links_team_idx on public.team_discord_links (team_id);
comment on table public.team_discord_links is 'Discord 頻道 → 自助小組。一個頻道一個小組；由小組 owner 在 Discord 用 /link-team 綁定。';

alter table public.team_discord_links enable row level security;
revoke all on table public.team_discord_links from anon, authenticated;
grant select, insert, update, delete on table public.team_discord_links to service_role;
create policy team_discord_links_service_role on public.team_discord_links for all to service_role using (true) with check (true);
