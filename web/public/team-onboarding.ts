// Pawprint member onboarding helpers. Static asset: no network, no storage, no inline code.
// Without this file every value stays selectable by hand and every form posts to the Hub as before.
(() => {
  const root = document.querySelector('.pt-team');
  if (!root) return;

  // ── Copy buttons: clipboard when allowed, otherwise select the text for a manual copy ──
  const status = document.createElement('p');
  status.className = 'pp-sr-only';
  status.setAttribute('aria-live', 'polite');
  root.append(status);
  const say = text => { status.textContent = ''; requestAnimationFrame(() => { status.textContent = text; }); };

  function selectAll(el) {
    if (typeof el.select === 'function') {
      el.focus();
      el.select();
      if (typeof el.setSelectionRange === 'function') el.setSelectionRange(0, el.value.length);
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function markCopied(kind, ok) {
    const item = root.querySelector(`[data-pt-check="${kind}"]`);
    if (!item) return;
    item.classList.toggle('is-done', ok);
    item.querySelector('.pt-check-state').textContent = ok ? '已複製' : '已選取，請手動複製';
  }

  for (const btn of root.querySelectorAll<HTMLElement>('[data-pt-copy]')) {
    const target = document.getElementById(btn.getAttribute('data-pt-copy'));
    if (!target) continue;
    const label = btn.textContent;
    const field = btn.closest('[data-pt-copy-field]');
    const kind = field ? field.getAttribute('data-pt-copy-field') : '';
    btn.hidden = false;
    btn.addEventListener('click', async () => {
      const text = 'value' in target ? target.value as string : target.textContent;
      let ok = false;
      try {
        if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; }
      } catch { ok = false; }
      if (ok) {
        btn.textContent = '已複製';
        btn.classList.add('is-copied');
        say(`${label.replace(/^複製\s*/, '')}已複製。`);
        setTimeout(() => { btn.textContent = label; btn.classList.remove('is-copied'); }, 2200);
      } else {
        selectAll(target);
        say('瀏覽器不允許自動複製，已選取全文，請按 Ctrl+C／⌘C 或長按複製。');
        const hint = btn.parentElement.querySelector('.pt-copy-hint');
        if (hint) hint.textContent = '已選取全文：請按 Ctrl+C／⌘C，手機請長按「拷貝」。';
      }
      markCopied(kind, ok);
    });
  }

  // Readonly boxes select themselves on focus, so a tap or Tab is enough to copy by hand.
  for (const box of root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.pt-readonly')) box.addEventListener('focus', () => box.select());

  // ── Agent name: live hint against the rule the Hub enforces (the Hub still decides) ──
  const wrap = root.querySelector('[data-pt-agent-name]');
  if (wrap) {
    const input = wrap.querySelector('input');
    const live = wrap.querySelector('[data-pt-live]');
    const taken = (wrap.getAttribute('data-pt-taken') || '').split('\n').filter(Boolean).map(n => n.toLowerCase());
    const rules = {
      length: v => v.length >= 3 && v.length <= 32,
      start: v => /^[A-Za-z]/.test(v),
      chars: v => /^.[A-Za-z0-9_-]*$/.test(v),
      unique: v => !taken.includes(v.toLowerCase()),
    };
    let timer = 0;
    const check = () => {
      const v = input.value.trim();
      const failed = [];
      for (const [key, test] of Object.entries(rules)) {
        const li = wrap.querySelector(`[data-pt-rule="${key}"]`);
        const ok = v === '' ? null : test(v);
        li.classList.toggle('is-ok', ok === true);
        li.classList.toggle('is-bad', ok === false);
        if (ok === false) failed.push(li.textContent);
      }
      wrap.classList.toggle('is-checked', v !== '');
      clearTimeout(timer);
      // Announce after a pause, not on every keystroke.
      timer = setTimeout(() => {
        live.textContent = v === '' ? '' : failed.length ? `還不符合：${failed.join('、')}` : `「${v}」符合命名規則。`;
      }, 600);
    };
    input.addEventListener('input', check);
    if (input.value) check();
  }
})();
