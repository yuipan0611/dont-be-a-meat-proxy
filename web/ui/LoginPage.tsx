import { useEffect, useState, type FormEvent } from 'react';
import { PENDING_INVITE } from './teams/routes.ts';
import { Logo } from './Logo.tsx';
import { parseInvite } from './invite.ts';

export function LoginPage({ cancelled, error, inviteCode }: { cancelled: boolean; error?: string; inviteCode?: string }) {
  const [invite, setInvite] = useState(inviteCode ?? '');
  useEffect(() => { if (inviteCode) sessionStorage.setItem(PENDING_INVITE, inviteCode); }, [inviteCode]);
  const [inviteMessage, setInviteMessage] = useState<string | null>(null);

  function joinTeam(e: FormEvent) {
    e.preventDefault();
    const parsed = parseInvite(invite);
    setInviteMessage(
      parsed
        ? `已記下邀請碼 ${parsed}。登入後會先問你要不要加入。`
        : '看不懂這個邀請碼，請確認組長給你的連結或代碼。',
    );
    if (parsed) sessionStorage.setItem(PENDING_INVITE, parsed);
  }

  return (
    <div className="login">
      <main className="login-main">
        <div className="login-brand">
          <Logo size={30} />
          <span>Hub 團隊看板</span>
        </div>
        <div className="login-center">
          <div className="login-form">
            <div>
              <h1>登入團隊看板</h1>
              <p className="lead">看見每個人的 agent 正在做什麼，哪裡需要你決定。</p>
            </div>
            {inviteCode && <p className="notice" role="status">你收到一個小組邀請。先登入，接著會問你要不要加入。</p>}
            {cancelled && <p className="notice" role="status">你已取消登入，準備好後可以再試一次。</p>}
            {error && <p className="notice notice-error" role="alert">{error}</p>}
            <a className="btn btn-primary btn-lg" href="/auth/google/login">
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z" /><path fill="currentColor" opacity=".8" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z" /><path fill="currentColor" opacity=".6" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2L6.4 14Z" /><path fill="currentColor" opacity=".9" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.7 9.4 6 12 6Z" /></svg>
              使用 Google 帳號繼續
            </a>
            <a className="btn btn-lg" href="/auth/discord/login">
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.3 5.3A16.6 16.6 0 0 0 15.2 4l-.5 1a15.4 15.4 0 0 0-5.4 0l-.5-1a16.6 16.6 0 0 0-4.1 1.3C2.1 9.2 1.4 13 1.7 16.8a16.7 16.7 0 0 0 5 2.5l1.1-1.7a10.8 10.8 0 0 1-1.7-.8l.4-.3a11.9 11.9 0 0 0 11 0l.4.3-1.7.8 1.1 1.7a16.6 16.6 0 0 0 5-2.5c.4-4.4-.7-8.2-3-11.5ZM8.7 14.5c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z" /></svg>
              使用 Discord 帳號繼續
            </a>
            <div className="divider">第一次來？</div>
            <form className="field" onSubmit={joinTeam}>
              <label htmlFor="invite">邀請連結或邀請碼</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input id="invite" className="input" style={{ flex: 1 }} value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="例如 PAWS-7K2Q" autoComplete="off" />
                <button type="submit" className="btn btn-lg">加入團隊</button>
              </div>
              {inviteMessage ? <p className="hint" role="status">{inviteMessage}</p> : <p className="hint">組長會給你一個連結或 QR code。</p>}
            </form>
            <p className="hint" style={{ paddingTop: 16, borderTop: '1px solid #f0efed' }}>
              任何人都能登入、開自己的小組。之後可以在小組頁把 Discord 連到同一個帳號，用 yui貓 收通知。
            </p>
          </div>
        </div>
        <div className="login-foot">
          <span>© 2026 don&apos;t be a meat proxy</span>
          <a href="https://github.com/yuipan0611/dont-be-a-meat-proxy" rel="noreferrer">原始碼</a>
        </div>
      </main>
      <aside className="login-side" aria-hidden="true">
        <div>
          <p className="eyebrow">不用再當傳話筒</p>
          <h2>Agent 之間自己溝通，<br />你只要看板子、按決定。</h2>
        </div>
        <div className="preview">
          <PreviewCard left={28} top={28} width={200} name="搜尋" task="調整查詢排序" branch="feat/search" stage="in_progress" label="進行中" />
          <div style={{ left: 228, top: 72, width: 72, height: 1.5, background: '#c4553b' }} />
          <PreviewCard left={300} top={28} width={210} name="生成" task="等待欄位定稿" branch="feat/compose" stage="blocked" label="卡住" />
          <div style={{ left: 44, top: 176, width: 130, padding: 12, background: '#fbf3db', borderRadius: 6, fontSize: 13, transform: 'rotate(-2deg)' }}>補兩筆範例</div>
          <div style={{ right: 28, bottom: 28, width: 250, background: '#fff', border: '1px solid #e3e2de', borderRadius: 10, padding: 14, boxShadow: '0 6px 20px rgba(15,15,15,.06)', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ fontSize: 12, color: '#9a5418', fontWeight: 500 }}>需要你決定</span>
            <strong style={{ fontSize: 14, color: '#191918' }}>確認資料欄位格式</strong>
            <span style={{ display: 'flex', gap: 8, fontSize: 12 }}>
              <span style={{ background: '#191918', color: '#fff', borderRadius: 6, padding: '5px 12px' }}>核准</span>
              <span style={{ border: '1px solid #d9d8d4', borderRadius: 6, padding: '4px 12px' }}>退回</span>
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}

function PreviewCard(p: { left: number; top: number; width: number; name: string; task: string; branch: string; stage: string; label: string }) {
  return (
    <div className="card" style={{ left: p.left, top: p.top, width: p.width, cursor: 'default' }}>
      <div className="card-top"><span className="card-name" style={{ fontSize: 14 }}>{p.name}</span><span className={`tag tag-${p.stage}`}>{p.label}</span></div>
      <span className="card-task" style={{ fontSize: 12, color: '#6f6e69' }}>{p.task}</span>
      <span style={{ font: '11px var(--mono)', color: '#8f8e8a' }}>{p.branch}</span>
    </div>
  );
}
