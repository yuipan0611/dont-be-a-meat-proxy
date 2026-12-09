import { renderFeatureGuide, renderOnboardingHead, renderOnboardingLogin } from './onboarding-login.mjs';

export const onboardingProviderClass = index => index === 0 ? 'pp-btn pp-btn-primary' : 'pp-btn';

function sendOnboardingDocument(res, { title, icon, content, head, extraHead = '' }) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(head ? undefined : `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<link rel="icon" href="${icon}">${renderOnboardingHead()}${extraHead}</head>
<body class="pp-page">${content}</body></html>`);
}

export function onboardingPage(res, { mode, controls, head = false, showGuide = true }) {
  res.setHeader('Referrer-Policy', 'strict-origin');
  return sendOnboardingDocument(res, {
    title: mode === 'team' ? '登入團隊白板 · Pawprint' : '登入 · nekonode',
    icon: mode === 'team' ? '/brand/pawprint-cat.svg' : '/brand/nekonode-app-icon.svg',
    extraHead: mode === 'hub' ? '<script defer src="/pm.js"></script>' : '',
    content: head ? undefined : renderOnboardingLogin({ mode, controls, showGuide }),
    head,
  });
}

export function featureGuidePage(res, head = false) {
  return sendOnboardingDocument(res, {
    title: '功能導覽 · Pawprint',
    icon: '/brand/pawprint-cat.svg',
    content: head ? undefined : renderFeatureGuide(),
    head,
  });
}
