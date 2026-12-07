import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  GEMINI_MODEL,
  GeminiRequestError,
  MissingApiKeyError,
  analyzeRepositoryWithGemini,
  askCodebaseWithGemini,
  explainFileWithGemini,
  hasServerGeminiKey,
} from './server/gemini.ts';
import {
  GitHubFetchError,
  fetchRepositoryContext,
  fetchSingleFileContent,
  parseGitHubRepo,
} from './server/github.ts';
import type { AnalysisResponse, ApiErrorPayload } from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function extractSessionApiKey(req: express.Request): string | undefined {
  const headerVal = req.header('x-gemini-api-key');
  if (typeof headerVal === 'string' && headerVal.trim().length > 0) {
    return headerVal.trim();
  }
  return undefined;
}

function formatStructuredError(
  error: unknown,
  stage: string,
): { status: number; body: ApiErrorPayload } {
  if (error instanceof MissingApiKeyError) {
    return {
      status: error.httpStatus,
      body: {
        error: error.message,
        httpStatus: error.httpStatus,
        code: error.code,
        stage,
      },
    };
  }

  if (error instanceof GitHubFetchError) {
    return {
      status: error.httpStatus,
      body: {
        error: error.message,
        httpStatus: error.httpStatus,
        code: error.code,
        stage,
      },
    };
  }

  if (error instanceof GeminiRequestError) {
    const attemptSummary = error.modelAttempts
      .map(
        (a) =>
          `${a.model} #${a.attempt}: HTTP ${a.httpStatus ?? 'ERR'} ${a.code ?? ''} (${(a.durationMs / 1000).toFixed(1)}s)`,
      )
      .join(' → ');

    let userMessage = error.message;
    if (error.httpStatus === 401 || error.httpStatus === 403) {
      userMessage = `Gemini API key rejected (HTTP ${error.httpStatus} ${error.code}). Check your session API key or verify GEMINI_API_KEY in Settings > Secrets.`;
    } else if (error.httpStatus === 429) {
      userMessage = `Gemini API rate/quota limit reached (HTTP 429 ${error.code}). Wait briefly or switch to a billing-enabled key.`;
    }

    return {
      status: error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 500,
      body: {
        error: userMessage,
        httpStatus: error.httpStatus,
        code: error.code,
        stage,
        details: attemptSummary || undefined,
        modelAttempts: error.modelAttempts,
      },
    };
  }

  const rawMessage = error instanceof Error ? error.message : 'An unexpected server error occurred.';
  return {
    status: 500,
    body: {
      error: rawMessage,
      httpStatus: 500,
      code: 'INTERNAL_ERROR',
      stage,
    },
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/status', (_req, res) => {
    res.json({
      hasServerKey: hasServerGeminiKey(),
      model: GEMINI_MODEL,
    });
  });

  app.post('/api/analyze', async (req, res) => {
    const startedAt = Date.now();
    let stage = 'validate_url';
    try {
      const repoUrl = typeof req.body?.repoUrl === 'string' ? req.body.repoUrl : '';
      const parsed = parseGitHubRepo(repoUrl);
      if (!parsed) {
        res.status(400).json({
          error:
            'Enter a valid public GitHub repository URL (e.g., https://github.com/pallets/flask) or owner/repo slug.',
          httpStatus: 400,
          code: 'INVALID_GITHUB_URL',
          stage,
        } satisfies ApiErrorPayload);
        return;
      }

      const overrideKey = extractSessionApiKey(req);

      stage = 'github_fetch';
      const repoContext = await fetchRepositoryContext(parsed.owner, parsed.repo);

      stage = 'gemini_analysis';
      const { analysis, modelUsed, modelFallbackNotice } = await analyzeRepositoryWithGemini(
        repoContext,
        overrideKey,
      );

      const payload: AnalysisResponse = {
        repo: repoContext.repo,
        analysis,
        fileTree: repoContext.fileTree,
        totalFilesInRepo: repoContext.totalFilesInRepo,
        analyzedKeyFiles: repoContext.keyFileSnippets.map((f) => f.path),
        latencyMs: Date.now() - startedAt,
        githubRateLimited: repoContext.githubRateLimited,
        fallbackNotice: repoContext.fallbackNotice,
        model: modelUsed,
        modelFallbackNotice,
        analyzedAt: new Date().toISOString(),
      };

      res.json(payload);
    } catch (err) {
      const mapped = formatStructuredError(err, stage);
      res.status(mapped.status).json(mapped.body);
    }
  });

  app.post('/api/file-content', async (req, res) => {
    try {
      const owner = typeof req.body?.owner === 'string' ? req.body.owner : '';
      const repo = typeof req.body?.repo === 'string' ? req.body.repo : '';
      const branch = typeof req.body?.branch === 'string' ? req.body.branch : 'main';
      const filePath = typeof req.body?.path === 'string' ? req.body.path : '';

      const result = await fetchSingleFileContent(owner, repo, branch, filePath);
      res.json(result);
    } catch (err) {
      const mapped = formatStructuredError(err, 'github_file_fetch');
      res.status(mapped.status).json(mapped.body);
    }
  });

  app.post('/api/explain-file', async (req, res) => {
    const startedAt = Date.now();
    try {
      const repoFullName = typeof req.body?.repoFullName === 'string' ? req.body.repoFullName : '';
      const architectureSummary =
        typeof req.body?.architectureSummary === 'string' ? req.body.architectureSummary : '';
      const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath : '';
      const fileContent = typeof req.body?.fileContent === 'string' ? req.body.fileContent : '';

      if (!filePath || !fileContent) {
        res.status(400).json({
          error: 'File path and content are required to explain a file.',
          httpStatus: 400,
          code: 'INVALID_REQUEST',
          stage: 'explain_file',
        } satisfies ApiErrorPayload);
        return;
      }

      const overrideKey = extractSessionApiKey(req);
      const { explanation, modelUsed } = await explainFileWithGemini(
        { repoFullName, architectureSummary, filePath, fileContent },
        overrideKey,
      );

      res.json({
        explanation,
        model: modelUsed,
        latencyMs: Date.now() - startedAt,
      });
    } catch (err) {
      const mapped = formatStructuredError(err, 'explain_file');
      res.status(mapped.status).json(mapped.body);
    }
  });

  app.post('/api/ask', async (req, res) => {
    const startedAt = Date.now();
    try {
      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (!question || question.length > 2000) {
        res.status(400).json({
          error: 'Please enter a concise question (1 to 2,000 characters).',
          httpStatus: 400,
          code: 'INVALID_QUESTION',
          stage: 'ask_codebase',
        } satisfies ApiErrorPayload);
        return;
      }

      const ctx = req.body?.context;
      if (!ctx || typeof ctx.repoFullName !== 'string') {
        res.status(400).json({
          error: 'Analyze a repository before asking codebase questions.',
          httpStatus: 400,
          code: 'MISSING_CONTEXT',
          stage: 'ask_codebase',
        } satisfies ApiErrorPayload);
        return;
      }

      const history = Array.isArray(req.body?.history)
        ? req.body.history
            .filter(
              (m: unknown): m is { role: 'user' | 'assistant'; content: string } =>
                typeof m === 'object' &&
                m !== null &&
                ((m as { role?: string }).role === 'user' ||
                  (m as { role?: string }).role === 'assistant') &&
                typeof (m as { content?: unknown }).content === 'string',
            )
            .slice(-8)
        : [];

      const overrideKey = extractSessionApiKey(req);
      const { answer, modelUsed } = await askCodebaseWithGemini(
        {
          question,
          repoFullName: ctx.repoFullName,
          oneLiner: String(ctx.oneLiner || ''),
          architectureSummary: String(ctx.architectureSummary || ''),
          techStack: Array.isArray(ctx.techStack) ? ctx.techStack : [],
          keyFiles: Array.isArray(ctx.keyFiles) ? ctx.keyFiles : [],
          executionFlow: Array.isArray(ctx.executionFlow) ? ctx.executionFlow : [],
          fileTreeSample: Array.isArray(ctx.fileTreeSample) ? ctx.fileTreeSample : [],
          activeFile:
            ctx.activeFile &&
            typeof ctx.activeFile.path === 'string' &&
            typeof ctx.activeFile.content === 'string'
              ? { path: ctx.activeFile.path, content: ctx.activeFile.content }
              : null,
          history,
        },
        overrideKey,
      );

      res.json({
        answer,
        model: modelUsed,
        latencyMs: Date.now() - startedAt,
      });
    } catch (err) {
      const mapped = formatStructuredError(err, 'ask_codebase');
      res.status(mapped.status).json(mapped.body);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*splat', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RepoLens AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
