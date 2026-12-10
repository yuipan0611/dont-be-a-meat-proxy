-- 成員的 GitHub 帳號，讓儀表板把 Issue 的 assignees 和 Hub 的成員／agent 認成同一個人。
-- 選填：還沒綁 GitHub 的成員留 null。同一群組內不可重複（不分大小寫，GitHub 帳號本身不分大小寫）。
alter table public.members
  add column github_login text
    check (github_login is null or github_login ~ '^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$');

create unique index members_group_github_login_uidx
  on public.members (group_id, lower(github_login))
  where github_login is not null;

comment on column public.members.github_login is
  'GitHub 帳號（不含 @）。用來對應 Issue assignees；選填。';
