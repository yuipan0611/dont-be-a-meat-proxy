// A protected board link keeps its fragment through the same-site /login redirect.
const boardPageKey = 'hub.login.page';
/** The invite form has one field, named "invite". */
interface InviteFormControls extends HTMLFormControlsCollection { invite: HTMLInputElement }
if (location.pathname === '/login') {
  const page = new URLSearchParams(location.hash.slice(1)).get('page');
  if (page && page.length <= 320) {
    try { sessionStorage.setItem(boardPageKey, page); } catch {}
  }
} else if (location.pathname === '/' && document.querySelector('.pm-nav a[href="/architecture"]')) {
  try {
    const pending = sessionStorage.getItem(boardPageKey);
    sessionStorage.removeItem(boardPageKey);
    if (pending) location.replace('/architecture#' + new URLSearchParams({page: pending}));
  } catch {}
}

document.addEventListener('submit', async event => {
  const form = event.target as HTMLFormElement;
  if (form.id === 'pm-invite-form') {
    event.preventDefault();
    const status = form.querySelector('[role="status"]');
    try {
      const address = new URL((form.elements as InviteFormControls).invite.value);
      if (address.origin !== location.origin || !/^\/invite\/[A-Za-z0-9_-]{43}$/.test(address.pathname) ||
          address.username || address.password || address.search || address.hash) throw new Error();
      location.assign(address.pathname);
    } catch { status.textContent = '請貼上此網站的完整邀請連結。'; }
    return;
  }
  if (!form.hasAttribute('data-pm-form')) return;
  event.preventDefault();
  // @ts-expect-error -- URLSearchParams takes FormData at runtime; lib.dom does not say so (TypeScript #30584).
  const content = new URLSearchParams(new FormData(form, event.submitter));
  const buttons = [...form.querySelectorAll<HTMLButtonElement>('button[type=submit]')];
  if (form.getAttribute('aria-busy') === 'true') return;
  const message = form.querySelector('[role="status"]');
  form.setAttribute('aria-busy', 'true');
  buttons.forEach(button => { button.disabled = true; });
  if (message) message.textContent = form.hasAttribute('data-answer') ? '正在查詢…' : '正在送出…';
  try {
    const response = await fetch(form.action, { method: 'POST', body: content });
    if (response.status === 401) return location.assign('/login');
    const result = await response.json();
    if (!response.ok && result.kind !== 'quota') throw new Error(result.error ?? '操作無法完成，請重試。');
    if (form.hasAttribute('data-answer')) message.textContent = result.text;
    else if (form.dataset.next) location.assign(form.dataset.next);
    else location.reload();
  } catch (error) {
    if (message) message.textContent = error instanceof TypeError ? '連線中斷，請重試原本的操作。' : error.message;
  } finally {
    form.removeAttribute('aria-busy');
    buttons.forEach(button => { button.disabled = false; });
  }
});
