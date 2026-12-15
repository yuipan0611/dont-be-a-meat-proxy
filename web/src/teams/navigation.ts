import { uuid } from './store.ts';

// OAuth may only resume a known team page. The destination still checks membership.
export function teamDestination(path: string | null): string {
  if (path === '/teams?view=all') return path;
  if (path === '/try?save=1') return path;
  const memberView = /^\/teams\/([0-9a-f-]+)\?view=members$/.exec(path ?? '');
  if (memberView && uuid.test(memberView[1])) return memberView[0];
  const match = /^\/teams\/([0-9a-f-]+)(?:\/inbox|\/agents|\/board(?:\?layout=(?:canvas|classic))?(?:#item=[A-Za-z0-9_.:-]{1,160})?)?$/.exec(path ?? '');
  return match && uuid.test(match[1]) ? match[0] : '';
}

export function singleBoard(groups: { id: string }[]): string {
  return groups.length === 1 ? '/teams/' + groups[0].id + '/board' : '';
}
