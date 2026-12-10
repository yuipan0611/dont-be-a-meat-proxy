-- One person, several sign-ins: a member signed in with Google can link their Discord (or GitHub) to the
-- same account. Later sign-ins with the linked identity open that account, and the Discord bot finds the
-- account through it (so a lead who created a team with Google can use /link-team).
--
-- Safety rules:
--   * only the signed-in session can link, and only to its own account;
--   * an identity already linked elsewhere is never moved;
--   * an identity that already has its own separate account is merged only while that account owns
--     nothing (no team, membership, removal, invite or agent); otherwise linking is refused and nothing changes;
--   * one linked identity per provider per account, never the account's own provider.

create table pawprint_team.identities (
  provider text not null check (provider in ('google', 'github', 'discord')),
  subject text not null check (char_length(subject) between 1 and 255),
  account_id uuid not null references pawprint_team.accounts(id) on delete cascade,
  linked_at timestamptz not null default statement_timestamp(),
  primary key (provider, subject),
  unique (account_id, provider)
);
alter table pawprint_team.identities enable row level security;
-- Which linked provider a session signed in through (null = the account's own sign-in), so unlinking
-- an identity also ends the sessions it opened.
alter table pawprint_team.sessions add column via_provider text;
revoke all on table pawprint_team.identities from public;

-- Sign-in and linking of the same provider identity are serialized on one transaction-scoped lock, taken
-- before either looks anything up, so an identity can never end up both linked and with its own account.
create function pawprint_team.lock_identity(p_provider text, p_subject text) returns void
language sql security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('pawprint_team.identity:' || p_provider || ':' || p_subject, 0))
$$;
revoke all on function pawprint_team.lock_identity(text,text) from public;

create or replace function pawprint_team.start_session(
  p_provider text, p_subject text, p_name text, p_token text, p_previous text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_account uuid; v_linked boolean;
begin
  perform pawprint_team.lock_identity(p_provider, p_subject);
  select account_id into v_account from pawprint_team.identities where provider = p_provider and subject = p_subject;
  v_linked := v_account is not null;
  if v_account is null then
    insert into pawprint_team.accounts(provider, subject, display_name)
      values (p_provider, p_subject, p_name)
      on conflict (provider, subject) do update set display_name =
        case when pawprint_team.accounts.name_set then pawprint_team.accounts.display_name else excluded.display_name end
      returning id into v_account;
  end if;
  delete from pawprint_team.sessions where token_hash = p_previous;
  delete from pawprint_team.sessions where token_hash in (
    select token_hash from pawprint_team.sessions where expires_at <= statement_timestamp() limit 100
  );
  insert into pawprint_team.sessions(token_hash, account_id, expires_at, via_provider)
    values (p_token, v_account, statement_timestamp() + interval '4 hours', case when v_linked then p_provider end);
  return v_account;
end
$$;

-- Returns 'linked', 'already', 'in_use' (linked to or owned by another account that has teams/invites/agents),
-- 'same_provider', 'provider_taken' (this account already linked another identity of that provider) or 'expired'.
create function pawprint_team.link_identity(p_token text, p_provider text, p_subject text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_account uuid := pawprint_team.account_for(p_token);
  v_own pawprint_team.accounts;
  v_linked uuid;
  v_other uuid;
begin
  if v_account is null then return 'expired'; end if;
  if p_provider not in ('google', 'github', 'discord') or p_subject is null or char_length(p_subject) not between 1 and 255 then
    return 'in_use';
  end if;
  perform pawprint_team.lock_identity(p_provider, p_subject);
  select * into v_own from pawprint_team.accounts where id = v_account for update;
  -- The session was checked before waiting for the locks; an unlink may have ended it meanwhile
  -- (unlink takes the same identity lock and the same account row), so check it again.
  if pawprint_team.account_for(p_token) is distinct from v_account then return 'expired'; end if;
  if v_own.provider = p_provider and v_own.subject = p_subject then return 'already'; end if;
  if v_own.provider = p_provider then return 'same_provider'; end if;
  select account_id into v_linked from pawprint_team.identities where provider = p_provider and subject = p_subject;
  if v_linked = v_account then return 'already'; end if;
  if v_linked is not null then return 'in_use'; end if;
  if exists (select 1 from pawprint_team.identities where account_id = v_account and provider = p_provider) then
    return 'provider_taken';
  end if;
  select id into v_other from pawprint_team.accounts where provider = p_provider and subject = p_subject for update;
  if v_other is not null then
    if exists (select 1 from pawprint_team.members where account_id = v_other)
      or exists (select 1 from pawprint_team.teams where created_by = v_other)
      or exists (select 1 from pawprint_team.removals where account_id = v_other)
      or exists (select 1 from pawprint_team.invites where issued_by = v_other)
      or exists (select 1 from pawprint_team.agents where account_id = v_other)
      or exists (select 1 from pawprint_team.identities where account_id = v_other) then
      return 'in_use';
    end if;
    delete from pawprint_team.sessions where account_id = v_other;
    delete from pawprint_team.accounts where id = v_other;
  end if;
  insert into pawprint_team.identities(provider, subject, account_id) values (p_provider, p_subject, v_account);
  return 'linked';
end
$$;

-- Removes the link and ends every session that signed in through it (including the caller's, if it did).
create function pawprint_team.unlink_identity(p_token text, p_provider text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_account uuid := pawprint_team.account_for(p_token); v_subject text;
begin
  if v_account is null then return false; end if;
  select subject into v_subject from pawprint_team.identities where account_id = v_account and provider = p_provider;
  if v_subject is null then return false; end if;
  -- Same lock as sign-in and linking, then re-check: an in-flight sign-in through this identity either
  -- finishes first (its session is deleted below) or starts after (and no longer finds the link).
  perform pawprint_team.lock_identity(p_provider, v_subject);
  -- Lock the account row too, so a link started from a session this unlink ends (even one opened through
  -- another provider) waits here and then sees that its session is gone.
  perform 1 from pawprint_team.accounts where id = v_account for update;
  if pawprint_team.account_for(p_token) is distinct from v_account then return false; end if;
  delete from pawprint_team.identities where account_id = v_account and provider = p_provider and subject = v_subject;
  if not found then return false; end if;
  delete from pawprint_team.sessions where account_id = v_account and via_provider = p_provider;
  return true;
end
$$;

-- The account's sign-ins: its own provider (primary = true) and each linked one.
create function pawprint_team.my_identities(p_token text)
returns table(provider text, linked_at timestamptz, primary_login boolean)
language sql stable security definer set search_path = '' as $$
  select a.provider, null::timestamptz, true from pawprint_team.accounts a where a.id = pawprint_team.account_for(p_token)
  union all
  select i.provider, i.linked_at, false from pawprint_team.identities i where i.account_id = pawprint_team.account_for(p_token)
  order by 3 desc, 1
$$;

revoke all on function pawprint_team.link_identity(text,text,text) from public;
revoke all on function pawprint_team.unlink_identity(text,text) from public;
revoke all on function pawprint_team.my_identities(text) from public;
grant execute on function pawprint_team.link_identity(text,text,text) to hub_pawprint_web;
grant execute on function pawprint_team.unlink_identity(text,text) to hub_pawprint_web;
grant execute on function pawprint_team.my_identities(text) to hub_pawprint_web;

-- The bot (service_role) maps a Discord user to an account through either table.
do $$ begin
  if exists (select from pg_roles where rolname = 'service_role') then
    grant select on table pawprint_team.identities to service_role;
  end if;
end $$;
