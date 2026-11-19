-- Provision one TCP login for an existing group. Re-running leaves its password in place.
\getenv web_password L10_WEB_DB_PASSWORD
select set_config('hub.web_password', :'web_password', true) is not null as secret_loaded \gset
select set_config('hub.web_group', :'group_id', true) is not null as group_loaded \gset
do $$
declare
  group_id text := current_setting('hub.web_group');
  pw text := current_setting('hub.web_password');
  login_name text := public.web_group_role(group_id);
begin
  if not exists (select from public.groups g where g.id = group_id) then
    raise exception 'Group does not exist';
  end if;
  if pw !~ '^[0-9a-f]{64}$' then
    raise exception 'hub-web.password must contain exactly 64 lowercase hex characters';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(login_name, 10));
  if not exists (select from pg_roles where rolname = login_name) then
    execute format('create role %I login password %L', login_name, pw);
  end if;
  execute format('grant hub_web to %I', login_name);
  execute format('grant connect on database hub to %I', login_name);
end $$;
select public.web_group_role(:'group_id');
\unset web_password
