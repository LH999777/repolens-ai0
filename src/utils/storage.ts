import type { AnalysisResponse } from '../types';

const API_KEY_STORAGE_KEY = 'repolens_session_gemini_key';
const CACHE_PREFIX = 'repolens_analysis_cache_v1:';

export interface PresetRepo {
  slug: string;
  label: string;
  language: string;
  tagline: string;
}

export const PRESET_REPOS: PresetRepo[] = [
  {
    slug: 'pallets/flask',
    label: 'pallets/flask',
    language: 'Python',
    tagline: 'WSGI web microframework',
  },
  {
    slug: 'tiangolo/fastapi',
    label: 'tiangolo/fastapi',
    language: 'Python',
    tagline: 'Async OpenAPI web framework',
  },
  {
    slug: 'expressjs/express',
    label: 'expressjs/express',
    language: 'JavaScript',
    tagline: 'Minimalist Node.js HTTP framework',
  },
  {
    slug: 'pmndrs/zustand',
    label: 'pmndrs/zustand',
    language: 'TypeScript',
    tagline: 'Compact React state management',
  },
];

export function normalizeRepoSlug(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname !== 'github.com' && parsed.hostname !== 'www.github.com') {
        return null;
      }
      candidate = parsed.pathname.replace(/^\/+/, '');
    } catch {
      return null;
    }
  } else if (/^(?:www\.)?github\.com\//i.test(candidate)) {
    candidate = candidate.replace(/^(?:www\.)?github\.com\//i, '');
  }

  const parts = candidate.split('/').filter(Boolean);
  if (parts.length < 2) return null;

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!owner || !repo) return null;
  return `${owner}/${repo}`.toLowerCase();
}

export function getSessionApiKey(): string {
  try {
    return window.sessionStorage.getItem(API_KEY_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setSessionApiKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      window.sessionStorage.setItem(API_KEY_STORAGE_KEY, trimmed);
    } else {
      window.sessionStorage.removeItem(API_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction in private iframes
  }
}

export function getCachedAnalysis(slug: string): AnalysisResponse | null {
  try {
    const raw = window.sessionStorage.getItem(`${CACHE_PREFIX}${slug.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AnalysisResponse;
    if (!parsed?.repo?.fullName || !parsed?.analysis?.project_name) {
      return null;
    }
    return { ...parsed, fromCache: true };
  } catch {
    return null;
  }
}

export function saveCachedAnalysis(data: AnalysisResponse): void {
  try {
    const key = `${CACHE_PREFIX}${data.repo.fullName.toLowerCase()}`;
    window.sessionStorage.setItem(key, JSON.stringify({ ...data, fromCache: false }));
  } catch {
    // If sessionStorage quota is full, clear older cache entries and retry once
    try {
      const cacheKeys: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) cacheKeys.push(k);
      }
      if (cacheKeys.length > 0) {
        window.sessionStorage.removeItem(cacheKeys[0]);
        window.sessionStorage.setItem(
          `${CACHE_PREFIX}${data.repo.fullName.toLowerCase()}`,
          JSON.stringify({ ...data, fromCache: false }),
        );
      }
    } catch {
      // Ignore if still full
    }
  }
}

export function listCachedRepoSlugs(): string[] {
  const slugs: string[] = [];
  try {
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) {
        slugs.push(key.slice(CACHE_PREFIX.length));
      }
    }
  } catch {
    return [];
  }
  return slugs.sort();
}

export function clearAnalysisCache(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) {
        toRemove.push(key);
      }
    }
    toRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // Ignore
  }
}
