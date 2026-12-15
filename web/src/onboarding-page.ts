import { renderFeatureGuide, renderOnboardingHead, renderOnboardingLogin } from './onboarding-login.ts';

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

export function trialSignInPage(res, { controls, head = false, cancelled = false, failed = false }) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(head ? undefined : `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Save your board · Nekonode</title><link rel="icon" href="/brand/nekonode-avatar.png"><link rel="stylesheet" href="/pawprint-team.css"></head>
<body class="pw pw-preview"><main class="pw-main pw-preview-card">
<img src="/brand/nekonode-avatar.png" width="56" height="56" alt="Nekonode">
<h1>Save your board</h1>
<p>Sign in to keep this board and invite teammates. Your trial edits are still in this tab.</p>
${cancelled ? '<p role="status">Sign-in was canceled. You can try again.</p>' : ''}
${failed ? '<p role="alert">Sign-in didn’t finish. Please try again.</p>' : ''}
<div class="pw-preview-actions">${controls || '<p>Sign-in is temporarily unavailable.</p>'}</div>
<p><a href="/try">Back to the trial</a></p>
</main></body></html>`);
}
