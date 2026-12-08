export type Stage = 'in_progress' | 'blocked' | 'handoff' | 'completed' | 'unreported';

export interface WorkItem {
  id: string;
  subject: string;
  author: string;
  createdAt: string;
  kind: string;
  summary: string;
  text: string;
  unfinished: string[];
  stage: Stage;
  components: string[];
  paths: string[];
  links: string[];
  hasCommit: boolean;
  verification: string;
}

export interface Issue {
  number: number;
  title: string;
  state: string;
  url: string | null;
  assignees: string[];
}

export interface SourceState {
  ok: boolean;
  message?: string;
  updatedAt: string | null;
}

export interface Overview {
  items: WorkItem[];
  issues: Issue[];
  sources: { mail: SourceState; github: SourceState };
  fetchedAt: string;
}

export interface Me {
  name: string;
  demo: boolean;
}

export interface ArchNode {
  id: string;
  name: string;
  technical?: string;
  description?: string;
  paths?: string[];
  phase?: string;
  deployment?: string;
  x: number;
  y: number;
}

export interface ArchEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  description?: string;
}

export interface Architecture {
  project?: string;
  description?: string;
  repo?: string;
  nodes: ArchNode[];
  edges: ArchEdge[];
}

export interface GitCommit {
  hash: string;
  parents: string[];
  subject: string;
  author: string;
  date: string;
  url?: string | null;
}

export interface GitBranch {
  name: string;
  tip: string;
}

/** One ref as Git Graph shows it: a local branch, a remote-tracking branch, a tag or HEAD. */
export interface GitRef {
  kind: 'local' | 'remote' | 'tag' | 'head';
  /** Short branch name the lane is keyed on ("dev" for both dev and origin/dev); tag name for tags. */
  name: string;
  remote?: string;
  sha: string;
}

/** What the board draws from. Built from a GitBoardPage by toGitSnapshot (ui/git/contract.ts). */
export interface GitSnapshot {
  available: boolean;
  message?: string;
  repo?: string;
  defaultBranch?: string;
  branches: GitBranch[];
  commits: GitCommit[];
  refs?: GitRef[];
  /** Commit the checked-out HEAD points at, when the API says. */
  head?: string;
  nextOffset?: number | null;
  total?: number;
}

/**
 * Wire contract of the Hub Git board API, as given by Yui on 2026-12-09:
 *   GET /api/git-boards/:boardId/git            (personal)
 *   GET <team prefix>/api/git-boards/:boardId/git (team; see gitBoardUrl)
 */
export interface GitBoardPage {
  commits: Array<{ sha: string; parents: string[]; subject: string; author: string; authoredAt: string; url?: string | null }>;
  refs: Array<{ name: string; sha: string }>;
  tags?: Array<{ name: string; sha: string }>; // GUESS: same shape as refs
  nextOffset: number | null;
  total: number;
  remote?: unknown; // GUESS: shown only when it is a string or has a string `url`/`name`
}
