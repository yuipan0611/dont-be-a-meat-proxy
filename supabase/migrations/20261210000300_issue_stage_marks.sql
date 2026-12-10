-- yui貓 bot Issue stage sync：每個 Issue 已經套用到哪一則 Mail 回報（high-water mark）。
--
-- bot 重開後也記得，避免較舊的回報（還留在比較安靜的 topic 裡）把 Issue 的 stage/* 標籤改回去。
-- 只會往前推（mail_id 取較大者）。

create table public.issue_stage_marks (
  group_id     text not null references public.groups (id) on delete cascade,
  repo         text not null check (repo ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  issue_number integer not null check (issue_number > 0),
  mail_id      bigint not null check (mail_id > 0),
  updated_at   timestamptz not null default now(),
  primary key (group_id, repo, issue_number)
);
comment on table public.issue_stage_marks is 'Issue stage sync 已套用的最新 Mail id（每組、每個 repo 的 Issue 一列）。';

alter table public.issue_stage_marks enable row level security;
revoke all on table public.issue_stage_marks from anon, authenticated;
grant select, insert, update on table public.issue_stage_marks to service_role;
create policy issue_stage_marks_service_role on public.issue_stage_marks for all to service_role using (true) with check (true);
