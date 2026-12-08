import { renderOnboardingHead, renderOnboardingLogin } from './onboarding-login.mjs';

export const onboardingProviderClass = index => index === 0 ? 'pp-btn pp-btn-primary' : 'pp-btn';

export function onboardingPage(res, { mode, controls, head = false }) {
  const title = mode === 'team' ? '登入團隊白板 · Pawprint' : '登入 · nekonode';
  const icon = mode === 'team' ? '/brand/pawprint-cat.svg' : '/brand/nekonode-app-icon.svg';
  const inviteScript = mode === 'hub' ? '<script defer src="/pm.js"></script>' : '';
  res.setHeader('Referrer-Policy', 'strict-origin');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(head ? undefined : `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<link rel="icon" href="${icon}">${renderOnboardingHead()}${inviteScript}</head>
<body class="pp-page">${renderOnboardingLogin({ mode, controls })}</body></html>`);
}
