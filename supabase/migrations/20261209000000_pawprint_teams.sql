-- Self-service web teams have their own account directory and whiteboards.
-- The existing per-group Hub login roles and Agent Mail bindings stay scoped as before.
do $$ begin
  if not exists (select from pg_roles where rolname = 'hub_pawprint_web') then
    create role hub_pawprint_web nologin;
  end if;
end $$;

create schema pawprint_team;
revoke all on schema pawprint_team from public;
grant usage on schema pawprint_team to hub_pawprint_web;

create table pawprint_team.accounts (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('google', 'github', 'discord')),
  subject text not null check (char_length(subject) between 1 and 255),
  display_name text not null check (char_length(display_name) between 1 and 120),
  unique (provider, subject)
);
create table pawprint_team.sessions (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  account_id uuid not null references pawprint_team.accounts(id) on delete cascade,
  expires_at timestamptz not null
);
create index pawprint_sessions_expiry on pawprint_team.sessions(expires_at);

create table pawprint_team.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  created_by uuid not null references pawprint_team.accounts(id),
  creation_key uuid not null,
  created_at timestamptz not null default now(),
  unique (created_by, creation_key)
);
create table pawprint_team.members (
  team_id uuid not null references pawprint_team.teams(id) on delete cascade,
  account_id uuid not null references pawprint_team.accounts(id),
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (team_id, account_id)
);
create index pawprint_members_account on pawprint_team.members(account_id, team_id);
create unique index pawprint_one_owner on pawprint_team.members(team_id) where role = 'owner';

create table pawprint_team.removals (
  team_id uuid not null references pawprint_team.teams(id) on delete cascade,
  account_id uuid not null references pawprint_team.accounts(id),
  removed_at timestamptz not null,
  primary key (team_id, account_id)
);

create table pawprint_team.invites (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references pawprint_team.teams(id) on delete cascade,
  issued_by uuid not null,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  revoked_at timestamptz,
  foreign key (team_id, issued_by) references pawprint_team.members(team_id, account_id)
);
create index pawprint_invites_team on pawprint_team.invites(team_id);
create table pawprint_team.boards (
  team_id uuid not null references pawprint_team.teams(id) on delete cascade,
  board_id text not null check (board_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  snapshot jsonb not null,
  primary key (team_id, board_id)
);

create table pawprint_team.agents (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null,
  account_id uuid not null,
  name text not null check (name ~ '^[A-Za-z][A-Za-z0-9_-]{2,31}$'
    and lower(name) not in ('hubbot', 'hubclock', 'memorybridge', 'hubguide')),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  revoked_at timestamptz,
  foreign key (team_id, account_id) references pawprint_team.members(team_id, account_id) on delete cascade
);
create unique index pawprint_agents_active_name on pawprint_team.agents(team_id, lower(name)) where revoked_at is null;

-- The app role has no direct table access. Every team or board lookup resolves
-- the presented session with its expiry and checks membership in this schema.
create function pawprint_team.account_for(p_token text) returns uuid
language sql stable security definer set search_path = '' as $$
  select account_id from pawprint_team.sessions
  where token_hash = p_token and expires_at > statement_timestamp()
$$;

create function pawprint_team.start_session(
  p_provider text, p_subject text, p_name text, p_token text, p_previous text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_account uuid;
begin
  insert into pawprint_team.accounts(provider, subject, display_name)
    values (p_provider, p_subject, p_name)
    on conflict (provider, subject) do update set display_name = excluded.display_name
    returning id into v_account;
  delete from pawprint_team.sessions where token_hash = p_previous;
  delete from pawprint_team.sessions where token_hash in (
    select token_hash from pawprint_team.sessions where expires_at <= statement_timestamp() limit 100
  );
  insert into pawprint_team.sessions(token_hash, account_id, expires_at)
    values (p_token, v_account, statement_timestamp() + interval '4 hours');
  return v_account;
end
$$;

create function pawprint_team.end_session(p_token text) returns void
language sql security definer set search_path = '' as $$
  delete from pawprint_team.sessions where token_hash = p_token
$$;

create function pawprint_team.session_account(p_token text)
returns table(id uuid, display_name text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.display_name from pawprint_team.accounts a where a.id = pawprint_team.account_for(p_token)
$$;

create function pawprint_team.my_teams(p_token text)
returns table(id uuid, name text, role text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, m.role from pawprint_team.members m join pawprint_team.teams t on t.id = m.team_id
  where m.account_id = pawprint_team.account_for(p_token)
  order by m.joined_at desc, t.id
$$;

create function pawprint_team.team_for(p_token text, p_team uuid)
returns table(id uuid, name text, role text, member_id uuid, display_name text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, m.role, m.account_id, a.display_name
    from pawprint_team.members m join pawprint_team.teams t on t.id = m.team_id
    join pawprint_team.accounts a on a.id = m.account_id
   where t.id = p_team and m.account_id = pawprint_team.account_for(p_token)
$$;

create function pawprint_team.team_members(p_token text, p_team uuid)
returns table(id uuid, display_name text, role text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.display_name, m.role from pawprint_team.members m
    join pawprint_team.accounts a on a.id = m.account_id
  where m.team_id = p_team and exists (select 1 from pawprint_team.team_for(p_token, p_team))
  order by (m.role = 'owner') desc, m.joined_at, m.account_id
$$;

create function pawprint_team.remove_member(p_token text, p_team uuid, p_account uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from pawprint_team.team_for(p_token, p_team) where role = 'owner') then return false; end if;
  perform 1 from pawprint_team.teams where id = p_team for update;
  delete from pawprint_team.members
    where team_id = p_team and account_id = p_account and role = 'member';
  if not found then return false; end if;
  insert into pawprint_team.removals(team_id, account_id, removed_at)
    values (p_team, p_account, clock_timestamp())
    on conflict (team_id, account_id) do update set removed_at = excluded.removed_at;
  return true;
end
$$;

create function pawprint_team.create_team(p_token text, p_name text, p_request uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_account uuid := pawprint_team.account_for(p_token);
declare v_team uuid;
begin
  if v_account is null then return null; end if;
  perform 1 from pawprint_team.accounts where id = v_account for update;
  select id into v_team from pawprint_team.teams where created_by = v_account and creation_key = p_request;
  if found then return v_team; end if;
  if (select count(*) from pawprint_team.teams where created_by = v_account
      and created_at > statement_timestamp() - interval '1 hour') >= 10 then
    raise exception using errcode = 'P4290', message = 'Team creation limit reached';
  end if;
  insert into pawprint_team.teams(name, created_by, creation_key)
    values (p_name, v_account, p_request) returning id into v_team;
  insert into pawprint_team.members(team_id, account_id, role) values (v_team, v_account, 'owner');
  insert into pawprint_team.boards(team_id, board_id, snapshot)
    values (v_team, 'main', '{"boardId":"main","revision":0,"items":[],"conflicts":[],"git":null}');
  return v_team;
end
$$;

create function pawprint_team.create_invite(p_token text, p_team uuid, p_invite text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_account uuid;
declare v_expiry timestamptz;
begin
  select member_id into v_account from pawprint_team.team_for(p_token, p_team) where role = 'owner';
  if not found then return null; end if;
  perform 1 from pawprint_team.teams where id = p_team for update;
  if (select count(*) from pawprint_team.invites where team_id = p_team and revoked_at is null
      and expires_at > statement_timestamp()) >= 12 then
    raise exception using errcode = 'P4290', message = 'Active invitation limit reached';
  end if;
  insert into pawprint_team.invites(team_id, issued_by, token_hash, created_at)
    values (p_team, v_account, p_invite, clock_timestamp()) returning expires_at into v_expiry;
  return v_expiry;
end
$$;

create function pawprint_team.my_invites(p_token text, p_team uuid)
returns table(id uuid, created_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.created_at, i.expires_at from pawprint_team.invites i
  where i.team_id = p_team and i.revoked_at is null and i.expires_at > statement_timestamp()
    and exists (select 1 from pawprint_team.team_for(p_token, p_team) where role = 'owner')
  order by i.created_at desc
$$;

create function pawprint_team.revoke_invite(p_token text, p_team uuid, p_invite uuid)
returns boolean language sql security definer set search_path = '' as $$
  with changed as (
    update pawprint_team.invites i set revoked_at = statement_timestamp()
    where i.team_id = p_team and i.id = p_invite and i.revoked_at is null
      and exists (select 1 from pawprint_team.team_for(p_token, p_team) where role = 'owner')
    returning 1
  )
  select exists (select 1 from changed)
$$;

create function pawprint_team.invite_info(p_invite text)
returns table(name text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.name, i.expires_at from pawprint_team.invites i join pawprint_team.teams t on t.id = i.team_id
  where i.token_hash = p_invite and i.revoked_at is null and i.expires_at > statement_timestamp()
$$;

create function pawprint_team.join_team(p_token text, p_invite text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_account uuid := pawprint_team.account_for(p_token);
declare v_team uuid;
declare v_issued timestamptz;
begin
  if v_account is null then return null; end if;
  select team_id into v_team from pawprint_team.invites where token_hash = p_invite;
  if not found then return null; end if;
  perform 1 from pawprint_team.teams where id = v_team for update;
  select created_at into v_issued from pawprint_team.invites
    where token_hash = p_invite and team_id = v_team and revoked_at is null and expires_at > clock_timestamp()
    for update;
  if not found or exists (select 1 from pawprint_team.removals
      where team_id = v_team and account_id = v_account and removed_at >= v_issued) then return null; end if;
  insert into pawprint_team.members(team_id, account_id) values (v_team, v_account)
    on conflict (team_id, account_id) do nothing;
  return v_team;
end
$$;

create function pawprint_team.register_agent(
  p_token text, p_team uuid, p_name text, p_agent_hash text
) returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_account uuid;
declare v_expiry timestamptz;
begin
  select member_id into v_account from pawprint_team.team_for(p_token, p_team);
  if not found then return null; end if;
  perform 1 from pawprint_team.teams where id = p_team for update;
  if (select count(*) from pawprint_team.agents where team_id = p_team and account_id = v_account
      and revoked_at is null) >= 10 then
    raise exception using errcode = 'P4290', message = 'Agent limit reached';
  end if;
  insert into pawprint_team.agents(team_id, account_id, name, token_hash)
    values (p_team, v_account, p_name, p_agent_hash)
    returning expires_at into v_expiry;
  return v_expiry;
end
$$;

create function pawprint_team.team_agents(p_token text, p_team uuid)
returns table(id uuid, name text, owner_name text, manageable boolean, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.id, a.name, owner.display_name, viewer.role = 'owner' or a.account_id = viewer.member_id, a.expires_at
  from pawprint_team.team_for(p_token, p_team) viewer
  join pawprint_team.agents a on a.team_id = viewer.id
  join pawprint_team.accounts owner on owner.id = a.account_id
  where a.revoked_at is null
  order by a.name, a.id
$$;

create function pawprint_team.revoke_agent(p_token text, p_team uuid, p_agent uuid)
returns boolean language sql security definer set search_path = '' as $$
  with changed as (
    update pawprint_team.agents a set revoked_at = statement_timestamp()
    where a.team_id = p_team and a.id = p_agent and a.revoked_at is null
      and exists (select 1 from pawprint_team.team_for(p_token, p_team) m
                  where m.role = 'owner' or m.member_id = a.account_id)
    returning 1
  )
  select exists (select 1 from changed)
$$;

create function pawprint_team.agent_for(p_token text, p_team uuid)
returns table(id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.name from pawprint_team.agents a
  join pawprint_team.members m on (m.team_id, m.account_id) = (a.team_id, a.account_id)
  where a.token_hash = p_token and a.team_id = p_team and a.revoked_at is null
    and a.expires_at > statement_timestamp()
$$;

create function pawprint_team.can_read_board(p_token text, p_team uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from pawprint_team.team_for(p_token, p_team))
    or exists (select 1 from pawprint_team.agent_for(p_token, p_team))
$$;

create function pawprint_team.read_board(p_token text, p_team uuid, p_board text, p_lock boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_snapshot jsonb;
begin
  if not pawprint_team.can_read_board(p_token, p_team) then return null; end if;
  if p_lock then
    select snapshot into v_snapshot from pawprint_team.boards
      where team_id = p_team and board_id = p_board for update;
  else
    select snapshot into v_snapshot from pawprint_team.boards where team_id = p_team and board_id = p_board;
  end if;
  return v_snapshot;
end
$$;

create function pawprint_team.write_board(p_token text, p_team uuid, p_board text, p_value jsonb)
returns boolean language sql security definer set search_path = '' as $$
  with changed as (
    update pawprint_team.boards set snapshot = p_value
    where team_id = p_team and board_id = p_board and p_value->>'boardId' = p_board
      and pawprint_team.can_read_board(p_token, p_team)
    returning 1
  )
  select exists (select 1 from changed)
$$;

revoke all on all functions in schema pawprint_team from public;
grant execute on function pawprint_team.start_session(text,text,text,text,text),
  pawprint_team.end_session(text), pawprint_team.session_account(text), pawprint_team.my_teams(text),
  pawprint_team.team_for(text,uuid), pawprint_team.team_members(text,uuid),
  pawprint_team.remove_member(text,uuid,uuid),
  pawprint_team.create_team(text,text,uuid), pawprint_team.create_invite(text,uuid,text),
  pawprint_team.my_invites(text,uuid), pawprint_team.revoke_invite(text,uuid,uuid),
  pawprint_team.invite_info(text), pawprint_team.join_team(text,text),
  pawprint_team.register_agent(text,uuid,text,text), pawprint_team.team_agents(text,uuid),
  pawprint_team.revoke_agent(text,uuid,uuid), pawprint_team.agent_for(text,uuid),
  pawprint_team.read_board(text,uuid,text,boolean),
  pawprint_team.write_board(text,uuid,text,jsonb) to hub_pawprint_web;
