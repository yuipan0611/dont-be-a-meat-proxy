import { parseInvite } from '../invite.ts';

export type AppRoute =
  | { kind: 'teams' }
  | { kind: 'invite'; teamId: string }
  | { kind: 'join'; code: string }
  | { kind: 'board' };

const ID = /^[\w.-]{1,80}$/;

/** /teams lists your teams, /teams/:id/invite invites people, /join/:code joins; everything else is a board. */
export function appRoute(pathname: string): AppRoute {
  if (/^\/teams\/?$/.test(pathname)) return { kind: 'teams' };
  let m = /^\/teams\/([^/]+)\/invite\/?$/.exec(pathname);
  if (m) { const id = decodeURIComponent(m[1]); return ID.test(id) ? { kind: 'invite', teamId: id } : { kind: 'teams' }; }
  m = /^\/join\/([^/]+)\/?$/.exec(pathname);
  if (m) { const code = parseInvite(decodeURIComponent(m[1])); return code ? { kind: 'join', code } : { kind: 'teams' }; }
  return { kind: 'board' };
}

export const PENDING_INVITE = 'hub-invite';
