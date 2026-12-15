import { useMemo, useRef, useState, type FormEvent } from 'react';
import type { LaidCommit } from '../git/lanes.ts';
import { newOpId, type HubItem } from './hub.ts';
import type { HubBoard } from './useHubBoard.ts';

const kindLabel: Record<string, string> = { note: '便貼', section: '分區', commit: '提交', design: '設計版本' };
const titleOf = (item: HubItem, english = false) => item.text.trim().split(/\r?\n/, 1)[0] || item.sha?.slice(0, 8) || (english ? 'Untitled' : '未命名');

export function BoardOutline({ items, commits, onPick, onPickCommit, close, english = false }: {
  items: HubItem[];
  commits: LaidCommit[];
  onPick: (item: HubItem) => void;
  onPickCommit: (commit: LaidCommit) => void;
  close: () => void;
  english?: boolean;
}) {
  const [query, setQuery] = useState('');
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/^#(?=.)/, ''));
  const sorted = useMemo(() => [...items].sort((a, b) => a.y - b.y || a.x - b.x), [items]);
  const matches = (fields: Array<string | undefined>) => {
    const text = fields.join(' ').toLowerCase();
    return terms.every((word) => text.includes(word));
  };
  const found = sorted.filter((item) => matches([item.text, item.sha, item.pinSha, ...item.tags]));
  const foundCommits = terms.length ? commits.filter((commit) => matches([commit.hash, commit.subject, commit.author, ...commit.refs])) : [];

  const total = found.length + foundCommits.length;
  return (
    <aside className="float-card board-details" aria-label={english ? 'Board outline' : '白板大綱'} onPointerDown={(e) => e.stopPropagation()}>
      <div className="board-details-head">
        <strong>{english ? 'Board outline' : '白板大綱'}</strong>
        <button className="btn btn-ghost btn-sm" onClick={close}>{english ? 'Close' : '關閉'}</button>
      </div>
      <input type="search" autoFocus placeholder={english ? 'Search notes' : '文字、標籤或 SHA'} aria-label={english ? 'Search board' : '搜尋白板'} value={query} onChange={(e) => setQuery(e.target.value)} />
      <span className="muted" role="status">{total} {english ? (total === 1 ? 'result' : 'results') : '筆結果'}</span>
      <ul className="board-details-list">
        {found.map((item) => <li key={item.id}>
          <button className="btn btn-ghost" onClick={() => onPick(item)}><small>{english ? 'Sticky note' : kindLabel[item.type]}</small>{titleOf(item, english)}</button>
        </li>)}
        {foundCommits.map((commit) => <li key={commit.hash}>
          <button className="btn btn-ghost" onClick={() => onPickCommit(commit)}><small>{commit.hash.slice(0, 8)}</small>{commit.subject}</button>
        </li>)}
      </ul>
    </aside>
  );
}

export function BoardDiscussion({ item, board, close }: { item: HubItem; board: HubBoard; close: () => void }) {
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const replies = item.replies ?? [];

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!body.trim() || sending) return;
    if (attempt.current?.body !== body) attempt.current = { body, id: newOpId() };
    setSending(true);
    if (await board.send('reply', { id: item.id, body }, '討論回覆', attempt.current.id)) {
      attempt.current = null;
      setBody('');
    }
    setSending(false);
  }

  return (
    <aside className="float-card board-details" aria-label="物件討論" onPointerDown={(e) => e.stopPropagation()}>
      <div className="board-details-head">
        <strong>討論</strong>
        <button className="btn btn-ghost btn-sm" onClick={close}>關閉</button>
      </div>
      <p>{titleOf(item)}</p>
      {replies.length > 0 && <ul className="board-details-list board-replies" aria-label="討論回覆">
        {replies.map((reply) => <li key={reply.id}>
          <strong>{reply.authorName || reply.authorId}</strong>
          <p>{reply.body}</p>
          <time className="muted" dateTime={reply.createdAt}>{new Date(reply.createdAt).toLocaleString('zh-TW')}</time>
        </li>)}
      </ul>}
      <form onSubmit={submit} className="board-reply-form">
        <label htmlFor="board-reply-body">新增回覆</label>
        <textarea id="board-reply-body" value={body} onChange={(e) => setBody(e.target.value)} required maxLength={16384} readOnly={sending} />
        <button className="btn btn-sm" disabled={sending || !body.trim()}>{sending ? '送出中…' : '送出回覆'}</button>
      </form>
    </aside>
  );
}
