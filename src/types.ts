export type ComplexityLevel = 'High' | 'Medium' | 'Low';

export interface TechStackItem {
  name: string;
  category: string;
  role: string;
}

export interface KeyFileItem {
  path: string;
  purpose: string;
  complexity: ComplexityLevel;
}

export interface ArchitectureAnalysis {
  project_name: string;
  one_liner: string;
  architecture_summary: string;
  tech_stack: TechStackItem[];
  mermaid_diagram: string;
  key_files: KeyFileItem[];
  execution_flow: string[];
  setup_commands: string[];
  onboarding_tips: string[];
}

export interface FileTreeNode {
  path: string;
  type: 'blob' | 'tree';
  size?: number;
}

export interface RepoMetadata {
  owner: string;
  repo: string;
  fullName: string;
  description: string;
  defaultBranch: string;
  stars: number;
  forks: number;
  language: string;
  htmlUrl: string;
  topics: string[];
}

export interface ModelAttemptLog {
  model: string;
  attempt: number;
  httpStatus?: number;
  code?: string;
  message: string;
  durationMs: number;
}

export interface ApiErrorPayload {
  error: string;
  httpStatus?: number;
  code?: string;
  stage?: string;
  details?: string;
  modelAttempts?: ModelAttemptLog[];
}

export interface AnalysisResponse {
  repo: RepoMetadata;
  analysis: ArchitectureAnalysis;
  fileTree: FileTreeNode[];
  totalFilesInRepo: number;
  analyzedKeyFiles: string[];
  latencyMs: number;
  githubRateLimited: boolean;
  fallbackNotice?: string;
  model: string;
  modelFallbackNotice?: string;
  analyzedAt: string;
  fromCache?: boolean;
}

export interface FileContentResponse {
  path: string;
  content: string;
  truncated: boolean;
  size: number;
  githubUrl: string;
}

export interface QAChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  latencyMs?: number;
}

export interface ApiStatusResponse {
  hasServerKey: boolean;
  model: string;
}
