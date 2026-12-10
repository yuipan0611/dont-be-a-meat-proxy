import { createHash } from 'node:crypto';
import { detectSecrets } from '../../../client/mail-client.mjs';
import { AccountError } from '../auth/store.mjs';
import { mailId, uuid } from '../pm/service.mjs';

const platforms = { macos: 'Mac', windows: 'Windows', linux: 'Linux' };
const cats = ['original', 'black', 'white', 'blue', 'orange-tabby', 'tuxedo', 'calico', 'tortoiseshell', 'colorpoint'];
const systemAgents = new Set(['HubBot', 'HubClock', 'MemoryBridge', 'NavyOrchid', 'HubGuide']);
const kinds = new Set(['handoff', 'help', 'task', 'decision']);
const agentName = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const catFor = memberId => cats[Number.parseInt(hash(memberId).slice(0, 8), 16) % cats.length];

function chatError(status, code, message) {
  return Object.assign(new AccountError(status, message), { code });
}

const unknownPeer = () => chatError(404, 'unknown_peer', '找不到聊天對象，請重新開啟聊天清單。');
const secret = () => chatError(400, 'secret', '訊息裡好像有密碼或金鑰，為了安全沒有送出。請刪掉那段再送。');
const unavailable = () => chatError(503, 'retryable', '目前還無法確認訊息已送達。請點這則訊息重試。');

function peerView(member, device) {
  const { agent, member_id, display_name, platform } = device;
  const mine = member_id === member.member_id;
  const name = mine ? '我的 ' + platforms[platform] : display_name + ' 的 ' + platforms[platform];
  return { peer: agent, name, subtitle: agent, cat: catFor(member_id), mine };
}

// Only the conversation's own recipient counts: a message sent to several peers is not
// "read" in Bob's thread because Carol acknowledged it.
function statusFor(receipt, peer) {
  const direct = receipt?.recipients.filter(r => r.kind === 'to' && r.recipient === peer && r.acknowledged === true) ?? [];
  const readAt = direct.map(r => r.acknowledged_at).filter(Boolean).sort()[0] ?? null;
  return { status: direct.length ? 'read' : 'delivered', readAt };
}

export function createChat({ groupId, pool, data, writer }) {
  function requireGroup(member) {
    if (member?.group_id !== groupId || !member.member_id) {
      throw new AccountError(403, '此聊天頁只供登入的組別使用。');
    }
  }

  async function scope(member) {
    const { rows } = await pool.query(`select a.agent, m.id as member_id, m.display_name, d.platform
      from public.devices d
      join public.members m on m.id = d.member_id and m.group_id = d.group_id and m.status = 'active'
      cross join lateral unnest(d.allowed_agents) as a(agent)
      where d.group_id = $1 and d.status = 'active'
      order by a.agent, d.issued_at desc, d.token_id`, [groupId]);
    const peers = new Map();
    const ambiguous = new Set();
    for (const row of rows) {
      if (systemAgents.has(row.agent) || row.agent === writer.agentName ||
          !agentName.test(row.agent) || !Object.hasOwn(platforms, row.platform)) continue;
      const previous = peers.get(row.agent);
      if (previous && previous.member_id !== row.member_id) ambiguous.add(row.agent);
      if (!previous) peers.set(row.agent, row);
    }
    for (const agent of ambiguous) peers.delete(agent);
    return {
      peers,
      own: new Set([...peers.values()].filter(d => d.member_id === member.member_id).map(d => d.agent)),
      sender: hash(JSON.stringify([groupId, member.member_id])),
    };
  }

  function webMessage(item) {
    return item.author === writer.agentName && item.chatSender !== null;
  }

  async function* exchanges(context, onlyPeer) {
    const { own, peers, sender } = context;
    const relevant = agent => onlyPeer ? agent === onlyPeer : peers.has(agent);
    const seen = new Set();
    for await (const page of data.chatPages(groupId)) {
      for (const item of page) {
        const kind = item.kind === 'legacy' ? item.topic : item.kind;
        if (!kinds.has(kind) || seen.has(item.id)) continue;
        seen.add(item.id);
        const from = item.author;
        const web = webMessage(item);
        if (relevant(from)) {
          const addressedToMe = item.to.some(recipient => recipient !== from && own.has(recipient));
          let webReply = false;
          if (!addressedToMe && item.to.includes(writer.agentName) && uuid.test(item.threadId ?? '')) {
            const root = await data.chatRoot(groupId, item.threadId, writer.agentName);
            webReply = root && Number(root.id) < Number(item.id) && webMessage(root) &&
              root.chatSender === sender && root.to.includes(from);
          }
          if (addressedToMe || webReply) yield { item, peer: from, mine: false, kind };
        }
        if ((web && item.chatSender === sender) || own.has(from)) {
          for (const peer of new Set(item.to)) {
            if (peer !== from && relevant(peer)) yield { item, peer, mine: true, kind: web ? 'chat' : kind };
          }
        }
      }
    }
  }

  return {
    async conversations(member) {
      requireGroup(member);
      const context = await scope(member);
      const { peers } = context;
      const latest = new Map();
      if (peers.size) {
        for await (const entry of exchanges(context)) {
          if (!latest.has(entry.peer)) latest.set(entry.peer, entry);
          if (latest.size === peers.size) break;
        }
      }
      const receipts = await data.receipts([...latest.values()].filter(e => e.mine).map(e => e.item.id));
      return {
        me: { name: member.display_name, cat: catFor(member.member_id) },
        conversations: [...new Set([...latest.keys(), ...peers.keys()])].map(peer => {
          const entry = latest.get(peer);
          return { ...peerView(member, peers.get(peer)),
            lastText: entry?.item.text ?? null, lastAt: entry?.item.createdAt ?? null,
            lastMine: entry?.mine ?? false,
            lastStatus: entry?.mine ? statusFor(receipts.get(entry.item.id), peer).status : null,
            latestId: entry?.item.id ?? null };
        }),
      };
    },

    async thread(member, peer) {
      requireGroup(member);
      const context = await scope(member);
      if (!context.peers.has(peer)) throw unknownPeer();
      const entries = [];
      for await (const entry of exchanges(context, peer)) {
        entries.push(entry);
        if (entries.length === 100) break;
      }
      entries.reverse();
      const receipts = await data.receipts(entries.filter(e => e.mine).map(e => e.item.id));
      return { peer: peerView(member, context.peers.get(peer)), messages: entries.map(({ item, mine, kind }) => {
        const device = context.peers.get(item.author);
        const author = device ? peerView(member, device) : { name: member.display_name, cat: catFor(member.member_id) };
        const delivery = mine ? statusFor(receipts.get(item.id), peer) : { status: null, readAt: null };
        return { id: item.id, at: item.createdAt, mine, authorName: author.name, cat: author.cat,
          kind, text: item.text, ...delivery };
      }) };
    },

    async send(member, form) {
      requireGroup(member);
      const peer = form.get('peer');
      const text = form.get('text') ?? '';
      const clientEventId = form.get('client_id') ?? '';
      if (!text.trim()) throw chatError(400, 'empty', '請先輸入訊息再送出。');
      const chars = [...text];
      if (chars.length > 2000) throw chatError(400, 'too_long', '訊息最多 2000 字。請縮短或分成幾則送出。');
      if (text.includes('\0')) throw chatError(400, 'invalid_text', '訊息含有無法送出的字元。請重新輸入再送。');
      if (detectSecrets(text).length) throw secret();
      if (!uuid.test(clientEventId)) throw chatError(400, 'invalid_client_id', '這次的送出編號無效。請重新載入聊天頁再送。');
      const { peers, sender } = await scope(member);
      if (!peers.has(peer)) throw unknownPeer();

      const name = member.display_name;
      const item = {
        kind: 'help', intent: 'question', to: [peer], clientEventId, sourceSession: 'web-chat:' + sender,
        subject: `💬 ${name}：${chars.slice(0, 30).join('')}`,
        summary: `${name} 從 nekonode 聊天傳來：${chars.slice(0, 120).join('')}`, text,
      };
      let saved;
      try {
        saved = await writer.sendItem(item);
      } catch (error) {
        const flaggedByValidator = error.reason === 'rpc_error' && error.details?.code === -32007 &&
          Array.isArray(error.details.data?.categories);
        if (error.reason === 'secret' || flaggedByValidator) throw secret();
        if (error.reason === 'recipient_not_found') throw unknownPeer();
        if (error.reason === 'idempotency_conflict') {
          throw chatError(409, 'conflict', '這次的送出編號已用於另一則訊息。請把內容當成新訊息送出。');
        }
        throw unavailable();
      }
      const id = String(saved?.messageId);
      if (!mailId.test(id) || !Number.isSafeInteger(Number(id)) || !Number.isFinite(Date.parse(saved?.createdTs))) {
        throw unavailable();
      }
      data.invalidateChat();
      return { message: { id, at: saved.createdTs, mine: true, authorName: name,
        cat: catFor(member.member_id), kind: 'chat', text, status: 'delivered', readAt: null } };
    },
  };
}
