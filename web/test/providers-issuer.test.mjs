import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviders } from '../src/auth/providers.mjs';

// GitHub began sending RFC 9207 `iss=https://github.com/login/oauth` on OAuth callbacks (2026-04).
// The callback rejects any iss not in adapter.issuers, so this value must be accepted or every GitHub login/link fails.
test('GitHub adapter accepts the RFC 9207 issuer GitHub sends on callbacks', () => {
  const providers = createProviders({
    config: { github: { clientId: 'cid', clientSecret: 'secret' } },
    origin: 'https://hub.example.test',
  });
  const github = providers.get('github');
  assert.ok(github.issuers.includes('https://github.com/login/oauth'));
});

test('GitHub adapter still rejects a foreign issuer', () => {
  const providers = createProviders({
    config: { github: { clientId: 'cid', clientSecret: 'secret' } },
    origin: 'https://hub.example.test',
  });
  assert.equal(providers.get('github').issuers.includes('https://accounts.google.com'), false);
});
