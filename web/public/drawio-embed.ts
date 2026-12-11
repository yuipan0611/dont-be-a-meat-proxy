// 在設計草稿上方開啟自架的 draw.io（嵌入模式），把圖檔 XML 交給它編輯，按「儲存並離開」後把結果傳回。
// draw.io 只在呼叫時才載入（iframe），白板平常不會下載它的檔案。
// 參數：stealth 關掉所有需要外部網路的功能（draw.io 會把 stealth 視為離線）；configure 讓我們要求不壓縮的 XML；
// saveAndExit＋noSaveBtn 只留「儲存並退出」與「退出」。不要加 offline=1：它會讓 draw.io 以為自己是桌面版而把這兩個按鈕藏起來。
const params = new URLSearchParams({
  embed: '1', proto: 'json', spin: '1', stealth: '1', configure: '1',
  saveAndExit: '1', noSaveBtn: '1', libraries: '0', ui: 'kennedy', dark: '1', lang: 'zh-tw',
});
export const drawioUrl = '/drawio/index.html?' + params;
const INIT_TIMEOUT_MS = 30_000;

export async function drawioAvailable(fetchImpl = fetch) {
  try { return (await fetchImpl('/drawio/index.html', { method: 'HEAD', credentials: 'same-origin' })).ok; } catch { return false; }
}

// host：要放面板的元素（設計草稿的 <dialog>，它在瀏覽器最上層）。回傳儲存的 XML；直接離開則回傳 null。
export function openDrawioEditor({ host, xml, title }: { host: Element; xml: string; title: string }) {
  return new Promise<string | null>((resolve, reject) => {
    const overlay = document.createElement('div');
    overlay.className = 'drawio-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'draw.io 編輯器');
    const status = document.createElement('p');
    status.className = 'drawio-loading';
    status.textContent = '正在開啟 draw.io…';
    const frame = document.createElement('iframe');
    frame.title = 'draw.io 編輯器';
    frame.src = drawioUrl;
    frame.allow = 'clipboard-read; clipboard-write';
    overlay.append(status, frame);
    host.append(overlay);

    let done = false, lastSaved = null;
    const post = message => frame.contentWindow?.postMessage(JSON.stringify(message), location.origin);
    function finish(result: string | null, error?: Error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      overlay.remove();
      if (error) reject(error); else resolve(result);
    }
    const timer = setTimeout(() => {
      status.textContent = 'draw.io 沒有回應。';
      const close = document.createElement('button');
      close.textContent = '關閉';
      close.onclick = () => finish(null, new Error('draw.io 載入逾時，請稍後再試'));
      status.append(' ', close);
    }, INIT_TIMEOUT_MS);
    function onMessage(event) {
      // 只接受我們自己開的那個 iframe、且來自本站的訊息。
      if (event.source !== frame.contentWindow || event.origin !== location.origin) return;
      let message;
      try { message = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }
      switch (message?.event) {
        case 'configure':
          post({ action: 'configure', config: { compressXml: false } });
          break;
        case 'init':
          clearTimeout(timer);
          status.remove();
          post({ action: 'load', xml, autosave: 0, title });
          break;
        case 'save':
          if (typeof message.xml !== 'string') break;
          lastSaved = message.xml;
          if (message.exit) finish(lastSaved);
          else post({ action: 'status', message: '已暫存，按「儲存並離開」帶回草稿', modified: false });
          break;
        case 'exit':
          finish(lastSaved);
          break;
      }
    }
    window.addEventListener('message', onMessage);
  });
}
