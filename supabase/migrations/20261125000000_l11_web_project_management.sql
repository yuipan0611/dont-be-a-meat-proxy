-- The group-bound web login and the existing bot share Mail and this database.
-- Web project state is namespace scoped independently of L-10 identity/token grants.
create schema project_management;
revoke all on schema project_management from public, anon, authenticated;
grant usage on schema project_management to hub_web, service_role;

create table project_management.tasks (
  group_id text not null references public.groups (id),
  id uuid not null,
  title text not null,
  body text not null default '',
  assignee_id uuid,
  status text not null check (status in ('todo', 'doing', 'blocked', 'done')),
  created_by uuid,
  issue_url text,
  original_mail_id bigint not null check (original_mail_id > 0),
  mail_id bigint not null check (mail_id > 0),
  assignment_mail_id bigint check (assignment_mail_id > 0),
  assignment_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (group_id, id),
  unique (group_id, original_mail_id),
  foreign key (assignee_id, group_id) references public.members (id, group_id),
  foreign key (created_by, group_id) references public.members (id, group_id)
);
create index tasks_recent on project_management.tasks (group_id, updated_at desc, id);
create index tasks_assigned on project_management.tasks (group_id, assignee_id, status);

-- A fixed payload and Mail key survive an unknown response or a process restart.
create table project_management.task_changes (
  group_id text not null references public.groups (id),
  id uuid not null,
  task_id uuid not null,
  member_id uuid not null,
  actor_id text not null,
  change jsonb not null,
  issue_state text not null check (issue_state in ('none', 'pending', 'creating', 'created')),
  issue_url text,
  mail_id bigint check (mail_id > 0),
  created_at timestamptz not null default now(),
  primary key (group_id, id),
  foreign key (member_id, group_id) references public.members (id, group_id)
);
create unique index one_pending_task_change on project_management.task_changes (group_id, task_id) where mail_id is null;

create table project_management.notification_reads (
  group_id text not null references public.groups (id),
  member_id uuid not null,
  notification_key text not null check (notification_key ~ '^(handoff|decision|task):[1-9][0-9]{0,15}$'),
  read_at timestamptz not null default now(),
  primary key (group_id, member_id, notification_key),
  foreign key (member_id, group_id) references public.members (id, group_id)
);
create table project_management.discord_preferences (
  group_id text not null references public.groups (id),
  member_id uuid not null,
  enabled boolean not null,
  primary key (group_id, member_id),
  foreign key (member_id, group_id) references public.members (id, group_id)
);

do $$
declare relation text;
begin
  foreach relation in array array['tasks','task_changes','notification_reads','discord_preferences'] loop
    execute format('alter table project_management.%I enable row level security', relation);
    execute format('create policy web_group on project_management.%I to hub_web using
      (session_user = public.web_group_role(group_id))
      with check (session_user = public.web_group_role(group_id))', relation);
    execute format('create policy service_group on project_management.%I to service_role using (true) with check (true)', relation);
  end loop;
end $$;

grant select, insert, update on project_management.tasks, project_management.task_changes to hub_web;
grant select, insert on project_management.notification_reads to hub_web;
grant select, insert, update on project_management.discord_preferences to hub_web;
grant select on project_management.discord_preferences to service_role;

alter table public.decisions drop constraint decisions_status_check;
alter table public.decisions add constraint decisions_status_check
  check (status in ('draft', 'confirmed', 'rejected', 'vetoed', 'withdrawn'));
alter table public.decisions drop constraint decisions_mail_action_shape;
alter table public.decisions add constraint decisions_mail_action_shape check (
  mail_action is null or (
    jsonb_typeof(mail_action) = 'object' and
    mail_action ?& array['key','status','memberId','discordUserId','memberName','now','message'] and
    mail_action->>'status' in ('confirmed','rejected','withdrawn') and
    jsonb_typeof(mail_action->'message') = 'object'
  )
);

grant select on public.decisions to hub_web;
grant insert (group_id, draft_mail_id, draft_id, author_agent, subject, summary, text, created_at) on public.decisions to hub_web;
grant update (status, confirmed_by, confirmed_by_discord_id, confirmed_by_name, confirmed_at,
  updated_at, version, mail_action, mail_message_id) on public.decisions to hub_web;
grant usage on sequence public.decisions_id_seq to hub_web;
create policy decisions_web_group on public.decisions to hub_web
  using (session_user = public.web_group_role(group_id))
  with check (session_user = public.web_group_role(group_id));

grant select (group_id, member_id, mail_id), insert (group_id, member_id, mail_id, recipient_agent,
  label, sender, subject, summary, mail_created_at, state) on public.discord_notifications to hub_web;
grant usage on sequence public.discord_notifications_id_seq to hub_web;
create policy discord_notifications_web_group on public.discord_notifications to hub_web
  using (session_user = public.web_group_role(group_id))
  with check (session_user = public.web_group_role(group_id) and state = 'pending');
