import type {
  AnalysisResponse,
  ApiErrorPayload,
  ApiStatusResponse,
  FileContentResponse,
  ModelAttemptLog,
  QAChatMessage,
} from '../types';
import { getSessionApiKey } from './storage';

export class ApiRequestError extends Error {
  httpStatus: number;
  code?: string;
  stage?: string;
  details?: string;
  modelAttempts?: ModelAttemptLog[];

  constructor(params: {
    message: string;
    httpStatus: number;
    code?: string;
    stage?: string;
    details?: string;
    modelAttempts?: ModelAttemptLog[];
  }) {
    super(params.message);
    this.name = 'ApiRequestError';
    this.httpStatus = params.httpStatus;
    this.code = params.code;
    this.stage = params.stage;
    this.details = params.details;
    this.modelAttempts = params.modelAttempts;
  }
}

export function formatClientError(err: unknown): string {
  if (err instanceof ApiRequestError) {
    const prefix = err.httpStatus
      ? `HTTP ${err.httpStatus}${err.code ? ` (${err.code})` : ''}: `
      : '';
    return `${prefix}${err.message}`;
  }
  return err instanceof Error ? err.message : 'An unexpected error occurred.';
}

function buildHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const sessionKey = getSessionApiKey();
  if (sessionKey) {
    headers['X-Gemini-Api-Key'] = sessionKey;
  }
  return headers;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiRequestError({
        message: `Request timed out after ${Math.round(timeoutMs / 1000)}s without a response from the server.`,
        httpStatus: 504,
        code: 'CLIENT_TIMEOUT',
      });
    }
    throw new ApiRequestError({
      message: err instanceof Error ? err.message : 'Network connection failed.',
      httpStatus: 0,
      code: 'NETWORK_ERROR',
    });
  } finally {
    clearTimeout(timer);
  }

  const rawText = await res.text();
  let parsed: (T & Partial<ApiErrorPayload>) | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as T & Partial<ApiErrorPayload>;
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const serverErr = parsed as Partial<ApiErrorPayload> | null;
    const fallbackSnippet = rawText.replace(/<[^>]+>/g, ' ').trim().slice(0, 220);
    throw new ApiRequestError({
      message:
        serverErr?.error ||
        fallbackSnippet ||
        `Server returned HTTP ${res.status} ${res.statusText || ''}`.trim(),
      httpStatus: serverErr?.httpStatus ?? res.status,
      code: serverErr?.code || `HTTP_${res.status}`,
      stage: serverErr?.stage,
      details: serverErr?.details,
      modelAttempts: serverErr?.modelAttempts,
    });
  }

  if (!parsed) {
    throw new ApiRequestError({
      message: `Server returned an unreadable response (HTTP ${res.status}).`,
      httpStatus: res.status,
      code: 'INVALID_RESPONSE',
    });
  }

  return parsed;
}

export async function fetchApiStatus(): Promise<ApiStatusResponse> {
  return fetchJsonWithTimeout<ApiStatusResponse>('/api/status', { method: 'GET' }, 8000);
}

export async function requestRepoAnalysis(repoUrl: string): Promise<AnalysisResponse> {
  return fetchJsonWithTimeout<AnalysisResponse>(
    '/api/analyze',
    {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({ repoUrl }),
    },
    75000,
  );
}

export async function requestFileContent(params: {
  owner: string;
  repo: string;
  branch: string;
  path: string;
}): Promise<FileContentResponse> {
  return fetchJsonWithTimeout<FileContentResponse>(
    '/api/file-content',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    },
    12000,
  );
}

export async function requestFileExplanation(params: {
  repoFullName: string;
  architectureSummary: string;
  filePath: string;
  fileContent: string;
}): Promise<{ explanation: string; model?: string; latencyMs: number }> {
  return fetchJsonWithTimeout<{ explanation: string; model?: string; latencyMs: number }>(
    '/api/explain-file',
    {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify(params),
    },
    45000,
  );
}

export async function requestCodebaseAnswer(params: {
  question: string;
  data: AnalysisResponse;
  activeFile?: { path: string; content: string } | null;
  history: QAChatMessage[];
}): Promise<{ answer: string; model?: string; latencyMs: number }> {
  return fetchJsonWithTimeout<{ answer: string; model?: string; latencyMs: number }>(
    '/api/ask',
    {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({
        question: params.question,
        history: params.history.map((m) => ({ role: m.role, content: m.content })),
        context: {
          repoFullName: params.data.repo.fullName,
          oneLiner: params.data.analysis.one_liner,
          architectureSummary: params.data.analysis.architecture_summary,
          techStack: params.data.analysis.tech_stack,
          keyFiles: params.data.analysis.key_files,
          executionFlow: params.data.analysis.execution_flow,
          fileTreeSample: params.data.fileTree
            .filter((n) => n.type === 'blob')
            .slice(0, 140)
            .map((n) => n.path),
          activeFile: params.activeFile || null,
        },
      }),
    },
    45000,
  );
}
