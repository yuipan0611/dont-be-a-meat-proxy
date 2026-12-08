import { createHubDb } from '../../../client/hub-db.mjs';
import { AccountError } from '../auth/store.mjs';

export const platformActor = member => `${member.provider}:${member.subject}`;
const unconfirmed = () => new AccountError(503, 'Mail 尚未確認保存。請重試這次操作。');
const conflict = message => new AccountError(409, message);
const changed = '這個任務已有待送出的操作。請重試原本的操作。';

export function createProjectStore({ pool, groupId, guildId }) {
  const { tx, scope, audit } = createHubDb({ pool, groupId });
  const taskColumns = 'id, title, body, status, assignee_id, created_by, issue_url, original_mail_id, mail_id, assignment_mail_id, assignment_at, created_at, updated_at';
  const q = (sql, args, client = pool) => client.query(sql, args);
  const one = async (sql, args, client) => (await q(sql, args, client)).rows[0];
  const log = (c, member, action, requestId, details) => audit({
    actorType: 'member', actorId: platformActor(member), action: 'web.' + action, requestId, details,
  }, c);
  const projectLock = (c, id) => q('select pg_advisory_xact_lock(hashtextextended($1, 11))', [groupId + ':' + id], c);
  const readOperation = (c, operation, lock = false) => one(
    `select * from project_management.task_changes where group_id = ${scope} and id = $1${lock ? ' for update' : ''}`, [operation], c);
  const readTask = (c, id) => one(
    `select ${taskColumns} from project_management.tasks where group_id = ${scope} and id = $1`, [id], c);
  const roster = (c, memberId) => q(`select distinct agent from public.devices d
    join public.members m on m.id=d.member_id and m.group_id=d.group_id and m.status='active'
    cross join lateral unnest(d.allowed_agents) as a(agent)
    where d.group_id=${scope} and d.status='active' and ($1::uuid is null or m.id=$1)
    order by agent limit 50`, [memberId], c).then(r => r.rows.map(x => x.agent));

  async function active(c, member) {
    if (!await one(`select member_id from public.member_logins
        where group_id=${scope} and member_id=$1 and identity_id=$2 and provider=$3`,
      [member.member_id, member.identity_id, member.provider], c)) {
      throw new AccountError(401, '成員資格已變更，請重新登入。');
    }
  }

  async function enqueue(c, { memberIds, mailId, recipient, label, subject, sender, summary, timestamp }) {
    await q(`insert into public.discord_notifications (group_id, member_id, mail_id,
        recipient_agent, label, sender, subject, summary, mail_created_at, state)
      select m.group_id, m.id, $2, $3, $4, $5, $6, left($7, 200), $8, 'pending'
      from public.members m where m.group_id=${scope} and m.id=any($1::uuid[]) and m.status='active'
        and exists (select from public.discord_links l
          left join project_management.discord_preferences p on p.member_id=l.member_id and p.group_id=m.group_id
          where l.member_id=m.id and l.guild_id=$9 and l.status='active' and coalesce(p.enabled,true))
      on conflict (member_id,mail_id) do nothing`,
    [memberIds, mailId, recipient, label, sender, subject, summary, timestamp, guildId], c);
  }

  return {
    members: () => q(`select id, display_name from public.members where group_id=${scope} and status='active'
      order by display_name, id`).then(r => r.rows),

    tasks: ({ status = null, assignee = null } = {}) => q(`select ${taskColumns} from project_management.tasks
      where group_id=${scope} and ($1::text is null or status=$1)
        and ($2::uuid is null or assignee_id=$2)
      order by updated_at desc, id limit 150`, [status, assignee]).then(r => r.rows),

    async pendingTasks(member) {
      return (await q(`select id, change->>'title' as title, issue_state
        from project_management.task_changes where group_id=${scope} and member_id=$1 and mail_id is null
        order by created_at desc limit 60`, [member.member_id])).rows;
    },

    async operation(member, id) {
      const pending = await readOperation(pool, id);
      if (!pending || pending.member_id !== member.member_id) throw new AccountError(404, '找不到這次操作。');
      return pending;
    },

    async recentTaskActivity(member) {
      return (await q(`select c.mail_id::text as id, c.change->>'title' as subject, m.display_name as author,
        c.created_at as "createdAt", 'task' as kind from project_management.task_changes c
        join public.members m on m.group_id=c.group_id and m.id=c.member_id
        where c.group_id=${scope} and c.member_id<>$1 and c.mail_id is not null
        order by c.created_at desc limit 12`, [member.member_id])).rows;
    },

    async importTask(item) {
      await q(`insert into project_management.tasks (group_id, id, title, body, status, issue_url, original_mail_id, mail_id, created_at, updated_at)
        values (${scope}, md5(${scope} || ':mail:' || $1::text)::uuid, $2, $3, 'todo', $4, $1::bigint, $1::bigint, $5, $5)
        on conflict (group_id,original_mail_id) do nothing`,
      [item.id, item.subject, item.text, item.issueUrl, item.createdAt]);
    },

    async stageTask(member, id, operation, input, fallbackAgent) {
      return tx(async c => {
        await active(c, member);
        await projectLock(c, id);
        const previous = await readOperation(c, operation);
        if (previous) {
          if (previous.member_id !== member.member_id || previous.task_id !== id ||
            JSON.stringify(Object.entries(previous.change.input).sort()) !== JSON.stringify(Object.entries(input).sort())) {
            throw conflict('此操作編號已使用。請重新載入頁面。');
          }
          return previous;
        }

        const task = await readTask(c, id);
        if (input.create ? task : !task) throw new AccountError(input.create ? 409 : 404, '找不到可接受此操作的任務。');
        if (input.expectedMail && input.expectedMail !== task?.mail_id) {
          throw conflict('此任務已更新，請重新載入頁面。');
        }
        const pending = await one(`select id from project_management.task_changes
          where group_id=${scope} and task_id=$1 and mail_id is null`, [id], c);
        if (pending) throw conflict(changed);

        let assignee = task?.assignee_id ?? null;
        if (Object.hasOwn(input, 'assignee')) assignee = input.assignee;
        if (input.claim) {
          if (assignee && assignee !== member.member_id) throw conflict('此任務已有指派對象。');
          assignee = member.member_id;
        }
        const assigned = assignee ? await one(`select display_name from public.members
          where group_id=${scope} and id=$1 and status='active'`, [assignee], c) : null;
        if (assignee && !assigned) throw new AccountError(404, '找不到該組員。請重新選擇指派對象。');
        const to = await roster(c, assignee);
        if (!to.length && assignee) to.push(...await roster(c, null));
        if (!to.length && fallbackAgent) to.push(fallbackAgent);
        if (!to.length) throw new AccountError(503, '目前沒有可收信的 agent。');

        const change = {
          input, to, assignee, assigneeName: assigned?.display_name ?? null,
          assignmentChanged: Boolean(assignee && assignee !== task?.assignee_id),
          status: input.status ?? task?.status ?? 'todo',
          title: input.title ?? task.title, body: input.body ?? task.body,
        };
        return one(`insert into project_management.task_changes (group_id,id,task_id,member_id,actor_id,change,issue_state,issue_url)
          values (${scope},$1,$2,$3,$4,$5,$6,$7) returning *`,
        [operation, id, member.member_id, platformActor(member), change, input.github ? 'pending' : 'none', task?.issue_url ?? null], c);
      });
    },

    async claimIssue(operation, member) {
      return tx(async c => {
        await active(c, member);
        const { rowCount } = await q(`update project_management.task_changes set issue_state='creating'
          where group_id=${scope} and id=$1 and issue_state='pending' and member_id=$2`, [operation, member.member_id], c);
        if (!rowCount) throw conflict('GitHub Issue 正在建立或結果待查。請保留此頁並聯絡組長核對。');
      });
    },

    async settleIssue(operation, member, url) {
      await q(`update project_management.task_changes set issue_state=$2,issue_url=$3
        where group_id=${scope} and id=$1 and issue_state='creating' and member_id=$4`,
      [operation, url ? 'created' : 'pending', url, member.member_id]);
    },

    async completeTask(member, operation, send) {
      return tx(async c => {
        await active(c, member);
        const pending = await readOperation(c, operation, true);
        if (!pending || pending.member_id !== member.member_id) throw new AccountError(404, '找不到這次操作。');
        if (pending.mail_id) return readTask(c, pending.task_id);
        if (['pending','creating'].includes(pending.issue_state)) throw conflict('尚未收到 Issue 建立結果。');
        const receipt = await send(pending);
        if (!Number.isSafeInteger(receipt?.messageId) || receipt.messageId < 1) throw unconfirmed();
        const id = receipt.messageId;
        const timestamp = validTimestamp(receipt.createdTs);
        const { input, title, body, status, assignee, assignmentChanged, to } = pending.change;
        const task = await one(`insert into project_management.tasks
          (group_id,id,title,body,assignee_id,status,created_by,issue_url,original_mail_id,mail_id,
            assignment_mail_id,assignment_at,created_at,updated_at)
          values (${scope},$1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$11)
          on conflict (group_id,id) do update set assignee_id=excluded.assignee_id, status=excluded.status,
            mail_id=excluded.mail_id, updated_at=excluded.updated_at,
            assignment_mail_id=case when tasks.assignee_id=excluded.assignee_id
              then tasks.assignment_mail_id else excluded.assignment_mail_id end,
            assignment_at=case when tasks.assignee_id=excluded.assignee_id
              then tasks.assignment_at else excluded.assignment_at end
          returning ${taskColumns}`,
        [pending.task_id, title, body, assignee, status, member.member_id, pending.issue_url, id,
          assignmentChanged ? id : null, assignmentChanged ? timestamp : null, timestamp], c);
        await q(`update project_management.task_changes set mail_id=$2 where group_id=${scope} and id=$1`, [operation, id], c);
        if (assignmentChanged) await enqueue(c, { memberIds: [assignee], mailId: id, recipient: to[0],
          label: '任務', subject: title, sender: 'nekonode', summary: title, timestamp });
        await log(c, member, input.create ? 'task.created' : 'task.updated', operation, { taskId: pending.task_id, mailId: id });
        return task;
      });
    },

    async draftRecipients(memberId) {
      return roster(pool, memberId);
    },

    async importDecision(item, actor) {
      return tx(async c => {
        const draft = await one(`insert into public.decisions
          (group_id,draft_mail_id,draft_id,author_agent,subject,summary,text,created_at)
          values (${scope},$1,$2,$3,$4,$5,$6,$7)
          on conflict (group_id,draft_mail_id) do nothing returning draft_mail_id`,
        [item.id, `dec_${item.id}`, item.author, item.subject, item.summary, item.text, item.createdAt], c);
        if (actor) {
          await active(c, actor.member);
          if (draft) await log(c, actor.member, 'decision.drafted', actor.operation, { mailId: item.id });
        }
        if (draft) {
          const { rows } = await q(`select id from public.members where group_id=${scope} and status='active' and role='owner'`, [], c);
          await enqueue(c, { memberIds: rows.map(r => r.id), mailId: item.id, recipient: item.author,
            label: '決策草稿', subject: item.subject, sender: item.author, summary: item.summary, timestamp: item.createdAt });
        }
      });
    },

    readNotifications: (member, keys) => q(`select notification_key from project_management.notification_reads
      where group_id=${scope} and member_id=$1 and notification_key=any($2::text[])`,
    [member.member_id, keys]).then(r => new Set(r.rows.map(x => x.notification_key))),

    async auditAssistant(member, result) {
      await log(pool, member, 'status', null, { kind: result.kind, citations: result.citations ?? [] });
    },

    async markRead(member, key) {
      await tx(async c => {
        await active(c, member);
        const result = await q(`insert into project_management.notification_reads (group_id,member_id,notification_key)
          values (${scope},$1,$2) on conflict do nothing`, [member.member_id, key], c);
        if (result.rowCount) await log(c, member, 'notification.read', null, { key });
      });
    },

    async notificationPreference(member, c = pool) {
      const row = await one(`select coalesce(p.enabled,true) as enabled
        from public.discord_links l left join project_management.discord_preferences p
        on p.group_id=${scope} and p.member_id=l.member_id
        where l.member_id=$1 and l.guild_id=$2 and l.status='active'`, [member.member_id, guildId], c);
      return { linked: Boolean(row), enabled: row?.enabled ?? false };
    },

    async setDiscordPreference(member, enabled) {
      await tx(async c => {
        await active(c, member);
        await q('select pg_advisory_xact_lock(hashtextextended($1::text, 10))', [member.member_id], c);
        if (enabled && !(await this.notificationPreference(member, c)).linked) throw conflict('請先在帳號設定綁定 Discord。');
        await q(`insert into project_management.discord_preferences (group_id,member_id,enabled) values (${scope},$1,$2)
          on conflict (group_id,member_id) do update set enabled=excluded.enabled`, [member.member_id, enabled], c);
        await log(c, member, 'settings.discord_dm', null, { enabled });
      });
    },

  };
}

function validTimestamp(value) {
  return value && Number.isFinite(Date.parse(value)) ? value : new Date().toISOString();
}
