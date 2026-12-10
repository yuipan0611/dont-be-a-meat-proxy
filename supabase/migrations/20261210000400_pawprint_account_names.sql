-- Members can choose the name their teammates see. A sign-in keeps a chosen name;
-- until a member picks one, each sign-in refreshes the provider hint as before.
alter table pawprint_team.accounts add column name_set boolean not null default false;

create or replace function pawprint_team.start_session(
  p_provider text, p_subject text, p_name text, p_token text, p_previous text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_account uuid;
begin
  insert into pawprint_team.accounts(provider, subject, display_name)
    values (p_provider, p_subject, p_name)
    on conflict (provider, subject) do update set display_name =
      case when pawprint_team.accounts.name_set then pawprint_team.accounts.display_name else excluded.display_name end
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

create function pawprint_team.set_display_name(p_token text, p_name text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(p_name);
begin
  if v_name is null or char_length(v_name) not between 1 and 40 or v_name ~ '[[:cntrl:]]' then
    return false;
  end if;
  update pawprint_team.accounts set display_name = v_name, name_set = true
    where id = pawprint_team.account_for(p_token);
  return found;
end
$$;

revoke all on function pawprint_team.set_display_name(text,text) from public;
grant execute on function pawprint_team.set_display_name(text,text) to hub_pawprint_web;
