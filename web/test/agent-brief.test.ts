import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentBrief, renderAgentConnect, AGENT_ENV, AGENT_NAME_IDEAS, checkAgentName, suggestAgentName } from '../src/team-onboarding.ts';

test('agent brief teaches the to:<Agent> handoff with variable names only', () => {
  const brief = agentBrief('CalicoQA');
  assert.match(brief, /"to:CalicoQA"/);
  assert.match(brief, /"from:CalicoQA"/);
  assert.match(brief, /needs-human/);
  assert.match(brief, /"kind":"reply"/);
  assert.match(brief, /"kind":"upsert"/);
  assert.match(brief, /"expectedVersion":/);
  assert.match(brief, /新的 opId/);
  assert.ok(brief.includes('$' + AGENT_ENV.token) && brief.includes('$' + AGENT_ENV.url + '/ops'));
  assert.doesNotMatch(brief, /paw_[A-Za-z0-9_-]{20,}/);
  // Shell line continuations must survive the template literal.
  assert.match(brief, /\/ops" \\\n/);
});

test('connect page shows the brief, escaped, with a copy button, even after the token is gone', () => {
  for (const token of ['paw_' + 'x'.repeat(43), null]) {
    const html = renderAgentConnect({
      team: { name: '黑貓組' }, agent: { name: 'CalicoQA' }, apiUrl: 'https://example.test/api/teams/1/git-boards/main',
      token, expiresText: '2027年1月9日', backHref: '/teams/1', boardHref: '/teams/1/board',
    });
    assert.match(html, /id="pt-agent-brief"/);
    assert.match(html, /data-pt-copy="pt-agent-brief"/);
    assert.match(html, /&#34;to:CalicoQA&#34;/);
    const brief = html.slice(html.indexOf('id="pt-agent-brief"'), html.indexOf('data-pt-copy="pt-agent-brief"'));
    assert.doesNotMatch(brief, /paw_/);
  }
});

test('suggested Agent names follow the rule and skip names already taken', () => {
  for (const idea of AGENT_NAME_IDEAS) assert.equal(checkAgentName(idea), null);
  assert.equal(suggestAgentName([]), 'Calico');
  assert.equal(suggestAgentName(['calico', 'TABBY']), 'Tuxedo');
  assert.equal(suggestAgentName([...AGENT_NAME_IDEAS]), 'Calico2');
});
