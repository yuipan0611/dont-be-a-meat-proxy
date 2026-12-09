import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, UnauthorizedError } from '../api.ts';
import { Logo } from '../Logo.tsx';
import { parseInvite } from '../invite.ts';
import type { InvitePreview, Me, Provider, TeamDetail, TeamInvite, TeamMember, TeamSummary } from '../types.ts';
import { renderInviteQrSvg } from './inviteQr.ts';
import { PENDING_INVITE } from './routes.ts';
import { go, here } from '../nav.ts';

const teamHref = (id: string) => `/teams/${encodeURIComponent(id)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' });
const message = (e: unknown) => (e instanceof Error ? e.message : '目前無法完成，請稍後再試。');
const PROVIDER_LABEL: Record<Provider, string> = { google: 'Google', discord: 'Discord', github: 'GitHub' };
const isLead = (role: TeamSummary['role']) => role === 'owner' || role === 'admin';

/** Light shell for pages outside a board: logo, where you are, who you are. */
export function PageShell({ me, crumb, children }: { me: Me; crumb: string; children: ReactNode }) {
  return (
    <div className="shell">
      <header className="topbar">
        <a href="/teams" className="brand-link"><Logo size={24} title="Hub" /><strong style={{ color: 'var(--ink)' }}>Hub</strong></a>
        <span className="crumb-sep">/</span>
        <span className="crumb">{crumb}</span>
        <span className="spacer" />
        <span className="account">{me.name}</span>
        {!me.demo && <button className="btn btn-sm" onClick={async () => { await api.logout(); location.reload(); }}>登出</button>}
      </header>
      <main className="page-narrow" id="main">
        {me.demo && <p className="notice">本機預覽：小組和邀請是示範資料，重開預覽就會重置。</p>}
        {children}
      </main>
    </div>
  );
}

export function TeamsPage({ me, onAuth }: { me: Me; onAuth: () => void }) {
  const [teams, setTeams] = useState<TeamSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [start, setStart] = useState<'chatting' | 'blank'>('chatting');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const linked = new URLSearchParams(here().search).get('linked') as Provider | null;

  useEffect(() => {
    api.teams(all).then((r) => setTeams(r.teams), (e) => { if (e instanceof UnauthorizedError) onAuth(); else { setTeams([]); setError(message(e)); } });
  }, [onAuth, all]);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const { team } = await api.createTeam(name.trim());
      go(`${teamHref(team.id)}/invite?new=1${start === 'chatting' ? '&start=chatting' : ''}`);
    } catch (err) { setError(message(err)); setBusy(false); }
  }
  function join(e: FormEvent) {
    e.preventDefault();
    const c = parseInvite(code);
    if (!c) { setCodeError('看不懂這個邀請碼，請確認組長給你的連結或代碼。'); return; }
    go(`/join/${c}`);
  }

  return (
    <PageShell me={me} crumb="你的小組">
      <div className="page-title">
        <h1>你的小組</h1>
        {me.admin && <label className="admin-toggle"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> 看所有小組（管理員）</label>}
        {!creating && <button className="btn btn-primary" onClick={() => setCreating(true)}>開一個小組</button>}
      </div>
      {linked && PROVIDER_LABEL[linked] && <p className="notice" role="status">已把 {PROVIDER_LABEL[linked]} 連到你的帳號。</p>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {creating && (
        <form className="sheet create-team" onSubmit={create}>
          <h2>開一個小組</h2>
          <label className="field">
            <span>小組名稱</span>
            <input className="input" autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：福利導航小組" />
          </label>
          <fieldset className="field">
            <legend>從哪裡開始</legend>
            <label className={`choice ${start === 'chatting' ? 'on' : ''}`}>
              <input type="radio" name="start" checked={start === 'chatting'} onChange={() => setStart('chatting')} />
              <span><strong>我們已經有在聊了</strong>（推薦）<br /><span className="muted">之後帶你接上現有的 Discord、GitHub 和 Drive。</span></span>
            </label>
            <label className={`choice ${start === 'blank' ? 'on' : ''}`}>
              <input type="radio" name="start" checked={start === 'blank'} onChange={() => setStart('blank')} />
              <span><strong>從空白開始</strong><br /><span className="muted">直接拿到邀請連結。</span></span>
            </label>
          </fieldset>
          <p className="hint">你會是這個小組的組長，只管得到這一組。權限都先用預設值，不用另外設定。</p>
          <div className="row-actions">
            <button type="button" className="btn" onClick={() => setCreating(false)}>取消</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? '建立中…' : '建立小組'}</button>
          </div>
        </form>
      )}
      {teams === null ? <p className="muted">載入中…</p> : (
        <div className="team-grid">
          {teams.map((t) => (
            <article key={t.id} className="sheet team-card">
              <div className="team-card-top">
                <span className="avatar" aria-hidden="true">{[...t.name][0]}</span>
                <strong>{t.name}</strong>
                <span className={`tag ${t.role === 'member' ? 'tag-unreported' : 'tag-decision'}`}>{t.role === 'owner' ? '組長' : t.role === 'admin' ? '管理員' : '組員'}</span>
              </div>
              <span className="muted">{t.memberCount} 位組員{t.repo ? ` · ${t.repo}` : ' · 還沒連 GitHub 專案'}</span>
              <div className="row-actions">
                <a className="btn" href={`${teamHref(t.id)}/invite`}>{isLead(t.role) ? '邀請與設定' : '組員'}</a>
                <a className="btn btn-primary" href={teamHref(t.id)}>打開白板</a>
              </div>
            </article>
          ))}
          {teams.length === 0 && !creating && (
            <div className="sheet empty-teams">
              <strong>你還沒有加入任何小組</strong>
              <span className="muted">開一個新的，或用組長給你的邀請碼加入。</span>
            </div>
          )}
        </div>
      )}
      <form className="sheet join-inline" onSubmit={join}>
        <label htmlFor="join-code"><strong>有邀請碼？</strong></label>
        <input id="join-code" className="input" value={code} onChange={(e) => { setCode(e.target.value); setCodeError(null); }} placeholder="貼上邀請連結或代碼，例如 PAWS-7K2Q" autoComplete="off" />
        <button type="submit" className="btn">前往加入</button>
        {codeError && <p className="hint" role="alert" style={{ flexBasis: '100%', color: '#8e3327' }}>{codeError}</p>}
      </form>
      {!me.demo && <LinkedAccounts me={me} />}
    </PageShell>
  );
}

/** The cat-face invite QR for a link, as a blob: picture so it can also be downloaded. */
function InviteQr({ url, teamName }: { url: string; teamName: string }) {
  const src = useMemo(() => {
    try { return URL.createObjectURL(new Blob([renderInviteQrSvg(url).svg], { type: 'image/svg+xml' })); } catch { return null; }
  }, [url]);
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  if (!src) return null;
  return (
    <figure className="qr">
      <img src={src} alt={`加入「${teamName}」的 QR Code`} width={220} height={220} />
      <figcaption>掃我加入「{teamName}」</figcaption>
      <a className="btn btn-sm" href={src} download={`invite-${teamName}.svg`}>下載 QR Code</a>
    </figure>
  );
}

export function InvitePage({ me, teamId, onAuth }: { me: Me; teamId: string; onAuth: () => void }) {
  const [detail, setDetail] = useState<TeamDetail | null>(null);
  const [invite, setInvite] = useState<TeamInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [version, setVersion] = useState(0);
  const fresh = new URLSearchParams(here().search).get('new') === '1';
  const chatting = new URLSearchParams(here().search).get('start') === 'chatting';

  useEffect(() => {
    const fail = (e: unknown) => { if (e instanceof UnauthorizedError) onAuth(); else setError(message(e)); };
    api.team(teamId).then((d) => { setDetail(d); if (isLead(d.team.role)) api.invite(teamId).then(setInvite, fail); }, fail);
  }, [teamId, onAuth, version]);

  async function copy() {
    if (!invite) return;
    try { await navigator.clipboard.writeText(invite.url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setError('複製不了，請直接選取連結文字。'); }
  }
  async function reset() {
    try { setInvite(await api.resetInvite(teamId)); setConfirmReset(false); } catch (e) { setError(message(e)); }
  }

  return (
    <PageShell me={me} crumb={detail ? `${detail.team.name} / 邀請組員` : '邀請組員'}>
      {fresh && <p className="notice" role="status">小組開好了！把下面的連結傳給組員就能加入。{chatting && '接上 Discord、GitHub、Drive 的步驟還沒做好，之後會出現在這裡。'}</p>}
      <div className="page-title">
        <h1>{detail && !isLead(detail.team.role) ? '小組' : '邀請與設定'}</h1>
        <a className="btn" href={teamHref(teamId)}>打開白板</a>
      </div>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {detail && !isLead(detail.team.role) && <p className="notice">只有組長能邀請組員。需要新成員時，請跟組長要連結。</p>}
      {detail?.team.admin && <p className="notice">你不在這個小組裡，是用管理員身分在看。</p>}
      {invite && detail && (
        <div className="invite-layout">
          <section className="sheet invite-main">
            <h2>一條連結，三種送法</h2>
            <p className="muted">貼到 LINE 或 Discord 群組，或投影 QR Code 讓大家掃。點開後要先登入，再自己按「加入」。</p>
            <div className="link-box">
              <input className="input mono" readOnly value={invite.url} aria-label="邀請連結" onFocus={(e) => e.currentTarget.select()} />
              <button className="btn btn-primary" onClick={copy}>{copied ? '已複製' : '複製連結'}</button>
            </div>
            <p className="hint">{day(invite.expiresAt)} 前有效 · 還能加入 {Math.max(0, invite.maxUses - invite.uses)} 人 · 邀請碼 <span className="mono">{invite.code}</span></p>
            <div className="reset">
              {confirmReset ? (
                <>
                  <span>舊連結和舊 QR Code 會立刻失效，確定嗎？</span>
                  <button className="btn btn-sm" onClick={() => setConfirmReset(false)}>先不要</button>
                  <button className="btn btn-sm btn-danger" onClick={reset}>重設連結</button>
                </>
              ) : (
                <button className="btn btn-sm btn-ghost" onClick={() => setConfirmReset(true)}>重設連結</button>
              )}
            </div>
          </section>
          <section className="sheet invite-qr"><InviteQr url={invite.url} teamName={detail.team.name} /></section>
        </div>
      )}
      {detail && <TeamSettings detail={detail} onChanged={() => setVersion((v) => v + 1)} onError={setError} onLeft={() => go('/teams')} />}
    </PageShell>
  );
}

export function JoinPage({ me, code, onAuth }: { me: Me; code: string; onAuth: () => void }) {
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    sessionStorage.removeItem(PENDING_INVITE);
    api.previewInvite(code).then(setPreview, (e) => { if (e instanceof UnauthorizedError) onAuth(); else setError(message(e)); });
  }, [code, onAuth]);

  async function accept() {
    setBusy(true);
    try { const { teamId } = await api.acceptInvite(code); go(teamHref(teamId)); }
    catch (e) { setError(e instanceof ApiError ? e.message : message(e)); setBusy(false); }
  }

  return (
    <PageShell me={me} crumb="加入小組">
      <div className="join-card sheet">
        <Logo size={44} />
        {error && <><h1>沒辦法加入</h1><p className="notice notice-error" role="alert">{error}</p><a className="btn" href="/teams">回到你的小組</a></>}
        {!error && !preview && <p className="muted">讀取邀請中…</p>}
        {preview && (preview.alreadyMember ? (
          <>
            <h1>你已經在「{preview.team.name}」了</h1>
            <a className="btn btn-primary btn-lg" href={teamHref(preview.team.id)}>打開白板</a>
          </>
        ) : (
          <>
            <p className="muted">{preview.inviter} 邀請你加入</p>
            <h1>{preview.team.name}</h1>
            <p className="hint">你會用「{me.name}」的身分加入。加入後組長和組員看得到你，你也看得到這組的白板。</p>
            <button className="btn btn-primary btn-lg" onClick={accept} disabled={busy}>{busy ? '加入中…' : '加入小組'}</button>
            <a className="btn btn-ghost" href="/teams">先不要</a>
            <p className="hint">邀請 {day(preview.expiresAt)} 前有效。</p>
          </>
        ))}
      </div>
    </PageShell>
  );
}

/** Repo link and member list. Leads (and the admin) can link the repo, hand over the lead role and remove members; anyone can leave. */
function TeamSettings({ detail, onChanged, onError, onLeft }: { detail: TeamDetail; onChanged: () => void; onError: (m: string) => void; onLeft: () => void }) {
  const { team, members } = detail;
  const lead = isLead(team.role);
  const [repo, setRepo] = useState(team.repo ?? '');
  const [saved, setSaved] = useState(false);
  const [asking, setAsking] = useState<{ kind: 'remove' | 'owner' | 'leave'; member: TeamMember } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRepo(team.repo ?? ''), [team.repo]);

  async function saveRepo(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try { await api.setRepo(team.id, repo); setSaved(true); setTimeout(() => setSaved(false), 2000); onChanged(); } catch (err) { onError(message(err)); }
    setBusy(false);
  }
  async function confirm() {
    if (!asking) return;
    setBusy(true);
    try {
      if (asking.kind === 'owner') await api.makeOwner(team.id, asking.member.id);
      else await api.removeMember(team.id, asking.member.id);
      if (asking.kind === 'leave') return onLeft();
      setAsking(null);
      onChanged();
    } catch (err) { onError(message(err)); }
    setBusy(false);
  }
  const question = asking && (asking.kind === 'owner' ? `把組長交給 ${asking.member.name}？交出去之後你就是一般組員。` : asking.kind === 'leave' ? '確定要離開這個小組？之後要重新拿邀請連結才能回來。' : `把 ${asking.member.name} 移出小組？他之後要重新拿邀請連結才能回來。`);

  return (
    <section className="sheet team-settings">
      <h2>小組設定</h2>
      <h3>GitHub 專案</h3>
      {lead ? (
        <form className="link-box" onSubmit={saveRepo}>
          <input className="input mono" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="https://github.com/owner/name" aria-label="GitHub 專案" />
          <button className="btn" disabled={busy || repo.trim() === (team.repo ?? '')}>{saved ? '已儲存' : '儲存'}</button>
        </form>
      ) : (
        <p className="muted">{team.repo ?? '組長還沒連上 GitHub 專案。'}</p>
      )}
      <p className="hint">白板左邊的 Git 樹會讀這個專案。公開專案直接貼網址就好。</p>
      <h3>目前組員（{members.length}）</h3>
      <ul className="members">
        {members.map((m) => (
          <li key={m.id}>
            <span className="avatar" aria-hidden="true">{[...m.name][0]}</span>
            <span>{m.name}{m.me && <span className="muted">（你）</span>}</span>
            {m.role === 'owner' && <span className="tag tag-decision">組長</span>}
            <span className="spacer" />
            {lead && m.role !== 'owner' && <button className="btn btn-sm btn-ghost" onClick={() => setAsking({ kind: 'owner', member: m })}>交給他當組長</button>}
            {lead && m.role !== 'owner' && !m.me && <button className="btn btn-sm btn-ghost" onClick={() => setAsking({ kind: 'remove', member: m })}>移除</button>}
            {m.me && m.role !== 'owner' && <button className="btn btn-sm btn-ghost" onClick={() => setAsking({ kind: 'leave', member: m })}>離開小組</button>}
          </li>
        ))}
      </ul>
      {asking && (
        <div className="reset" role="alertdialog" aria-label="確認">
          <span>{question}</span>
          <button className="btn btn-sm" onClick={() => setAsking(null)}>先不要</button>
          <button className={`btn btn-sm ${asking.kind === 'owner' ? 'btn-primary' : 'btn-danger'}`} disabled={busy} onClick={confirm}>確定</button>
        </div>
      )}
    </section>
  );
}

/** Which sign-ins belong to this person, with a link to add Discord (for yui貓 notifications) or Google. */
function LinkedAccounts({ me }: { me: Me }) {
  const have = new Set(me.providers ?? []);
  const offer = (me.loginProviders ?? []).filter((p) => !have.has(p));
  return (
    <section className="sheet linked">
      <strong>你的登入方式</strong>
      <span className="muted">{[...have].map((p) => PROVIDER_LABEL[p]).join('、') || '—'}</span>
      <span className="spacer" />
      {offer.map((p) => <a key={p} className="btn btn-sm" href={`/auth/${p}/login?link=1`}>連結 {PROVIDER_LABEL[p]}</a>)}
      {offer.includes('discord') && <p className="hint" style={{ flexBasis: '100%' }}>連上 Discord 後，yui貓 才能通知你，也才看得到 Agent Mail 的工作回報。</p>}
    </section>
  );
}
