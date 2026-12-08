-- The web role is different for each DBMP group, including when two groups use board "main".
create schema git_board;
revoke all on schema git_board from public;
grant usage on schema git_board to hub_web;

-- DBMP already binds each database login to its team. New teams inherit this mapping.
create view git_board.login_groups with (security_invoker = true) as
  select public.web_group_role(id) as login_role, id as group_id from public.groups
  where public.web_group_role(id) = session_user;
grant select on git_board.login_groups to hub_web;

create table git_board.boards (
  group_id text not null references public.groups(id),
  board_id text not null,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object' and snapshot ? 'boardId'
    and jsonb_typeof(snapshot->'boardId') = 'string' and snapshot->>'boardId' = board_id),
  primary key (group_id, board_id)
);
alter table git_board.boards enable row level security;
alter table git_board.boards force row level security;
create policy team_boards on git_board.boards to hub_web
  using (session_user = public.web_group_role(group_id));
grant select, insert (group_id, board_id, snapshot), update (snapshot) on git_board.boards to hub_web;

create table git_board.agent_grants (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  group_id text not null,
  sponsor_id uuid not null,
  board_id text not null check (board_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  name text not null check (length(trim(name)) between 1 and 80),
  scopes text[] not null check (cardinality(scopes) > 0 and scopes <@ array['read','write','reply','git:sync']),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  foreign key (sponsor_id, group_id) references public.members(id, group_id)
);
alter table git_board.agent_grants enable row level security;
create policy team_grants on git_board.agent_grants for select to hub_web
  using (session_user = public.web_group_role(group_id));
grant select on git_board.agent_grants to hub_web;
