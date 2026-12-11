const copy = document.querySelector('[data-copy-invite]');
if (copy) copy.addEventListener('click', async () => {
  const source = document.querySelector<HTMLInputElement>('#pw-invite-url');
  const status = document.querySelector('[data-copy-status]');
  try {
    await navigator.clipboard.writeText(source.value);
    status.textContent = '邀請連結已複製。';
  } catch {
    source.focus();
    source.select();
    status.textContent = '請複製已選取的連結。';
  }
});
