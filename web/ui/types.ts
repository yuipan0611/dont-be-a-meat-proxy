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
}

export interface GitBranch {
  name: string;
  tip: string;
}

export interface GitSnapshot {
  available: boolean;
  message?: string;
  repo?: string;
  defaultBranch?: string;
  branches: GitBranch[];
  commits: GitCommit[];
}
