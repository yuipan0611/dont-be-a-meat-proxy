import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { MAX_INPUT_CHARS, SAMPLE_CHAT, isEmpty, organize, withoutMentions } from './organize.ts';
import type { DemoItem, DemoResult } from './organize.ts';

// 首頁的「貼上一段群組對話，看看整理結果」。整理只在這個瀏覽器分頁裡做：
// 不送出、不存進瀏覽器、不呼叫任何 API。關掉分頁就沒了。

function Who({ item }: { item: DemoItem }) {
  return item.speaker ? <small className="pd-who">{item.speaker}{item.time ? ` · ${item.time}` : ''}</small> : null;
}

function Section({ title, items, render, tone }: { title: string; items: DemoItem[]; render: (item: DemoItem) => ReactNode; tone: string }) {
  if (!items.length) return null;
  return (
    <section className={`pd-section pd-${tone}`}>
      <h4>{title}<span className="pd-count">{items.length}</span></h4>
      <ul>{items.map((item, i) => <li key={i}>{render(item)}</li>)}</ul>
    </section>
  );
}

function Truncated({ result }: { result: DemoResult }) {
  return result.truncated
    ? <p className="pd-truncated" role="note">這段對話太長，只整理了前 {result.messages} 則，後面的沒有看。請貼短一點的段落（例如一個晚上的對話）。</p>
    : null;
}

function Result({ result, onReset }: { result: DemoResult; onReset: () => void }) {
  const pending = [...result.choices, ...result.questions];
  if (isEmpty(result)) {
    return (
      <div className="pd-result pd-empty" role="status">
        <Truncated result={result} />
        <p><b>這段對話裡沒找到要記下來的事。</b>試試含有分工、期限或「要不要…」的段落，或先用範例對話看看。</p>
        <button type="button" className="pd-btn" onClick={onReset}>重新貼一段</button>
      </div>
    );
  }
  return (
    <div className="pd-result" role="status" aria-live="polite">
      <Truncated result={result} />
      <article className="pd-card" aria-labelledby="pd-card-title">
        <header>
          <img src="/brand/cats/black.png" width="44" height="44" alt="" />
          <div>
            <h3 id="pd-card-title">交接卡</h3>
            <p>yui貓 讀了 {result.messages} 則訊息，略過 {result.skipped} 則閒聊和貼圖。</p>
          </div>
        </header>
        <Section title="已經決定" tone="decision" items={result.decisions} render={item => <><span>{item.text}</span><Who item={item} /></>} />
        <Section title="誰要做什麼" tone="task" items={result.tasks} render={item => (
          <>
            <span className="pd-task-who">{item.owners.length ? item.owners.join('、') : '還沒有人認領'}</span>
            <span>{withoutMentions(item.text)}</span>
            {item.due ? <span className="pd-due">期限 {item.due}</span> : null}
          </>
        )} />
        <Section title="完成的進度" tone="progress" items={result.progress} render={item => <><span>{item.text}</span><Who item={item} /></>} />
        <Section title="約好的時間" tone="meeting" items={result.meetings} render={item => <><span>{item.text}</span><Who item={item} /></>} />
      </article>
      <aside className="pd-pending" aria-labelledby="pd-pending-title">
        <h3 id="pd-pending-title">輪到你們決定</h3>
        {pending.length ? (
          <ul>{pending.map((item, i) => (
            <li key={i}><span className="pd-knock" aria-hidden="true">叩叩</span><span>{item.text}</span><Who item={item} /></li>
          ))}</ul>
        ) : <p>目前沒有懸著的問題。</p>}
        <p className="pd-pending-note">在小組裡，yui貓 會把這些放上白板，只在需要拍板時到 Discord 敲門。</p>
      </aside>
      <div className="pd-next">
        <p><b>想讓你們組每天都這樣整理？</b>建一個小組，把組員用連結或黑貓 QR 拉進來，之後 yui貓 會自動整理群組裡的專案訊息。</p>
        <div className="pd-next-actions">
          <a className="pd-btn pd-primary" href="/teams">建立我們的小組</a>
          <button type="button" className="pd-btn" onClick={onReset}>再貼一段</button>
        </div>
      </div>
    </div>
  );
}

export function PasteDemo() {
  const id = useId();
  const [text, setText] = useState('');
  const [result, setResult] = useState<DemoResult | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const run = (value: string) => setResult(organize(value));
  const reset = () => { setResult(null); setText(''); area.current?.focus(); };
  return (
    <div className="pd">
      <form className="pd-form" onSubmit={event => { event.preventDefault(); if (text.trim()) run(text); }}>
        <label htmlFor={id}>把 LINE 或 Discord 的一段群組對話貼在這裡</label>
        <textarea
          id={id} ref={area} value={text} rows={8} maxLength={MAX_INPUT_CHARS}
          placeholder={'例如：\n小安：@阿哲 12/15 前把訪談整理成 3 頁\n阿哲：收到\n小安：demo 要現場操作還是錄影片？'}
          onChange={event => setText(event.target.value)}
        />
        <p className="pd-privacy">只在你的瀏覽器裡整理，不會上傳、不會儲存。示範版用規則挑重點；正式小組由 yui貓 用 AI 整理得更細。</p>
        <div className="pd-actions">
          <button type="submit" className="pd-btn pd-primary" disabled={!text.trim()}>整理這段對話</button>
          <button type="button" className="pd-btn" onClick={() => { setText(SAMPLE_CHAT); run(SAMPLE_CHAT); }}>沒有對話？用範例試試</button>
        </div>
      </form>
      {result ? <Result result={result} onReset={reset} /> : null}
    </div>
  );
}
