import type { Architecture, GitBoardPage, Me, Overview } from './types.ts';
import { gitBoardUrl, type TeamRoute } from './git/contract.ts';

export class UnauthorizedError extends Error {
  constructor() {
    super('請重新登入');
  }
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
  gitBoard: (route: TeamRoute, offset = 0) => getJson<GitBoardPage>(gitBoardUrl(route, offset)),
  async logout(): Promise<void> {
    await fetch('/auth/logout', { method: 'POST' });
  },
};
