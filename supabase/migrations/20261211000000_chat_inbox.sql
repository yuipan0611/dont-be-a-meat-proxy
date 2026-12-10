-- 聊天收件匣：把 Discord／LINE 群組聊天過濾後，只把專案相關的內容（決定、任務、問題、進度、會議）放進小組白板。
--
-- 原始訊息（進表前已遮蔽密碼、金鑰、身分證、卡號）放 chat_messages；AI 整理出來的項目放 chat_items。
-- Yui 2026-12-10 選「全自動＋可撤銷」：AI 有把握的項目由 yui貓 直接貼成白板便利貼（status = posted），
-- 沒把握的留在收件匣（proposed）；任何組員都能撤銷（posted → proposed）、略過（proposed → dismissed）或救回。
--
-- 寫入者：
--   * Web（hub_pawprint_web）只能透過下面的 pawprint_team.chat_* 函式，每個函式都先用 team_for 驗證是不是組員。
--   * yui貓 bot（service_role）直接讀寫 chat_* 表，抓 Discord 訊息、呼叫 AI 分類、自動貼白板。
-- 學期專案 2027-01 結束，整個資料庫會被清掉，這裡不另做保存期限。

create table public.chat_sources (
  id            uuid primary key default gen_random_uuid(),
  team_id       uuid not null references pawprint_team.teams (id) on delete cascade,
  kind          text not null check (kind in ('discord', 'line_upload', 'line_webhook')),
  -- discord：channel id；line_upload：群組名稱的 sha256；line_webhook：LINE groupId
  external_ref  text not null check (char_length(external_ref) between 1 and 80),
  guild_id      text check (guild_id ~ '^[0-9]{5,25}$'),
  label         text not null check (char_length(label) between 1 and 80),
  enabled       boolean not null default true,
  cursor        text,              -- discord：最後讀到的訊息 id
  next_fetch_at timestamptz,
  created_by    uuid references pawprint_team.accounts (id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (team_id, kind, external_ref),
  check ((kind = 'discord') = (guild_id is not null))
);
comment on table public.chat_sources is '聊天收件匣的來源：一個 Discord 頻道、一個上傳過的 LINE 群組，或（之後）一個 LINE 官方帳號群組。';

create table public.chat_uploads (
  id          uuid primary key default gen_random_uuid(),
  source_id   uuid not null references public.chat_sources (id) on delete cascade,
  uploaded_by uuid references pawprint_team.accounts (id) on delete set null,
  file_sha256 text not null check (file_sha256 ~ '^[a-f0-9]{64}$'),
  total       integer not null check (total >= 0),
  inserted    integer not null check (inserted >= 0),
  created_at  timestamptz not null default now(),
  unique (source_id, file_sha256)
);
create index chat_uploads_created_idx on public.chat_uploads (created_at);

create table public.chat_batches (
  id           bigint generated always as identity primary key,
  source_id    uuid not null references public.chat_sources (id) on delete cascade,
  trigger      text not null check (trigger in ('upload', 'schedule', 'pin', 'retry')),
  status       text not null default 'running' check (status in ('running', 'done', 'failed')),
  attempts     integer not null default 1 check (attempts >= 1),
  llm_requests integer not null default 0 check (llm_requests >= 0),
  error_code   text check (char_length(error_code) <= 80),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index chat_batches_started_idx on public.chat_batches (started_at);
create index chat_batches_source_idx on public.chat_batches (source_id, status);

create table public.chat_messages (
  id           bigint generated always as identity primary key,
  source_id    uuid not null references public.chat_sources (id) on delete cascade,
  -- discord：訊息 id；LINE 匯出：'line:' + sha256(日期、時間、內文、同分鐘第幾則)
  external_key text not null check (char_length(external_key) between 1 and 80),
  upload_id    uuid references public.chat_uploads (id) on delete set null,
  sent_at      timestamptz not null,
  speaker      text not null check (char_length(speaker) between 0 and 120),
  speaker_ref  text check (char_length(speaker_ref) <= 80),  -- discord user id
  mention_refs text[] not null default '{}',
  body         text not null check (char_length(body) <= 8000),  -- 已遮蔽
  masked       text[] not null default '{}',
  kind         text not null default 'text' check (kind in ('text', 'media', 'system')),
  prefilter    text check (prefilter ~ '^(keep|drop:[a-z_]+)$'),
  batch_id     bigint references public.chat_batches (id) on delete set null,
  attempts     integer not null default 0 check (attempts >= 0),
  retry_after  timestamptz,
  pinned_by    uuid references pawprint_team.accounts (id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (source_id, external_key)
);
create index chat_messages_pending_idx on public.chat_messages (source_id, sent_at) where batch_id is null;
create index chat_messages_batch_idx on public.chat_messages (batch_id);
comment on table public.chat_messages is '聊天原文（進表前已遮蔽秘密）。只有組員在「看原文」時讀得到；不會直接上白板。';

create table public.chat_items (
  id           uuid primary key default gen_random_uuid(),
  team_id      uuid not null references pawprint_team.teams (id) on delete cascade,
  source_id    uuid not null references public.chat_sources (id) on delete cascade,
  batch_id     bigint references public.chat_batches (id) on delete set null,
  -- sha256(source、引用的訊息、類型、標題)，同一批重跑不會重複
  item_key     text not null check (item_key ~ '^[a-f0-9]{64}$'),
  kind         text check (kind in ('decision', 'task', 'question', 'progress', 'meeting')),
  title        text not null check (char_length(title) between 1 and 120),
  detail       text not null default '' check (char_length(detail) <= 1000),
  owners       text[] not null default '{}' check (cardinality(owners) <= 8),
  due_date     date,
  due_text     text check (char_length(due_text) <= 40),
  meeting_at   timestamp,            -- 台北時間，不帶時區
  confidence   real not null default 0 check (confidence between 0 and 1),
  origin       text not null default 'ai' check (origin in ('ai', 'pin')),
  status       text not null default 'proposed' check (status in ('proposed', 'posted', 'dismissed')),
  auto_posted  boolean not null default false,  -- 由 yui貓 自動貼上（沒有人按）
  note_id      text check (note_id ~ '^[A-Za-z0-9_.:-]{1,160}$'),
  decided_by   uuid references pawprint_team.accounts (id) on delete set null,
  decided_at   timestamptz,
  created_at   timestamptz not null default now(),
  unique (team_id, item_key),
  check ((status = 'posted') = (note_id is not null))
);
create index chat_items_team_status_idx on public.chat_items (team_id, status, created_at desc);
comment on table public.chat_items is 'AI 從聊天整理出的專案項目。posted = 已在白板（note_id），proposed = 收件匣，dismissed = 已略過。';

create table public.chat_item_messages (
  item_id    uuid not null references public.chat_items (id) on delete cascade,
  message_id bigint not null references public.chat_messages (id) on delete cascade,
  primary key (item_id, message_id)
);
create index chat_item_messages_message_idx on public.chat_item_messages (message_id);

alter table public.chat_sources enable row level security;
alter table public.chat_uploads enable row level security;
alter table public.chat_batches enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_items enable row level security;
alter table public.chat_item_messages enable row level security;
do $$ begin
  if exists (select from pg_roles where rolname = 'anon') then
    revoke all on table public.chat_sources, public.chat_uploads, public.chat_batches, public.chat_messages,
      public.chat_items, public.chat_item_messages from anon, authenticated;
  end if;
  if exists (select from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on table public.chat_sources, public.chat_uploads, public.chat_batches,
      public.chat_messages, public.chat_items, public.chat_item_messages to service_role;
    create policy chat_sources_service_role on public.chat_sources for all to service_role using (true) with check (true);
    create policy chat_uploads_service_role on public.chat_uploads for all to service_role using (true) with check (true);
    create policy chat_batches_service_role on public.chat_batches for all to service_role using (true) with check (true);
    create policy chat_messages_service_role on public.chat_messages for all to service_role using (true) with check (true);
    create policy chat_items_service_role on public.chat_items for all to service_role using (true) with check (true);
    create policy chat_item_messages_service_role on public.chat_item_messages for all to service_role using (true) with check (true);
    -- yui貓 自動貼便利貼：讀寫小組白板快照（只在同一個交易裡 select ... for update 再 update）。
    grant usage on schema pawprint_team to service_role;
    grant select, update on table pawprint_team.boards to service_role;
  end if;
end $$;

-- ---------------------------------------------------------------- Web 用的函式（都先驗證組員身分）

-- LINE 匯出檔上傳。p_messages = [{key, sent_at, speaker, body, kind, masked}]，已在 Web 解析並遮蔽。
-- 同一個檔案再傳一次：回傳上次的結果、repeated = true。新的匯出包含舊內容時，只新增沒看過的訊息。
create function pawprint_team.chat_upload_line(
  p_token text, p_team uuid, p_label text, p_file_sha text, p_messages jsonb
) returns table(upload_id uuid, source_id uuid, total integer, inserted integer, repeated boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_account uuid;
  v_source uuid;
  v_upload uuid;
  v_total integer;
  v_inserted integer;
begin
  select member_id into v_account from pawprint_team.team_for(p_token, p_team);
  if v_account is null then return; end if;
  if jsonb_typeof(p_messages) is distinct from 'array' or jsonb_array_length(p_messages) > 5000 then
    raise exception using errcode = '22023', message = 'Invalid chat export';
  end if;
  insert into public.chat_sources (team_id, kind, external_ref, label, created_by)
    values (p_team, 'line_upload', encode(sha256(convert_to(p_label, 'UTF8')), 'hex'), p_label, v_account)
    on conflict (team_id, kind, external_ref) do update set enabled = true
    returning id into v_source;
  select u.id, u.total, u.inserted into v_upload, v_total, v_inserted
    from public.chat_uploads u where u.source_id = v_source and u.file_sha256 = p_file_sha;
  if v_upload is not null then
    return query select v_upload, v_source, v_total, v_inserted, true;
    return;
  end if;
  -- 重傳同一個檔案不算次數；新檔案每小時每組最多 30 段（Web 會把整個檔案放在同一個交易裡）。
  if (select count(*) from public.chat_uploads u join public.chat_sources s on s.id = u.source_id
       where s.team_id = p_team and u.created_at > statement_timestamp() - interval '1 hour') >= 30 then
    raise exception using errcode = 'P4290', message = 'Chat upload limit reached';
  end if;
  v_total := jsonb_array_length(p_messages);
  insert into public.chat_uploads (source_id, uploaded_by, file_sha256, total, inserted)
    values (v_source, v_account, p_file_sha, v_total, 0) returning id into v_upload;
  with rows as (
    insert into public.chat_messages (source_id, external_key, upload_id, sent_at, speaker, body, kind, masked)
    select v_source, m.key, v_upload, m.sent_at, m.speaker, m.body, coalesce(m.kind, 'text'), coalesce(m.masked, '{}')
      from jsonb_to_recordset(p_messages) as m(key text, sent_at timestamptz, speaker text, body text, kind text, masked text[])
    on conflict (source_id, external_key) do nothing
    returning 1
  )
  select count(*) into v_inserted from rows;
  update public.chat_uploads set inserted = v_inserted where id = v_upload;
  return query select v_upload, v_source, v_total, v_inserted, false;
end
$$;

-- 收件匣列表。p_status = proposed | posted | dismissed。人工 📌 的排前面，再來是新的。
-- p_after = 上一頁最後一項的 id（游標）：用它完整的排序鍵（📌、建立時間、id）往後接，
-- 那一項之後被處理掉也不影響。
create function pawprint_team.chat_inbox(p_token text, p_team uuid, p_status text, p_limit integer, p_after uuid)
returns table(id uuid, kind text, title text, detail text, owners text[], due_date date, due_text text,
  meeting_at timestamp, confidence real, origin text, status text, auto_posted boolean, note_id text,
  decided_by_name text, decided_at timestamptz, created_at timestamptz,
  source_kind text, source_label text, message_count integer, first_sent_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.kind, i.title, i.detail, i.owners, i.due_date, i.due_text, i.meeting_at, i.confidence,
         i.origin, i.status, i.auto_posted, i.note_id, a.display_name, i.decided_at, i.created_at,
         s.kind, s.label,
         (select count(*)::integer from public.chat_item_messages im where im.item_id = i.id),
         (select min(m.sent_at) from public.chat_item_messages im join public.chat_messages m on m.id = im.message_id
           where im.item_id = i.id)
    from public.chat_items i
    join public.chat_sources s on s.id = i.source_id
    left join pawprint_team.accounts a on a.id = i.decided_by
   where i.team_id = p_team and i.status = p_status
     and exists (select 1 from pawprint_team.team_for(p_token, p_team))
     and (p_after is null or exists (
       select 1 from public.chat_items c where c.id = p_after and c.team_id = p_team
          and ((c.origin = 'pin')::int, c.created_at, i.id) > ((i.origin = 'pin')::int, i.created_at, c.id)))
   order by (i.origin = 'pin') desc, i.created_at desc, i.id
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- 單一項目（改內容時用），欄位同 chat_inbox。
create function pawprint_team.chat_item(p_token text, p_team uuid, p_item uuid)
returns table(id uuid, kind text, title text, detail text, owners text[], due_date date, due_text text,
  meeting_at timestamp, confidence real, origin text, status text, auto_posted boolean, note_id text,
  decided_by_name text, decided_at timestamptz, created_at timestamptz,
  source_kind text, source_label text, message_count integer, first_sent_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.kind, i.title, i.detail, i.owners, i.due_date, i.due_text, i.meeting_at, i.confidence,
         i.origin, i.status, i.auto_posted, i.note_id, a.display_name, i.decided_at, i.created_at,
         s.kind, s.label,
         (select count(*)::integer from public.chat_item_messages im where im.item_id = i.id),
         (select min(m.sent_at) from public.chat_item_messages im join public.chat_messages m on m.id = im.message_id
           where im.item_id = i.id)
    from public.chat_items i
    join public.chat_sources s on s.id = i.source_id
    left join pawprint_team.accounts a on a.id = i.decided_by
   where i.team_id = p_team and i.id = p_item
     and exists (select 1 from pawprint_team.team_for(p_token, p_team))
$$;

-- 「整理中」提示：還沒分類、正在分類、分類失敗的訊息數，以及各來源。
create function pawprint_team.chat_inbox_status(p_token text, p_team uuid)
returns table(source_id uuid, source_kind text, label text, enabled boolean, pending integer, running integer,
  failed integer, last_message_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.kind, s.label, s.enabled,
         (select count(*)::integer from public.chat_messages m where m.source_id = s.id and m.batch_id is null
            and (m.prefilter is null or m.prefilter = 'keep') and m.attempts < 3),
         (select count(*)::integer from public.chat_messages m join public.chat_batches b on b.id = m.batch_id
           where m.source_id = s.id and b.status = 'running'),
         (select count(*)::integer from public.chat_messages m where m.source_id = s.id and m.batch_id is null
            and m.attempts >= 3),
         (select max(m.sent_at) from public.chat_messages m where m.source_id = s.id)
    from public.chat_sources s
   where s.team_id = p_team and exists (select 1 from pawprint_team.team_for(p_token, p_team))
   order by s.created_at
$$;

-- 「看原文」：項目引用的訊息，加上前後各 3 則。
create function pawprint_team.chat_item_sources(p_token text, p_team uuid, p_item uuid)
returns table(message_id bigint, sent_at timestamptz, speaker text, body text, kind text, linked boolean,
  source_kind text, external_key text, guild_id text, channel_id text)
language sql stable security definer set search_path = '' as $$
  with item as (
    select i.id, i.source_id from public.chat_items i
     where i.id = p_item and i.team_id = p_team and exists (select 1 from pawprint_team.team_for(p_token, p_team))
  ), linked as (
    select m.id, m.sent_at from public.chat_item_messages im join public.chat_messages m on m.id = im.message_id
     where im.item_id = (select id from item)
  ), first as (
    select sent_at, id from linked order by sent_at, id limit 1
  ), last as (
    select sent_at, id from linked order by sent_at desc, id desc limit 1
  ), around as (
    select m.id from linked l join public.chat_messages m on m.id = l.id
    union
    select x.id from (select m.id from public.chat_messages m, first f
       where m.source_id = (select source_id from item) and (m.sent_at, m.id) < (f.sent_at, f.id)
       order by m.sent_at desc, m.id desc limit 3) x
    union
    select y.id from (select m.id from public.chat_messages m, last l
       where m.source_id = (select source_id from item) and (m.sent_at, m.id) > (l.sent_at, l.id)
       order by m.sent_at, m.id limit 3) y
  )
  select m.id, m.sent_at, m.speaker, m.body, m.kind, m.id in (select id from linked),
         s.kind, m.external_key, s.guild_id, case when s.kind = 'discord' then s.external_ref end
    from around a join public.chat_messages m on m.id = a.id join public.chat_sources s on s.id = m.source_id
   order by m.sent_at, m.id
$$;

-- 狀態轉換，鎖住那一列後才改；回傳改好的那列，不允許的轉換回傳空。
--   post    proposed → posted（Web 已在同一個交易裡把便利貼寫上白板，p_note 是便利貼 id）
--   unpost  posted   → proposed（撤銷：Web 在同一個交易裡把便利貼從白板拿掉）
--   dismiss proposed → dismissed
--   restore dismissed → proposed
create function pawprint_team.chat_decide(p_token text, p_team uuid, p_item uuid, p_action text, p_note text)
returns table(id uuid, status text, note_id text, previous_note_id text, kind text, title text, detail text, owners text[],
  due_date date, due_text text, meeting_at timestamp, source_kind text, source_label text, first_sent_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_account uuid;
  v_status text;
  v_note text;
begin
  select member_id into v_account from pawprint_team.team_for(p_token, p_team);
  if v_account is null then return; end if;
  select i.status, i.note_id into v_status, v_note from public.chat_items i where i.id = p_item and i.team_id = p_team for update;
  if v_status is null then return; end if;
  if p_action = 'post' and v_status = 'proposed' and p_note is not null then
    update public.chat_items i set status = 'posted', note_id = p_note, auto_posted = false,
      decided_by = v_account, decided_at = statement_timestamp() where i.id = p_item;
  elsif p_action = 'unpost' and v_status = 'posted' then
    update public.chat_items i set status = 'proposed', note_id = null, auto_posted = false,
      decided_by = v_account, decided_at = statement_timestamp() where i.id = p_item;
  elsif p_action = 'dismiss' and v_status = 'proposed' then
    update public.chat_items i set status = 'dismissed',
      decided_by = v_account, decided_at = statement_timestamp() where i.id = p_item;
  elsif p_action = 'restore' and v_status = 'dismissed' then
    update public.chat_items i set status = 'proposed',
      decided_by = v_account, decided_at = statement_timestamp() where i.id = p_item;
  else
    return;
  end if;
  return query
    select i.id, i.status, i.note_id, v_note, i.kind, i.title, i.detail, i.owners, i.due_date, i.due_text, i.meeting_at,
           s.kind, s.label,
           (select min(m.sent_at) from public.chat_item_messages im join public.chat_messages m on m.id = im.message_id
             where im.item_id = i.id)
      from public.chat_items i join public.chat_sources s on s.id = i.source_id where i.id = p_item;
end
$$;

-- 組員改 AI 寫的標題、細節或類型（例如把「問題」改成「任務」）。
create function pawprint_team.chat_edit(p_token text, p_team uuid, p_item uuid, p_kind text, p_title text, p_detail text)
returns boolean language sql security definer set search_path = '' as $$
  with changed as (
    update public.chat_items i set kind = p_kind, title = p_title, detail = p_detail
     where i.id = p_item and i.team_id = p_team and exists (select 1 from pawprint_team.team_for(p_token, p_team))
     returning 1
  )
  select exists (select 1 from changed)
$$;

-- 小組 owner 開關一個已用 /link-team 綁定的 Discord 頻道當來源。新開的頻道從 3 天前開始讀。
create function pawprint_team.chat_set_discord_source(p_token text, p_team uuid, p_channel text, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_account uuid;
  v_guild text;
begin
  select member_id into v_account from pawprint_team.team_for(p_token, p_team) where role = 'owner';
  if v_account is null then return false; end if;
  -- 關掉一定可以（頻道已解除綁定也一樣）；打開需要頻道現在綁在這一組。
  if not p_enabled then
    update public.chat_sources set enabled = false
     where team_id = p_team and kind = 'discord' and external_ref = p_channel;
    return found;
  end if;
  select l.guild_id into v_guild from public.team_discord_links l where l.team_id = p_team and l.channel_id = p_channel;
  if v_guild is null then return false; end if;
  insert into public.chat_sources (team_id, kind, external_ref, guild_id, label, enabled, created_by)
    values (p_team, 'discord', p_channel, v_guild, 'Discord', p_enabled, v_account)
    on conflict (team_id, kind, external_ref) do update set enabled = excluded.enabled;
  return true;
end
$$;

-- /unlink-team（或頻道改綁到別組）時，舊那一組的這個頻道來源一起關掉，不再讀取。
create function public.chat_disable_unlinked_source() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' or new.team_id is distinct from old.team_id or new.channel_id is distinct from old.channel_id then
    update public.chat_sources set enabled = false
     where team_id = old.team_id and kind = 'discord' and external_ref = old.channel_id;
  end if;
  return null;
end
$$;
revoke all on function public.chat_disable_unlinked_source() from public;
create trigger team_discord_links_chat_source after update or delete on public.team_discord_links
  for each row execute function public.chat_disable_unlinked_source();

-- 已綁定的 Discord 頻道，和它們有沒有開成收件匣來源。label：bot 讀過之後記下的「#頻道名稱」，還沒讀過是 null。
create function pawprint_team.chat_discord_channels(p_token text, p_team uuid)
returns table(channel_id text, guild_id text, enabled boolean, label text)
language sql stable security definer set search_path = '' as $$
  select l.channel_id, l.guild_id, coalesce(s.enabled, false), nullif(s.label, 'Discord')
    from public.team_discord_links l
    left join public.chat_sources s on s.team_id = l.team_id and s.kind = 'discord' and s.external_ref = l.channel_id
   where l.team_id = p_team and exists (select 1 from pawprint_team.team_for(p_token, p_team))
   order by l.linked_at
$$;

-- 分類失敗（試過 3 次）的訊息重新排隊。
create function pawprint_team.chat_retry(p_token text, p_team uuid, p_source uuid)
returns integer language sql security definer set search_path = '' as $$
  with changed as (
    update public.chat_messages m set attempts = 0, retry_after = null
     where m.source_id = p_source and m.batch_id is null and m.attempts >= 3
       and exists (select 1 from public.chat_sources s where s.id = p_source and s.team_id = p_team)
       and exists (select 1 from pawprint_team.team_for(p_token, p_team))
     returning 1
  )
  select count(*)::integer from changed
$$;

revoke all on function pawprint_team.chat_upload_line(text,uuid,text,text,jsonb),
  pawprint_team.chat_inbox(text,uuid,text,integer,uuid), pawprint_team.chat_item(text,uuid,uuid),
  pawprint_team.chat_inbox_status(text,uuid),
  pawprint_team.chat_item_sources(text,uuid,uuid), pawprint_team.chat_decide(text,uuid,uuid,text,text),
  pawprint_team.chat_edit(text,uuid,uuid,text,text,text), pawprint_team.chat_set_discord_source(text,uuid,text,boolean),
  pawprint_team.chat_discord_channels(text,uuid), pawprint_team.chat_retry(text,uuid,uuid) from public;
grant execute on function pawprint_team.chat_upload_line(text,uuid,text,text,jsonb),
  pawprint_team.chat_inbox(text,uuid,text,integer,uuid), pawprint_team.chat_item(text,uuid,uuid),
  pawprint_team.chat_inbox_status(text,uuid),
  pawprint_team.chat_item_sources(text,uuid,uuid), pawprint_team.chat_decide(text,uuid,uuid,text,text),
  pawprint_team.chat_edit(text,uuid,uuid,text,text,text), pawprint_team.chat_set_discord_source(text,uuid,text,boolean),
  pawprint_team.chat_discord_channels(text,uuid), pawprint_team.chat_retry(text,uuid,uuid) to hub_pawprint_web;
