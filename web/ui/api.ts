import type { Architecture, GitBoardPage, InvitePreview, Me, Overview, TeamDetail, TeamInvite, TeamSummary } from './types.ts';
import { gitBoardUrl, type TeamRoute } from './git/contract.ts';

export class UnauthorizedError extends Error {
  constructor() {
    super('請重新登入');
  }
}

/** A failed call whose message is safe to show (the server's own wording when it sent one). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) } });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) {
    let message = res.status === 501 ? '建組和邀請功能還沒接上後端。' : '目前無法完成，請稍後再試。';
    try { const b = (await res.json()) as { error?: unknown }; if (typeof b.error === 'string' && res.status !== 501) message = b.error; } catch { /* keep the default */ }
    throw new ApiError(message, res.status);
  }
  return (await res.json()) as T;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: { Accept: 'application/json' } });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) throw new Error('目前無法讀取資料，請稍後再試。');
  return (await res.json()) as T;
}

export const api = {
  me: () => getJson<Me>('/api/me'),
  overview: () => getJson<Overview>('/api/overview'),
  architecture: () => getJson<Architecture>('/api/architecture'),
  gitBoard: (route: TeamRoute, offset = 0) => call<GitBoardPage>(gitBoardUrl(route, offset)),
  teams: (all = false) => call<{ teams: TeamSummary[] }>(all ? '/api/teams?all=1' : '/api/teams'),
  createTeam: (name: string) => call<{ team: TeamSummary }>('/api/teams', { method: 'POST', body: JSON.stringify({ name }) }),
  team: (id: string) => call<TeamDetail>(`/api/teams/${encodeURIComponent(id)}`),
  invite: (id: string) => call<TeamInvite>(`/api/teams/${encodeURIComponent(id)}/invite`),
  resetInvite: (id: string) => call<TeamInvite>(`/api/teams/${encodeURIComponent(id)}/invite/reset`, { method: 'POST' }),
  setRepo: (id: string, repo: string) => call<{ team: TeamSummary }>(`/api/teams/${encodeURIComponent(id)}/repo`, { method: 'POST', body: JSON.stringify({ repo }) }),
  removeMember: (id: string, memberId: string) => call<{ ok: true }>(`/api/teams/${encodeURIComponent(id)}/members/${encodeURIComponent(memberId)}/remove`, { method: 'POST' }),
  makeOwner: (id: string, memberId: string) => call<{ team: TeamSummary }>(`/api/teams/${encodeURIComponent(id)}/owner`, { method: 'POST', body: JSON.stringify({ memberId }) }),
  previewInvite: (code: string) => call<InvitePreview>(`/api/invites/${encodeURIComponent(code)}`),
  acceptInvite: (code: string) => call<{ teamId: string }>(`/api/invites/${encodeURIComponent(code)}/accept`, { method: 'POST' }),
  async logout(): Promise<void> {
    await fetch('/auth/logout', { method: 'POST' });
  },
};
