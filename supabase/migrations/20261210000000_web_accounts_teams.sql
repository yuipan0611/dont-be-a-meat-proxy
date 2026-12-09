-- ============================================================================
-- Web App：帳號、自助小組、邀請連結（2026-12-10）
-- ----------------------------------------------------------------------------
-- 決定（Yui 2026-12-08）：
--   * 任何登入的人都能開自己的小組，開組的人只管自己那一組（owner）；
--     Yui（web_accounts.is_admin）可以管所有小組。
--   * 其他人用邀請連結／黑貓 QR 加入：先登入，再自己按「加入」（不會自動加入）。
--   * 主要登入用 Google；Discord、GitHub 是同一個人的連結帳號（web_identities）。
--   * 開小組不會建立 Agent Mail 專案；teams.group_id 之後要接 Mail 時才填。
-- 與舊表的關係：groups／members 是 Mail 容器與 Discord 成員名單，保持不動。
-- 權限：照 20261117000200 的慣例，只給 service_role（hub_app 以它的身分連線）。
-- ============================================================================

create table public.web_accounts (
  id            uuid primary key default gen_random_uuid(),
  display_name  text not null check (char_length(display_name) between 1 and 80),
  email         text,
  avatar_url    text check (avatar_url is null or avatar_url ~ '^https://'),
  is_admin      boolean not null default false,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz,
  updated_at    timestamptz not null default now()
);
comment on table public.web_accounts is 'Web App 的人。一個人一筆，Google／Discord／GitHub 都掛在 web_identities。';

create table public.web_identities (
  id         uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.web_accounts (id) on delete cascade,
  provider   text not null check (provider in ('google', 'discord', 'github')),
  subject    text not null check (char_length(subject) between 1 and 255), -- Google sub／Discord user id／GitHub id
  email      text,
  linked_at  timestamptz not null default now(),
  unique (provider, subject),
  unique (account_id, provider)
);
create index web_identities_account_idx on public.web_identities (account_id);
comment on table public.web_identities is '登入身分。同一個供應商的同一個帳號只能屬於一個人。';

create table public.teams (
  id         text primary key check (id ~ '^team-[a-z0-9]{6,12}$'),
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  created_by uuid not null references public.web_accounts (id) on delete restrict,
  repo       text check (repo is null or repo ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$'),
  -- Hub 的 GitHub token 可能讀得到別組的私人專案，所以私人專案只有管理員能連，連上時記下 true。
  repo_private_ok boolean not null default false,
  group_id   text references public.groups (id) on delete set null, -- 之後接 Agent Mail 才填
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.teams is '自助小組。建立時不碰 Agent Mail；repo 是這組的 GitHub 專案（owner/name）。';

create table public.team_members (
  team_id    text not null references public.teams (id) on delete cascade,
  account_id uuid not null references public.web_accounts (id) on delete cascade,
  role       text not null default 'member' check (role in ('owner', 'member')),
  status     text not null default 'active' check (status in ('active', 'removed')),
  joined_at  timestamptz not null default now(),
  removed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (team_id, account_id),
  constraint team_members_removed_at_matches_status check ((status = 'removed') = (removed_at is not null))
);
create index team_members_account_idx on public.team_members (account_id) where status = 'active';
-- 每組同時只有一位組長（換組長 = 一個交易裡先降舊的再升新的）。
create unique index team_members_one_owner_uidx on public.team_members (team_id) where role = 'owner' and status = 'active';

create table public.team_invites (
  code       text primary key check (code ~ '^[A-Z0-9]{4}-[A-Z0-9]{4}$'),
  team_id    text not null references public.teams (id) on delete cascade,
  created_by uuid not null references public.web_accounts (id) on delete restrict,
  expires_at timestamptz not null,
  max_uses   integer not null default 10 check (max_uses between 1 and 100),
  uses       integer not null default 0 check (uses >= 0),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint team_invites_uses_le_max check (uses <= max_uses)
);
-- 每組同時只有一條有效邀請（重設 = 撤銷舊的再開新的）。
create unique index team_invites_one_live_uidx on public.team_invites (team_id) where revoked_at is null;
comment on table public.team_invites is '邀請連結。代碼本身就是分享出去的連結，所以存原文；7 天、最多 10 人（預設）。';

create trigger web_accounts_set_updated_at before update on public.web_accounts for each row execute function public.set_updated_at();
create trigger teams_set_updated_at before update on public.teams for each row execute function public.set_updated_at();
create trigger team_members_set_updated_at before update on public.team_members for each row execute function public.set_updated_at();

alter table public.web_accounts   enable row level security;
alter table public.web_identities enable row level security;
alter table public.teams          enable row level security;
alter table public.team_members   enable row level security;
alter table public.team_invites   enable row level security;

revoke all on table public.web_accounts, public.web_identities, public.teams, public.team_members, public.team_invites from anon, authenticated;
grant select, insert, update, delete on table public.web_accounts, public.web_identities, public.teams, public.team_members, public.team_invites to service_role;

create policy web_accounts_service_role   on public.web_accounts   for all to service_role using (true) with check (true);
create policy web_identities_service_role on public.web_identities for all to service_role using (true) with check (true);
create policy teams_service_role          on public.teams          for all to service_role using (true) with check (true);
create policy team_members_service_role   on public.team_members   for all to service_role using (true) with check (true);
create policy team_invites_service_role   on public.team_invites   for all to service_role using (true) with check (true);
