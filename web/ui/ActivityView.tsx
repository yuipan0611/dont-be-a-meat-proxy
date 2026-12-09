import { useState } from 'react';
import type { Blocker, Issue, IssueStage, Stage, WorkItem } from './types.ts';
import { STAGE_LABEL } from './board/model.ts';

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const ISSUE_STAGE: Record<IssueStage, string> = { open: '待接手', in_progress: '正在處理', blocked: '卡住', failed: '回報失敗', handoff: '交接', reported_done: 'AI 回報完成，待人關閉', completed: '已完成', canceled: '已取消' };

/** "等誰、缺什麼" for a blocked report, in plain words. */
export function BlockerNote({ blocker }: { blocker: Blocker }) {
  return (
    <div className="blocker">
      {blocker.needsHuman && <strong>需要人來決定。</strong>}
      {blocker.who && <div>在等：{blocker.who}</div>}
      {blocker.needs && <div>還缺：{blocker.needs}</div>}
    </div>
  );
}

export function ActivityView({ items, issues, openId, onOpen }: { items: WorkItem[]; issues: Issue[]; openId: string | null; onOpen: (id: string) => void }) {
  const openIssues = issues.filter((i) => i.state === 'open');
  const [filter, setFilter] = useState<Stage | 'all'>('all');
  const shown = filter === 'all' ? items : items.filter((i) => i.stage === filter);
  const open = items.find((i) => i.id === openId) ?? shown[0];
  return (
    <div className="workspace">
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label className="hint" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          顯示
          <select className="input" style={{ height: 30, fontSize: 13 }} value={filter} onChange={(e) => setFilter(e.target.value as Stage | 'all')}>
            <option value="all">全部</option>
            {(Object.keys(STAGE_LABEL) as Stage[]).map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
          </select>
          <span>{shown.length} 筆，最近 100 筆回報</span>
        </label>
        {openIssues.length > 0 && (
          <section aria-label="正式任務">
            <h3 className="hint" style={{ margin: '4px 0 6px', fontWeight: 600 }}>正式任務（GitHub Issues）</h3>
            <div className="issue-list">
              {openIssues.slice(0, 6).map((i) => {
                const st = i.stage ?? 'open';
                return (
                  <div key={i.number} className="issue-row">
                    <span className={`tag tag-${st}`}>{ISSUE_STAGE[st]}</span>
                    {i.url ? <a href={i.url} target="_blank" rel="noreferrer">#{i.number} {i.title}</a> : <span>#{i.number} {i.title}</span>}
                    <span className="who">{i.assignees.length ? `負責：${i.assignees.join('、')}` : '還沒有人負責'}</span>
                  </div>
                );
              })}
            </div>
            <p className="hint" style={{ margin: '6px 0 0' }}>任務關閉、程式提交和測試通過，是三件不同的事。</p>
          </section>
        )}
        <div className="list">
          {shown.length === 0 && <p className="empty" style={{ padding: 16 }}>這個分類目前沒有紀錄。</p>}
          {shown.map((i) => (
            <button key={i.id} className="row" aria-pressed={open?.id === i.id} onClick={() => onOpen(i.id)}>
              <strong style={{ fontWeight: 500, color: 'var(--ink)' }}>{i.subject}</strong>
              <span className={`tag tag-${i.kind === 'decision' ? 'decision' : i.stage}`}>{i.kind === 'decision' ? '待決定' : STAGE_LABEL[i.stage]}</span>
              <span className="sub">{i.author} · {when(i.createdAt)} · {i.summary}</span>
            </button>
          ))}
        </div>
      </div>
      {open && (
        <aside className="detail" aria-label="紀錄內容">
          <span className={`tag tag-${open.stage}`}>{STAGE_LABEL[open.stage]}</span>
          <h2 style={{ marginTop: 8 }}>{open.subject}</h2>
          <p className="hint">{open.author} · {when(open.createdAt)}</p>
          {open.blocker && (<><h3>卡在哪裡</h3><BlockerNote blocker={open.blocker} /></>)}
          <h3>摘要</h3><p>{open.summary}</p>
          {open.unfinished.length > 0 && (<><h3>還沒完成</h3><ul style={{ margin: 0, paddingLeft: 18 }}>{open.unfinished.map((u) => <li key={u}>{u}</li>)}</ul></>)}
          <h3>測試</h3><p>{open.verification}</p>
          {open.links.length > 0 && (<><h3>連結</h3>{open.links.map((l) => <div key={l}><a href={l} target="_blank" rel="noreferrer">{l.replace('https://github.com/', '')}</a></div>)}</>)}
          <h3>原文</h3><pre>{open.text}</pre>
        </aside>
      )}
    </div>
  );
}
