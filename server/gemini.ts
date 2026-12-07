import { GoogleGenAI, Type, type GenerateContentResponse } from '@google/genai';
import type {
  ArchitectureAnalysis,
  ComplexityLevel,
  ModelAttemptLog,
} from '../src/types.ts';
import type { RepositoryContext } from './github.ts';

export const GEMINI_MODEL = 'gemini-3.8-flash';
export const GEMINI_FALLBACK_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

const PRIMARY_ATTEMPT_TIMEOUT_MS = 18000;
const FALLBACK_ATTEMPT_TIMEOUT_MS = 22000;

export class MissingApiKeyError extends Error {
  httpStatus = 400;
  code = 'MISSING_API_KEY';

  constructor() {
    super(
      'No Gemini API key is configured. Enter a session Gemini API key in the studio toolbar or configure GEMINI_API_KEY on the server.',
    );
    this.name = 'MissingApiKeyError';
  }
}

export class GeminiRequestError extends Error {
  httpStatus: number;
  code: string;
  modelAttempts: ModelAttemptLog[];

  constructor(
    message: string,
    httpStatus: number,
    code: string,
    modelAttempts: ModelAttemptLog[],
  ) {
    super(message);
    this.name = 'GeminiRequestError';
    this.httpStatus = httpStatus;
    this.code = code;
    this.modelAttempts = modelAttempts;
  }
}

export function hasServerGeminiKey(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function createGeminiClient(overrideKey?: string): GoogleGenAI {
  const candidate = overrideKey?.trim();
  const envKey = process.env.GEMINI_API_KEY?.trim();
  const resolvedKey =
    candidate || (envKey && envKey !== 'MY_GEMINI_API_KEY' ? envKey : '');

  if (!resolvedKey) {
    throw new MissingApiKeyError();
  }

  return new GoogleGenAI({
    apiKey: resolvedKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseUpstreamGeminiError(err: unknown): {
  httpStatus: number;
  code: string;
  message: string;
} {
  const fallbackMsg = err instanceof Error ? err.message : String(err);

  // Detect our local timeout sentinel
  if (err instanceof Error && err.name === 'GeminiTimeoutError') {
    return {
      httpStatus: 504,
      code: 'DEADLINE_EXCEEDED',
      message: err.message,
    };
  }

  // @google/genai SDK often attaches `.status` or embeds JSON inside `.message`
  let httpStatus =
    typeof (err as { status?: unknown })?.status === 'number'
      ? (err as { status: number }).status
      : 0;
  let code = '';
  let message = fallbackMsg;

  try {
    const jsonStart = fallbackMsg.indexOf('{');
    if (jsonStart !== -1) {
      const parsed = JSON.parse(fallbackMsg.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') httpStatus = parsed.error.code;
        if (typeof parsed.error.status === 'string') code = parsed.error.status;
        if (typeof parsed.error.message === 'string') message = parsed.error.message;
      }
    }
  } catch {
    // Keep raw message if not JSON
  }

  if (!httpStatus) {
    if (/503|UNAVAILABLE/i.test(fallbackMsg)) httpStatus = 503;
    else if (/504|DEADLINE_EXCEEDED|timed out/i.test(fallbackMsg)) httpStatus = 504;
    else if (/429|RESOURCE_EXHAUSTED/i.test(fallbackMsg)) httpStatus = 429;
    else if (/401|API_KEY_INVALID|UNAUTHENTICATED/i.test(fallbackMsg)) httpStatus = 401;
    else if (/403|PERMISSION_DENIED/i.test(fallbackMsg)) httpStatus = 403;
    else if (/404|NOT_FOUND/i.test(fallbackMsg)) httpStatus = 404;
    else if (/400|INVALID_ARGUMENT/i.test(fallbackMsg)) httpStatus = 400;
    else httpStatus = 500;
  }

  if (!code) {
    if (httpStatus === 503) code = 'UNAVAILABLE';
    else if (httpStatus === 504) code = 'DEADLINE_EXCEEDED';
    else if (httpStatus === 429) code = 'RESOURCE_EXHAUSTED';
    else if (httpStatus === 401) code = 'API_KEY_INVALID';
    else if (httpStatus === 403) code = 'PERMISSION_DENIED';
    else if (httpStatus === 404) code = 'NOT_FOUND';
    else code = `HTTP_${httpStatus}`;
  }

  return { httpStatus, code, message };
}

function isRetryableOrFallbackStatus(httpStatus: number, code: string): boolean {
  return (
    httpStatus === 503 ||
    httpStatus === 504 ||
    httpStatus === 500 ||
    httpStatus === 502 ||
    httpStatus === 429 ||
    httpStatus === 404 ||
    code === 'UNAVAILABLE' ||
    code === 'DEADLINE_EXCEEDED' ||
    code === 'INTERNAL'
  );
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  modelName: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error(
        `Model "${modelName}" timed out after ${Math.round(timeoutMs / 1000)}s.`,
      );
      err.name = 'GeminiTimeoutError';
      reject(err);
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ResilientCallResult {
  response: GenerateContentResponse;
  modelUsed: string;
  modelFallbackNotice?: string;
  attempts: ModelAttemptLog[];
}

async function generateContentWithRetryAndFallback(
  ai: GoogleGenAI,
  buildRequest: (model: string) => Parameters<GoogleGenAI['models']['generateContent']>[0],
): Promise<ResilientCallResult> {
  const plan: Array<{ model: string; attempt: number; timeoutMs: number; delayBeforeMs: number }> = [
    { model: GEMINI_MODEL, attempt: 1, timeoutMs: PRIMARY_ATTEMPT_TIMEOUT_MS, delayBeforeMs: 0 },
    { model: GEMINI_MODEL, attempt: 2, timeoutMs: PRIMARY_ATTEMPT_TIMEOUT_MS, delayBeforeMs: 800 },
    {
      model: GEMINI_FALLBACK_MODELS[0],
      attempt: 1,
      timeoutMs: FALLBACK_ATTEMPT_TIMEOUT_MS,
      delayBeforeMs: 300,
    },
    {
      model: GEMINI_FALLBACK_MODELS[1],
      attempt: 1,
      timeoutMs: FALLBACK_ATTEMPT_TIMEOUT_MS,
      delayBeforeMs: 300,
    },
  ];

  const attempts: ModelAttemptLog[] = [];
  let lastError: { httpStatus: number; code: string; message: string } = {
    httpStatus: 500,
    code: 'UNKNOWN',
    message: 'Gemini request failed.',
  };

  for (const step of plan) {
    if (step.delayBeforeMs > 0) {
      await sleep(step.delayBeforeMs);
    }

    const startedAt = Date.now();
    try {
      const response = await withTimeout(
        ai.models.generateContent(buildRequest(step.model)),
        step.timeoutMs,
        step.model,
      );

      let modelFallbackNotice: string | undefined;
      if (step.model !== GEMINI_MODEL && attempts.length > 0) {
        const firstFailure = attempts[0];
        modelFallbackNotice = `${GEMINI_MODEL} returned HTTP ${firstFailure.httpStatus ?? 503} (${firstFailure.code || 'UNAVAILABLE'}) — completed automatically using ${step.model}.`;
      }

      return {
        response,
        modelUsed: step.model,
        modelFallbackNotice,
        attempts,
      };
    } catch (err) {
      const parsed = parseUpstreamGeminiError(err);
      lastError = parsed;
      attempts.push({
        model: step.model,
        attempt: step.attempt,
        httpStatus: parsed.httpStatus,
        code: parsed.code,
        message: parsed.message,
        durationMs: Date.now() - startedAt,
      });

      // Do not retry/fallback on auth/bad-key errors — fail fast with exact status
      if (!isRetryableOrFallbackStatus(parsed.httpStatus, parsed.code)) {
        throw new GeminiRequestError(
          parsed.message,
          parsed.httpStatus,
          parsed.code,
          attempts,
        );
      }

      // If 404 on primary, skip retry #2 of primary and jump straight to fallback models
      if (parsed.httpStatus === 404 && step.model === GEMINI_MODEL && step.attempt === 1) {
        continue;
      }
    }
  }

  throw new GeminiRequestError(
    `${lastError.message} (after ${attempts.length} attempts across ${GEMINI_MODEL} and fallback models)`,
    lastError.httpStatus,
    lastError.code,
    attempts,
  );
}

function cleanMermaidSyntax(rawDiagram: string): string {
  let cleaned = (rawDiagram || '').trim();
  cleaned = cleaned
    .replace(/^```(?:mermaid)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    return 'graph TD\n  A["Repository Entry"] --> B["Core Modules"]';
  }

  if (!/^(graph|flowchart)\s+(TD|TB|LR|RL|BT)/i.test(cleaned)) {
    cleaned = `graph TD\n${cleaned}`;
  }

  return cleaned;
}

function normalizeComplexity(value: unknown): ComplexityLevel {
  if (typeof value === 'string') {
    const lower = value.toLowerCase();
    if (lower.includes('high')) return 'High';
    if (lower.includes('low')) return 'Low';
  }
  return 'Medium';
}

export async function analyzeRepositoryWithGemini(
  ctx: RepositoryContext,
  overrideKey?: string,
): Promise<{
  analysis: ArchitectureAnalysis;
  modelUsed: string;
  modelFallbackNotice?: string;
}> {
  const ai = createGeminiClient(overrideKey);

  const treeLines = ctx.fileTree
    .slice(0, 220)
    .map((node) => (node.type === 'tree' ? `${node.path}/` : node.path))
    .join('\n');

  const filesSection = ctx.keyFileSnippets
    .map((file) => `=== FILE: ${file.path} ===\n${file.content}`)
    .join('\n\n');

  const prompt = `Analyze the public GitHub repository "${ctx.repo.fullName}" and produce a precise, developer-grade architectural breakdown grounded strictly in the provided metadata, file tree, and key source files.

REPOSITORY METADATA:
- Full Name: ${ctx.repo.fullName}
- Description: ${ctx.repo.description || 'Not provided'}
- Primary Language: ${ctx.repo.language}
- Default Branch: ${ctx.repo.defaultBranch}
- Stars: ${ctx.repo.stars}
- Topics: ${ctx.repo.topics.join(', ') || 'None'}
- Total Files Detected: ${ctx.totalFilesInRepo}

FILE TREE (sample):
${treeLines || 'Limited file tree due to fallback mode'}

KEY FILES CONTENT:
${filesSection}

REQUIREMENTS FOR OUTPUT:
1. "project_name": Clean human-readable project name.
2. "one_liner": Crisp 1-sentence value proposition (under 140 characters).
3. "architecture_summary": 2 to 3 focused paragraphs explaining how the system is structured, core design patterns, and module boundaries.
4. "tech_stack": 4 to 8 real technologies/libraries found in this repo with concise "name", "category" (e.g., Runtime, Framework, Build, Testing, Typing, Tooling), and "role".
5. "mermaid_diagram": Valid Mermaid "graph TD" syntax (6 to 12 nodes) depicting the real architectural components and data/control flow. Rules for valid Mermaid:
   - Start on line 1 with: graph TD
   - Use simple alphanumeric node IDs (e.g. A, B, CoreRouter, Middleware).
   - ALWAYS wrap node labels in double quotes inside square brackets, e.g. A["HTTP Request"] --> B["Router & Dispatch"]
   - Never use raw double quotes, parentheses, or backticks inside a node label.
   - Do NOT wrap in markdown code fences.
6. "key_files": 6 to 12 real files that exist in the provided file tree or key files, with "path" (exact path from the repo), "purpose" (concise 1-sentence responsibility), and "complexity" ("High", "Medium", or "Low").
7. "execution_flow": 5 to 7 numbered-style step strings describing the end-to-end runtime or request lifecycle through actual modules.
8. "setup_commands": 3 to 6 practical shell commands to clone, install, test, or run this project locally.
9. "onboarding_tips": 4 to 6 actionable tips for an engineer contributing to this codebase for the first time.`;

  const { response, modelUsed, modelFallbackNotice, attempts } =
    await generateContentWithRetryAndFallback(ai, (model) => ({
      model,
      contents: prompt,
      config: {
        systemInstruction:
          'You are a Principal Software Architect analyzing real GitHub codebases for engineering onboarding. Be accurate, concrete, and reference only real files and technologies evidenced in the repository context. Output strictly valid JSON matching the schema.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            project_name: { type: Type.STRING },
            one_liner: { type: Type.STRING },
            architecture_summary: { type: Type.STRING },
            tech_stack: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  category: { type: Type.STRING },
                  role: { type: Type.STRING },
                },
                required: ['name', 'category', 'role'],
              },
            },
            mermaid_diagram: { type: Type.STRING },
            key_files: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  path: { type: Type.STRING },
                  purpose: { type: Type.STRING },
                  complexity: {
                    type: Type.STRING,
                    enum: ['High', 'Medium', 'Low'],
                  },
                },
                required: ['path', 'purpose', 'complexity'],
              },
            },
            execution_flow: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            setup_commands: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            onboarding_tips: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: [
            'project_name',
            'one_liner',
            'architecture_summary',
            'tech_stack',
            'mermaid_diagram',
            'key_files',
            'execution_flow',
            'setup_commands',
            'onboarding_tips',
          ],
        },
      },
    }));

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new GeminiRequestError(
      `Model "${modelUsed}" returned an empty response while analyzing this repository.`,
      502,
      'EMPTY_RESPONSE',
      attempts,
    );
  }

  let parsed: Partial<ArchitectureAnalysis>;
  try {
    parsed = JSON.parse(rawText) as Partial<ArchitectureAnalysis>;
  } catch {
    throw new GeminiRequestError(
      `Model "${modelUsed}" returned malformed JSON output.`,
      502,
      'INVALID_JSON',
      attempts,
    );
  }

  return {
    analysis: {
      project_name: parsed.project_name || ctx.repo.repo,
      one_liner:
        parsed.one_liner ||
        ctx.repo.description ||
        `Architecture overview for ${ctx.repo.fullName}`,
      architecture_summary: parsed.architecture_summary || 'Architecture summary unavailable.',
      tech_stack: Array.isArray(parsed.tech_stack) ? parsed.tech_stack : [],
      mermaid_diagram: cleanMermaidSyntax(parsed.mermaid_diagram || ''),
      key_files: Array.isArray(parsed.key_files)
        ? parsed.key_files.map((file) => ({
            path: String(file.path || ''),
            purpose: String(file.purpose || ''),
            complexity: normalizeComplexity(file.complexity),
          }))
        : [],
      execution_flow: Array.isArray(parsed.execution_flow) ? parsed.execution_flow : [],
      setup_commands: Array.isArray(parsed.setup_commands) ? parsed.setup_commands : [],
      onboarding_tips: Array.isArray(parsed.onboarding_tips) ? parsed.onboarding_tips : [],
    },
    modelUsed,
    modelFallbackNotice,
  };
}

export async function explainFileWithGemini(
  params: {
    repoFullName: string;
    architectureSummary: string;
    filePath: string;
    fileContent: string;
  },
  overrideKey?: string,
): Promise<{ explanation: string; modelUsed: string }> {
  const ai = createGeminiClient(overrideKey);
  const snippet = params.fileContent.slice(0, 14000);

  const { response, modelUsed } = await generateContentWithRetryAndFallback(ai, (model) => ({
    model,
    contents: `Repository: ${params.repoFullName}
Repository Architecture Summary:
${params.architectureSummary}

Target File: ${params.filePath}
\`\`\`
${snippet}
\`\`\`

Provide a crisp, senior-engineer breakdown of this specific file in under 220 words with three short sections:
1. Role in Architecture — how this file fits into the broader project.
2. Key Symbols & Mechanics — the primary functions, classes, or exports and what they do.
3. Modification Notes — what an engineer should watch out for when editing this file.`,
    config: {
      systemInstruction:
        'You are a Principal Engineer explaining a single source file inside an open-source codebase. Be direct, specific, and grounded strictly in the provided source code.',
    },
  }));

  return {
    explanation: (response.text ?? 'Unable to generate an explanation for this file.').trim(),
    modelUsed,
  };
}

export async function askCodebaseWithGemini(
  params: {
    question: string;
    repoFullName: string;
    oneLiner: string;
    architectureSummary: string;
    techStack: Array<{ name: string; category: string; role: string }>;
    keyFiles: Array<{ path: string; purpose: string; complexity: string }>;
    executionFlow: string[];
    fileTreeSample: string[];
    activeFile?: { path: string; content: string } | null;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
  },
  overrideKey?: string,
): Promise<{ answer: string; modelUsed: string }> {
  const ai = createGeminiClient(overrideKey);

  const historyBlock = params.history
    .slice(-6)
    .map((msg) => `${msg.role === 'user' ? 'Developer' : 'RepoLens'}: ${msg.content}`)
    .join('\n\n');

  const activeFileBlock = params.activeFile
    ? `\nCURRENTLY INSPECTED FILE (${params.activeFile.path}):\n\`\`\`\n${params.activeFile.content.slice(0, 9000)}\n\`\`\``
    : '';

  const prompt = `CODEBASE CONTEXT FOR ${params.repoFullName}
One-liner: ${params.oneLiner}

Architecture Summary:
${params.architectureSummary}

Tech Stack:
${params.techStack.map((t) => `- ${t.name} (${t.category}): ${t.role}`).join('\n')}

Key Files:
${params.keyFiles.map((f) => `- ${f.path} [${f.complexity}]: ${f.purpose}`).join('\n')}

Execution Flow:
${params.executionFlow.map((step, i) => `${i + 1}. ${step}`).join('\n')}

File Tree Paths (sample):
${params.fileTreeSample.slice(0, 140).join('\n')}
${activeFileBlock}

${historyBlock ? `RECENT CONVERSATION:\n${historyBlock}\n\n` : ''}DEVELOPER QUESTION:
${params.question}`;

  const { response, modelUsed } = await generateContentWithRetryAndFallback(ai, (model) => ({
    model,
    contents: prompt,
    config: {
      systemInstruction:
        'You are RepoLens AI, an architectural guide grounded in the analyzed GitHub repository. Answer concisely (under 280 words unless a deeper trace is requested), reference real file paths wrapped in backticks, and clearly state if a specific implementation detail was not included in the inspected file snapshot.',
    },
  }));

  return {
    answer: (response.text ?? 'No answer was generated. Please try rephrasing your question.').trim(),
    modelUsed,
  };
}
