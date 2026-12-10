export type Stage = 'in_progress' | 'blocked' | 'failed' | 'handoff' | 'completed' | 'unreported';

/** What a blocked report waits on (from work_context.x_blocker; branch feat/dashboard-fields). */
export interface Blocker {
  who: string | null;
  needs: string | null;
  needsHuman: boolean;
}

/** Issue progress from a single stage/* label, or GitHub's close reason (branch feat/dashboard-fields). */
/** `reported_done` = an agent labelled it stage/completed but the issue is still open (a person closes it). */
export type IssueStage = 'open' | 'in_progress' | 'blocked' | 'failed' | 'handoff' | 'reported_done' | 'completed' | 'canceled';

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
  /** Optional until feat/dashboard-fields is merged. */
  blocker?: Blocker | null;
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
  /** Optional until feat/dashboard-fields is merged. */
  stage?: IssueStage;
}

export interface SourceState {
  ok: boolean;
  message?: string;
  updatedAt: string | null;
}

/** A decision draft waiting in Hub (public.decisions, status draft); confirmed or rejected in Discord. */
export interface DecisionDraft {
  id: string;
  author: string;
  subject: string;
  summary: string;
  createdAt: string;
}

export interface Overview {
  items: WorkItem[];
  issues: Issue[];
  decisions?: DecisionDraft[];
  sources: { mail: SourceState; github: SourceState; decisions?: SourceState };
  fetchedAt: string;
}

export type Provider = 'google' | 'discord' | 'github';

export interface Me {
  /** Stable account id (web_accounts.id); scopes this browser's board storage. */
  id?: string;
  name: string;
  /** Yui: can manage every team. */
  admin?: boolean;
  /** Sign-ins linked to this person. */
  providers?: Provider[];
  /** Sign-ins this Hub offers. */
  loginProviders?: Provider[];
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
  tags?: Array<{ name: string; sha: string }>;
  /** The repo's default branch (from GitHub). */
  defaultBranch?: string;
  nextOffset: number | null;
  total: number;
  remote?: unknown; // GUESS: shown only when it is a string or has a string `url`/`name`
}

/** Teams, members and invites: contract in web/src/teams.mjs. role 'admin' = Yui looking at a team she is not in. */
export interface TeamSummary {
  id: string;
  name: string;
  role: 'owner' | 'member' | 'admin';
  memberCount: number;
  /** GitHub "owner/name" the team's Git board reads, or null. */
  repo?: string | null;
  /** Set when an admin opens a team they are not in. */
  admin?: boolean;
}

export interface TeamMember {
  id: string;
  name: string;
  role: 'owner' | 'member';
  me: boolean;
}

export interface TeamDetail {
  team: TeamSummary;
  members: TeamMember[];
}

export interface TeamInvite {
  code: string;
  url: string;
  expiresAt: string;
  maxUses: number;
  uses: number;
}

export interface InvitePreview {
  team: { id: string; name: string };
  inviter: string;
  expiresAt: string;
  usesLeft: number;
  alreadyMember: boolean;
}
