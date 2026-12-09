import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appRoute } from '../ui/teams/routes.ts';
import { renderInviteQrSvg } from '../ui/teams/inviteQr.ts';

test('team routes', () => {
  assert.deepEqual(appRoute('/teams'), { kind: 'teams' });
  assert.deepEqual(appRoute('/teams/'), { kind: 'teams' });
  assert.deepEqual(appRoute('/teams/team-1/invite'), { kind: 'invite', teamId: 'team-1' });
  assert.deepEqual(appRoute('/join/paw-7k2q'), { kind: 'join', code: 'PAW-7K2Q' });
  assert.deepEqual(appRoute('/join/%3Cx%3E'), { kind: 'teams' });
  assert.deepEqual(appRoute('/teams/team-1'), { kind: 'board' });
  assert.deepEqual(appRoute('/'), { kind: 'board' });
});

test('invite QR renders for a short join link without an alignment mark under the cat', () => {
  const r = renderInviteQrSvg('https://hub.example/join/PAW-7K2Q');
  assert.match(r.svg, /^<svg/);
  assert.equal(r.alignmentUnderCat, false);
});
