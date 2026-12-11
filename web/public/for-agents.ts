import {architectureTools, supportsWebMcp} from './webmcp.js';

const browserStatus = document.querySelector('#browser-status');
const codingPrompt = document.querySelector('#coding-prompt');
codingPrompt.append(' 文件網址：' + new URL('/for-agents.md', location.origin).href);

for (const button of document.querySelectorAll<HTMLElement>('[data-copy]')) {
  if (!navigator.clipboard?.writeText) continue;
  button.hidden = false;
  button.addEventListener('click', async () => {
    const prompt = document.getElementById(button.dataset.copy);
    const status = document.querySelector('#copy-status');
    try {
      await navigator.clipboard.writeText(prompt.textContent);
      status.textContent = '已複製提示。';
    } catch {
      status.textContent = '瀏覽器無法複製，請選取提示文字後手動複製。';
    }
  });
}

const toolList = document.querySelector('#tool-list');
for (const tool of architectureTools) {
  const row = document.createElement('div');
  const term = document.createElement('dt');
  const name = document.createElement('code');
  const description = document.createElement('dd');
  name.textContent = tool.name;
  term.append(name);
  description.textContent = tool.description;
  row.append(term, description);
  toolList.append(row);
}

async function showAvailability() {
  if (!supportsWebMcp(document.modelContext)) {
    browserStatus.textContent = '此瀏覽器暫未提供 WebMCP。白板仍可使用搜尋、目錄和深連結。';
    return;
  }
  try {
    const response = await fetch('/api/me', {signal:AbortSignal.timeout(5000)});
    if (response.ok) {
      browserStatus.textContent = '可前往白板使用 WebMCP。工具接上後，白板頂部會顯示就緒。';
    } else if (response.status === 401) {
      browserStatus.textContent = '此瀏覽器提供 WebMCP。請先用已綁定的帳號登入。';
    } else {
      browserStatus.textContent = '目前無法確認登入狀態，請到白板查看。';
    }
  } catch {
    browserStatus.textContent = '目前無法確認登入狀態，請到白板查看。';
  }
}

void showAvailability();
