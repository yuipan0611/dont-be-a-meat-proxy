create table public.member_identities (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null,
  group_id text not null,
  provider text not null check (provider in ('github', 'google')),
  subject text not null check (char_length(subject) between 1 and 255),
  display_hint text check (char_length(display_hint) <= 120),
  status text not null default 'active' check (status in ('active', 'unlinked')),
  linked_via text not null check (linked_via in ('invite', 'settings', 'admin')),
  linked_at timestamptz not null default now(),
  unlinked_at timestamptz,
  foreign key (member_id, group_id) references public.members (id, group_id) on delete cascade,
  check ((status = 'unlinked') = (unlinked_at is not null)),
  check (provider <> 'github' or subject ~ '^[1-9][0-9]*$')
);

create unique index member_identities_active_subject_idx
  on public.member_identities (group_id, provider, subject) where status = 'active';
create unique index member_identities_active_member_idx
  on public.member_identities (group_id, member_id, provider) where status = 'active';

create table public.member_invites (
  id uuid primary key default gen_random_uuid(),
  group_id text not null references public.groups (id) on delete cascade,
  created_by uuid not null,
  token_hash text not null check (token_hash ~ '^[a-f0-9]{64}$'),
  display_name text check (char_length(display_name) between 1 and 80),
  role text not null default 'member' check (role in ('owner', 'member')),
  expires_at timestamptz not null default (now() + interval '72 hours'),
  used_at timestamptz,
  used_by_member uuid,
  revoked_at timestamptz,
  unique (group_id, token_hash),
  foreign key (created_by, group_id) references public.members (id, group_id) on delete cascade,
  foreign key (used_by_member, group_id) references public.members (id, group_id) on delete cascade,
  check ((used_at is null) = (used_by_member is null)),
  check (used_at is null or revoked_at is null)
);

create function public.member_invites_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (old.used_at is not null or old.revoked_at is not null)
     and new is distinct from old then
    raise exception 'Used and revoked invitations are immutable';
  end if;
  return new;
end;
$$;
revoke execute on function public.member_invites_guard() from public, anon, authenticated;

create trigger member_invites_guard before update on public.member_invites
  for each row execute function public.member_invites_guard();

create view public.member_logins
with (security_invoker = true)
as
select l.id as identity_id, m.id as member_id, m.group_id, m.display_name, m.role,
       'discord'::text as provider, l.discord_user_id as subject,
       null::text as display_hint, l.guild_id
  from public.discord_links l join public.members m on m.id = l.member_id
 where l.status = 'active' and m.status = 'active'
union all
select i.id, m.id, m.group_id, m.display_name, m.role, i.provider, i.subject, i.display_hint, null::text
  from public.member_identities i join public.members m on (m.id, m.group_id) = (i.member_id, i.group_id)
 where i.status = 'active' and m.status = 'active';

do $$ begin
  if not exists (select from pg_roles where rolname = 'hub_web') then
    create role hub_web nologin;
  end if;
end $$;
grant usage on schema public to hub_web;

-- Derive a login name that fits PostgreSQL's identifier limit for every valid group ID.
-- session_user is the actual TCP login and cannot be replaced by SET ROLE or a GUC.
create function public.web_group_role(group_id text)
returns text
language sql immutable strict
set search_path = ''
as $$
  select 'hub_web_' || left(encode(sha256(convert_to(group_id, 'UTF8')), 'hex'), 40)
$$;
revoke execute on function public.web_group_role(text) from public, anon, authenticated;
grant execute on function public.web_group_role(text) to hub_web;

revoke all on public.member_identities, public.member_invites, public.member_logins from public, anon, authenticated;
grant select, insert, update, delete on public.member_identities, public.member_invites to service_role;
grant select on public.member_logins to service_role, hub_web;
grant select, insert on public.member_identities, public.member_invites to hub_web;
grant update (status, unlinked_at) on public.member_identities to hub_web;
grant update (used_at, used_by_member, revoked_at) on public.member_invites to hub_web;

alter table public.member_identities enable row level security;
alter table public.member_invites enable row level security;
create policy member_identities_service on public.member_identities to service_role using (true) with check (true);
create policy member_invites_service on public.member_invites to service_role using (true) with check (true);
create policy member_identities_web on public.member_identities to hub_web
  using (session_user = public.web_group_role(group_id))
  with check (session_user = public.web_group_role(group_id));
create policy member_invites_web on public.member_invites to hub_web
  using (session_user = public.web_group_role(group_id))
  with check (session_user = public.web_group_role(group_id) and role = 'member');

-- The web login can only access the columns needed for login, enrollment, token issuance and audit.
grant select (id, display_name) on public.groups to hub_web;
grant select (id, group_id, display_name, role, status) on public.members to hub_web;
grant insert (id, group_id, display_name) on public.members to hub_web;
grant select (id, member_id, guild_id, discord_user_id, status) on public.discord_links to hub_web;
grant insert (member_id, guild_id, discord_user_id) on public.discord_links to hub_web;
grant update (status, unlinked_at) on public.discord_links to hub_web;
grant select (member_id, group_id, platform, token_id, label, status, allowed_agents, issued_at, config_revision) on public.devices to hub_web;
grant insert (member_id, group_id, label, platform, token_id, token_prefix, token_hash, allowed_agents) on public.devices to hub_web;
grant update (status, revocation_requested_at, revoked_by, revoke_reason, revoked_at, config_revision) on public.devices to hub_web;
grant insert (group_id, actor_type, actor_id, action, target_table, target_id, request_id, details) on public.audit_log to hub_web;
grant usage on sequence public.audit_log_id_seq to hub_web;

create policy groups_web_read on public.groups for select to hub_web
  using (session_user = public.web_group_role(id));
create policy members_web_read on public.members for select to hub_web
  using (session_user = public.web_group_role(group_id));
create policy members_web_enroll on public.members for insert to hub_web
  with check (session_user = public.web_group_role(group_id) and role = 'member' and status = 'active');
create policy discord_links_web on public.discord_links to hub_web
  using (exists (select from public.members m where m.id = member_id and session_user = public.web_group_role(m.group_id)))
  with check (exists (select from public.members m where m.id = member_id and session_user = public.web_group_role(m.group_id)));
create policy devices_web on public.devices to hub_web
  using (session_user = public.web_group_role(group_id))
  with check (session_user = public.web_group_role(group_id));
create policy audit_log_web_append on public.audit_log for insert to hub_web
  with check (session_user = public.web_group_role(group_id) and actor_type = 'member');
