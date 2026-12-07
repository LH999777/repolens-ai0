import type { FileTreeNode, RepoMetadata } from '../src/types.ts';

export const GITHUB_FETCH_TIMEOUT_MS = 8000;

export interface FetchedFileSnippet {
  path: string;
  content: string;
  truncated: boolean;
}

export interface RepositoryContext {
  repo: RepoMetadata;
  fileTree: FileTreeNode[];
  totalFilesInRepo: number;
  keyFileSnippets: FetchedFileSnippet[];
  githubRateLimited: boolean;
  fallbackNotice?: string;
}

const OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_REGEX = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_REGEX = /^[A-Za-z0-9._/-]{1,120}$/;

const IGNORED_PATH_SEGMENTS = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  '__pycache__/',
  '.venv/',
  'venv/',
  'vendor/',
  '.next/',
  'coverage/',
  '.pytest_cache/',
  '.mypy_cache/',
  'docs/_build/',
];

const IGNORED_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.svg',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.mp4',
  '.mp3',
  '.zip',
  '.tar',
  '.gz',
  '.pdf',
  '.pyc',
  '.lock',
  '.min.js',
  '.min.css',
];

const FALLBACK_CANDIDATE_FILES = [
  'README.md',
  'readme.md',
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'setup.py',
  'Cargo.toml',
  'go.mod',
  'src/index.ts',
  'src/index.js',
  'src/main.ts',
  'src/app.ts',
  'src/vanilla.ts',
  'src/react.ts',
  'index.js',
  'lib/express.js',
  'lib/application.js',
  'src/flask/app.py',
  'src/flask/__init__.py',
  'fastapi/applications.py',
  'fastapi/__init__.py',
  'app.py',
  'main.py',
  'server.ts',
];

export class GitHubFetchError extends Error {
  httpStatus: number;
  code: string;

  constructor(message: string, httpStatus: number, code: string) {
    super(message);
    this.name = 'GitHubFetchError';
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

export function parseGitHubRepo(rawInput: string): { owner: string; repo: string } | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 300) {
    return null;
  }

  let candidate = trimmed;

  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      const hostname = parsed.hostname.toLowerCase();
      if (hostname !== 'github.com' && hostname !== 'www.github.com') {
        return null;
      }
      candidate = parsed.pathname.replace(/^\/+/, '');
    } catch {
      return null;
    }
  } else if (/^(?:www\.)?github\.com\//i.test(candidate)) {
    candidate = candidate.replace(/^(?:www\.)?github\.com\//i, '');
  }

  const segments = candidate.split('/').filter(Boolean);
  if (segments.length < 2) {
    return null;
  }

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');

  if (!OWNER_REGEX.test(owner) || !REPO_REGEX.test(repo) || repo === '.' || repo === '..') {
    return null;
  }

  return { owner, repo };
}

export function validateRepoPath(filePath: string): string | null {
  const normalized = filePath.trim();
  if (
    !normalized ||
    normalized.length > 400 ||
    normalized.startsWith('/') ||
    normalized.includes('\\') ||
    normalized.includes('\0') ||
    normalized.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')
  ) {
    return null;
  }
  return normalized;
}

export function validateBranch(branch: string): string | null {
  const cleaned = branch.trim();
  if (!cleaned || !BRANCH_REGEX.test(cleaned) || cleaned.includes('..') || cleaned.startsWith('/')) {
    return null;
  }
  return cleaned;
}

function buildGitHubApiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RepoLens-AI/1.0',
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = GITHUB_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new GitHubFetchError(
        `GitHub request timed out after ${Math.round(timeoutMs / 1000)}s.`,
        504,
        'GITHUB_TIMEOUT',
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function encodeRepoFilePath(filePath: string): string {
  return filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

async function fetchRawGitHubFile(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  maxChars = 4800,
  timeoutMs = GITHUB_FETCH_TIMEOUT_MS,
): Promise<FetchedFileSnippet | null> {
  const safePath = validateRepoPath(filePath);
  const safeBranch = validateBranch(branch);
  if (!safePath || !safeBranch) return null;

  const url = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeRepoFilePath(safeBranch)}/${encodeRepoFilePath(safePath)}`;
  try {
    const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'RepoLens-AI/1.0' } }, timeoutMs);
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || text.includes('\u0000')) return null;

    const truncated = text.length > maxChars;
    return {
      path: safePath,
      content: truncated ? `${text.slice(0, maxChars)}\n... [truncated]` : text,
      truncated,
    };
  } catch {
    return null;
  }
}

function isIgnoredPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  if (IGNORED_PATH_SEGMENTS.some((seg) => lower.includes(seg))) {
    return true;
  }
  if (IGNORED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return true;
  }
  return false;
}

function scoreKeyFileCandidate(filePath: string): number {
  const lower = filePath.toLowerCase();
  const depth = filePath.split('/').length - 1;

  if (lower === 'readme.md' || lower === 'readme.rst' || lower === 'readme.txt') return 120;
  if (
    lower === 'package.json' ||
    lower === 'pyproject.toml' ||
    lower === 'requirements.txt' ||
    lower === 'cargo.toml' ||
    lower === 'go.mod' ||
    lower === 'setup.py' ||
    lower === 'composer.json'
  ) {
    return 110;
  }
  if (lower === 'dockerfile' || lower === 'docker-compose.yml' || lower === 'makefile') return 75;

  if (
    lower.startsWith('test') ||
    lower.includes('/test') ||
    lower.includes('tests/') ||
    lower.includes('spec.') ||
    lower.includes('.test.') ||
    lower.startsWith('docs/') ||
    lower.startsWith('examples/') ||
    lower.startsWith('.github/')
  ) {
    return -20;
  }

  const filename = lower.split('/').pop() ?? '';
  const entryFilePatterns = [
    'app.py',
    'applications.py',
    'main.py',
    '__init__.py',
    'cli.py',
    'routing.py',
    'router.py',
    'server.ts',
    'server.js',
    'index.ts',
    'index.tsx',
    'index.js',
    'main.ts',
    'main.tsx',
    'app.ts',
    'app.tsx',
    'express.js',
    'application.js',
    'vanilla.ts',
    'react.ts',
    'store.ts',
    'main.go',
    'lib.rs',
    'main.rs',
  ];

  if (entryFilePatterns.includes(filename)) {
    return Math.max(40, 100 - depth * 12);
  }

  if (
    (lower.startsWith('src/') || lower.startsWith('lib/') || depth <= 2) &&
    /\.(ts|tsx|js|jsx|py|go|rs|java|rb)$/.test(lower)
  ) {
    return Math.max(15, 65 - depth * 10);
  }

  return 0;
}

function inferFallbackMetadata(
  repoMeta: RepoMetadata,
  snippets: FetchedFileSnippet[],
): RepoMetadata {
  const next = { ...repoMeta };

  // Infer primary language if metadata was unavailable
  if (next.language === 'Unknown') {
    const paths = snippets.map((s) => s.path.toLowerCase());
    if (paths.some((p) => p.endsWith('.ts') || p.endsWith('.tsx'))) {
      next.language = 'TypeScript';
    } else if (paths.some((p) => p.endsWith('.py') || p === 'pyproject.toml' || p === 'requirements.txt')) {
      next.language = 'Python';
    } else if (paths.some((p) => p.endsWith('.js') || p === 'package.json')) {
      next.language = 'JavaScript';
    } else if (paths.some((p) => p === 'cargo.toml' || p.endsWith('.rs'))) {
      next.language = 'Rust';
    } else if (paths.some((p) => p === 'go.mod' || p.endsWith('.go'))) {
      next.language = 'Go';
    }
  }

  // Infer description from package.json, pyproject.toml, or README
  if (!next.description) {
    const pkg = snippets.find((s) => s.path.toLowerCase() === 'package.json');
    if (pkg) {
      try {
        const parsed = JSON.parse(pkg.content) as { description?: string };
        if (parsed.description) next.description = parsed.description;
      } catch {
        // Ignore truncated JSON
      }
    }
  }

  if (!next.description) {
    const pyproject = snippets.find((s) => s.path.toLowerCase() === 'pyproject.toml');
    if (pyproject) {
      const match = pyproject.content.match(/^\s*description\s*=\s*["']([^"']+)["']/m);
      if (match?.[1]) next.description = match[1];
    }
  }

  if (!next.description) {
    const readme = snippets.find((s) => s.path.toLowerCase().startsWith('readme'));
    if (readme) {
      const firstLine = readme.content
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 20 && !l.startsWith('#') && !l.startsWith('![') && !l.startsWith('<'));
      if (firstLine) next.description = firstLine.slice(0, 180);
    }
  }

  return next;
}

function buildFallbackFileTree(snippets: FetchedFileSnippet[]): FileTreeNode[] {
  const dirSet = new Set<string>();
  for (const snippet of snippets) {
    const parts = snippet.path.split('/');
    for (let i = 1; i < parts.length; i++) {
      dirSet.add(parts.slice(0, i).join('/'));
    }
  }
  return [
    ...Array.from(dirSet).map((dirPath) => ({ path: dirPath, type: 'tree' as const })),
    ...snippets.map((snippet) => ({
      path: snippet.path,
      type: 'blob' as const,
      size: snippet.content.length,
    })),
  ];
}

export async function fetchRepositoryContext(
  owner: string,
  repo: string,
): Promise<RepositoryContext> {
  const apiHeaders = buildGitHubApiHeaders();
  let githubRateLimited = false;
  let fallbackNotice: string | undefined;

  let repoMeta: RepoMetadata = {
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    description: '',
    defaultBranch: 'main',
    stars: 0,
    forks: 0,
    language: 'Unknown',
    htmlUrl: `https://github.com/${owner}/${repo}`,
    topics: [],
  };

  // 1. Fetch repository metadata from GitHub REST API (strict 8s timeout)
  try {
    const metaRes = await fetchWithTimeout(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      { headers: apiHeaders },
      GITHUB_FETCH_TIMEOUT_MS,
    );

    if (metaRes.status === 404) {
      throw new GitHubFetchError(
        `GitHub repository "${owner}/${repo}" was not found or is private (HTTP 404).`,
        404,
        'GITHUB_NOT_FOUND',
      );
    }

    if (metaRes.status === 403 || metaRes.status === 429) {
      githubRateLimited = true;
      fallbackNotice = `GitHub REST API rate-limited (HTTP ${metaRes.status}) — switched to direct raw metadata & file-tree fallback.`;
    } else if (!metaRes.ok) {
      githubRateLimited = true;
      fallbackNotice = `GitHub metadata request returned HTTP ${metaRes.status} — switched to direct raw file fallback.`;
    } else {
      const data = (await metaRes.json()) as {
        full_name?: string;
        description?: string | null;
        default_branch?: string;
        stargazers_count?: number;
        forks_count?: number;
        language?: string | null;
        html_url?: string;
        topics?: string[];
      };

      repoMeta = {
        owner,
        repo,
        fullName: data.full_name || `${owner}/${repo}`,
        description: data.description || '',
        defaultBranch: data.default_branch || 'main',
        stars: data.stargazers_count ?? 0,
        forks: data.forks_count ?? 0,
        language: data.language || 'Unknown',
        htmlUrl: data.html_url || `https://github.com/${owner}/${repo}`,
        topics: Array.isArray(data.topics) ? data.topics.slice(0, 8) : [],
      };
    }
  } catch (err) {
    if (err instanceof GitHubFetchError && err.httpStatus === 404) {
      throw err;
    }
    githubRateLimited = true;
    const reason =
      err instanceof GitHubFetchError
        ? err.message
        : 'GitHub metadata fetch failed or timed out after 8s';
    fallbackNotice = `${reason} — switched to direct raw metadata & file-tree fallback.`;
  }

  // 2. Fetch recursive file tree (strict 8s timeout)
  let fileTree: FileTreeNode[] = [];
  let totalFilesInRepo = 0;

  if (!githubRateLimited) {
    try {
      const treeRes = await fetchWithTimeout(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(repoMeta.defaultBranch)}?recursive=1`,
        { headers: apiHeaders },
        GITHUB_FETCH_TIMEOUT_MS,
      );

      if (treeRes.status === 403 || treeRes.status === 429) {
        githubRateLimited = true;
        fallbackNotice = `GitHub tree API rate-limited (HTTP ${treeRes.status}) — switched to direct raw file-tree fallback.`;
      } else if (!treeRes.ok) {
        githubRateLimited = true;
        fallbackNotice = `GitHub tree API returned HTTP ${treeRes.status} — switched to direct raw file-tree fallback.`;
      } else {
        const treeData = (await treeRes.json()) as {
          tree?: Array<{ path?: string; type?: string; size?: number }>;
        };

        const rawItems = Array.isArray(treeData.tree) ? treeData.tree : [];
        totalFilesInRepo = rawItems.filter((item) => item.type === 'blob').length;

        fileTree = rawItems
          .filter(
            (item): item is { path: string; type: 'blob' | 'tree'; size?: number } =>
              typeof item.path === 'string' &&
              item.path.length > 0 &&
              (item.type === 'blob' || item.type === 'tree') &&
              !isIgnoredPath(item.path),
          )
          .slice(0, 600)
          .map((item) => ({
            path: item.path,
            type: item.type,
            size: item.size,
          }));
      }
    } catch (err) {
      githubRateLimited = true;
      const reason =
        err instanceof GitHubFetchError
          ? err.message
          : 'GitHub tree request timed out after 8s';
      fallbackNotice = `${reason} — switched to direct raw file-tree fallback.`;
    }
  }

  // 3. Fetch key files in parallel (each capped at 8s)
  let keyFileSnippets: FetchedFileSnippet[] = [];

  if (fileTree.length > 0) {
    const blobs = fileTree.filter((node) => node.type === 'blob');
    const ranked = blobs
      .map((node) => ({
        path: node.path,
        score: scoreKeyFileCandidate(node.path),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((entry) => entry.path);

    const fetched = await Promise.all(
      ranked.map((filePath) =>
        fetchRawGitHubFile(
          owner,
          repo,
          repoMeta.defaultBranch,
          filePath,
          filePath.toLowerCase().startsWith('readme') ? 6500 : 4200,
          GITHUB_FETCH_TIMEOUT_MS,
        ),
      ),
    );
    keyFileSnippets = fetched.filter((item): item is FetchedFileSnippet => item !== null);
  } else {
    // Fallback mode when GitHub REST API is rate-limited or timed out
    let activeBranch = repoMeta.defaultBranch;
    const [probeMain, probeMaster] = await Promise.all([
      fetchRawGitHubFile(owner, repo, 'main', 'README.md', 6000, GITHUB_FETCH_TIMEOUT_MS),
      fetchRawGitHubFile(owner, repo, 'master', 'README.md', 6000, GITHUB_FETCH_TIMEOUT_MS),
    ]);

    if (probeMain) {
      activeBranch = 'main';
      keyFileSnippets.push(probeMain);
    } else if (probeMaster) {
      activeBranch = 'master';
      keyFileSnippets.push(probeMaster);
    }
    repoMeta.defaultBranch = activeBranch;

    const remainingCandidates = FALLBACK_CANDIDATE_FILES.filter((p) => p !== 'README.md');
    const probed = await Promise.all(
      remainingCandidates.map((filePath) =>
        fetchRawGitHubFile(owner, repo, activeBranch, filePath, 4000, GITHUB_FETCH_TIMEOUT_MS),
      ),
    );

    const foundSnippets = probed.filter((item): item is FetchedFileSnippet => item !== null);
    keyFileSnippets = [...keyFileSnippets, ...foundSnippets].slice(0, 8);

    if (keyFileSnippets.length === 0) {
      throw new GitHubFetchError(
        `Could not read public files from "${owner}/${repo}" within 8s. Verify the repository exists and is public, or add GITHUB_TOKEN if GitHub rate limits are active.`,
        502,
        'GITHUB_UNREACHABLE',
      );
    }

    repoMeta = inferFallbackMetadata(repoMeta, keyFileSnippets);
    fileTree = buildFallbackFileTree(keyFileSnippets);
    totalFilesInRepo = keyFileSnippets.length;
  }

  return {
    repo: repoMeta,
    fileTree,
    totalFilesInRepo,
    keyFileSnippets,
    githubRateLimited,
    fallbackNotice,
  };
}

export async function fetchSingleFileContent(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
): Promise<{
  path: string;
  content: string;
  truncated: boolean;
  size: number;
  githubUrl: string;
}> {
  if (!OWNER_REGEX.test(owner) || !REPO_REGEX.test(repo)) {
    throw new GitHubFetchError('Invalid repository identifier.', 400, 'INVALID_REPO');
  }
  const safeBranch = validateBranch(branch);
  const safePath = validateRepoPath(filePath);
  if (!safeBranch || !safePath) {
    throw new GitHubFetchError('Invalid branch or file path.', 400, 'INVALID_PATH');
  }

  const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeRepoFilePath(safeBranch)}/${encodeRepoFilePath(safePath)}`;
  const res = await fetchWithTimeout(
    rawUrl,
    { headers: { 'User-Agent': 'RepoLens-AI/1.0' } },
    GITHUB_FETCH_TIMEOUT_MS,
  );

  if (!res.ok) {
    throw new GitHubFetchError(
      `Could not load "${safePath}" from GitHub (HTTP ${res.status}).`,
      res.status,
      'GITHUB_FILE_ERROR',
    );
  }

  const fullText = await res.text();
  if (fullText.includes('\u0000')) {
    return {
      path: safePath,
      content: '// Binary file preview is not supported. Open directly on GitHub to inspect.',
      truncated: false,
      size: fullText.length,
      githubUrl: `https://github.com/${owner}/${repo}/blob/${safeBranch}/${safePath}`,
    };
  }

  const MAX_PREVIEW_CHARS = 80000;
  const truncated = fullText.length > MAX_PREVIEW_CHARS;
  return {
    path: safePath,
    content: truncated
      ? `${fullText.slice(0, MAX_PREVIEW_CHARS)}\n\n// ... preview truncated at 80KB`
      : fullText,
    truncated,
    size: fullText.length,
    githubUrl: `https://github.com/${owner}/${repo}/blob/${safeBranch}/${safePath}`,
  };
}
