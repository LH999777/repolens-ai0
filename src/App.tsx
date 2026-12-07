import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Database,
  Download,
  ExternalLink,
  GitBranch,
  KeyRound,
  Loader2,
  RefreshCw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AnalysisResponse,
  ApiErrorPayload,
  ApiStatusResponse,
  FileContentResponse,
} from './types';
import {
  PRESET_REPOS,
  clearAnalysisCache,
  getCachedAnalysis,
  getSessionApiKey,
  listCachedRepoSlugs,
  normalizeRepoSlug,
  saveCachedAnalysis,
  setSessionApiKey,
} from './utils/storage';
import {
  ApiRequestError,
  fetchApiStatus,
  formatClientError,
  requestFileContent,
  requestFileExplanation,
  requestRepoAnalysis,
} from './utils/api';
import { downloadArchitectureMarkdown } from './utils/exportMarkdown';
import { MermaidDiagram } from './components/MermaidDiagram';
import { FileTreeExplorer } from './components/FileTreeExplorer';
import { FileInspectorPanel } from './components/FileInspectorPanel';
import { KeyFilesTable } from './components/KeyFilesTable';
import { ArchitectureDetails } from './components/ArchitectureDetails';
import { AskCodebasePanel } from './components/AskCodebasePanel';
import { SpokenWalkthrough } from './components/SpokenWalkthrough';

const ANALYSIS_STAGES = [
  'Connecting to GitHub & reading repository metadata (8s timeout)…',
  'Fetching recursive file tree & key entry files…',
  'Synthesizing architecture with Gemini 3.8 Flash (auto-retry & fallback)…',
];

function formatLatency(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export default function App() {
  const [repoInput, setRepoInput] = useState('https://github.com/pallets/flask');
  const [apiStatus, setApiStatus] = useState<ApiStatusResponse>({
    hasServerKey: false,
    model: 'gemini-3.8-flash',
  });
  const [sessionKey, setSessionKey] = useState<string>(() => getSessionApiKey());
  const [keyDraft, setKeyDraft] = useState<string>(() => getSessionApiKey());
  const [showKeyDrawer, setShowKeyDrawer] = useState(false);

  const [analysisData, setAnalysisData] = useState<AnalysisResponse | null>(null);
  const [cachedSlugs, setCachedSlugs] = useState<string[]>(() => listCachedRepoSlugs());
  const [analyzing, setAnalyzing] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<ApiErrorPayload | null>(null);

  // Source Inspector state
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [fileCache, setFileCache] = useState<Record<string, FileContentResponse>>({});
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  // Explain This File state
  const [fileExplanations, setFileExplanations] = useState<
    Record<string, { text: string; latencyMs: number }>
  >({});
  const [explainingFile, setExplainingFile] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  // Q&A prefill bridge from File Inspector
  const [qaPrefill, setQaPrefill] = useState<string | null>(null);

  useEffect(() => {
    fetchApiStatus()
      .then((status) => setApiStatus(status))
      .catch(() => {
        // Keep default fallback
      });
  }, []);

  // Advance progress stage copy and track elapsed time while analyzing
  useEffect(() => {
    if (!analyzing) {
      setStageIndex(0);
      setElapsedMs(0);
      return;
    }
    const started = Date.now();
    const tick = setInterval(() => setElapsedMs(Date.now() - started), 200);
    const t1 = setTimeout(() => setStageIndex(1), 1100);
    const t2 = setTimeout(() => setStageIndex(2), 2600);
    return () => {
      clearInterval(tick);
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [analyzing]);

  const keyFilePaths = useMemo(() => {
    const set = new Set<string>();
    analysisData?.analysis.key_files.forEach((f) => set.add(f.path));
    return set;
  }, [analysisData]);

  const knownFilePaths = useMemo(() => {
    const set = new Set<string>();
    analysisData?.fileTree.forEach((n) => {
      if (n.type === 'blob') set.add(n.path);
    });
    analysisData?.analysis.key_files.forEach((f) => set.add(f.path));
    return set;
  }, [analysisData]);

  const resetFileInspector = () => {
    setSelectedFilePath(null);
    setFileCache({});
    setFileError(null);
    setFileExplanations({});
    setExplainError(null);
  };

  const runAnalysis = useCallback(
    async (targetInput: string, options: { bypassCache?: boolean } = {}) => {
      const trimmed = targetInput.trim();
      if (!trimmed) {
        setError({
          error: 'Enter a public GitHub repository URL or owner/repo slug.',
          httpStatus: 400,
          code: 'EMPTY_INPUT',
          stage: 'validate_url',
        });
        return;
      }

      const slug = normalizeRepoSlug(trimmed);
      setError(null);

      // Check session cache first unless forced refresh
      if (slug && !options.bypassCache) {
        const cached = getCachedAnalysis(slug);
        if (cached) {
          setRepoInput(`https://github.com/${cached.repo.fullName}`);
          setAnalysisData(cached);
          resetFileInspector();
          return;
        }
      }

      setAnalyzing(true);
      try {
        const result = await requestRepoAnalysis(trimmed);
        saveCachedAnalysis(result);
        setCachedSlugs(listCachedRepoSlugs());
        setRepoInput(`https://github.com/${result.repo.fullName}`);
        setAnalysisData({ ...result, fromCache: false });
        resetFileInspector();
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setError({
            error: err.message,
            httpStatus: err.httpStatus,
            code: err.code,
            stage: err.stage,
            details: err.details,
            modelAttempts: err.modelAttempts,
          });
        } else {
          setError({
            error: err instanceof Error ? err.message : 'Repository analysis failed.',
            httpStatus: 500,
            code: 'UNEXPECTED_ERROR',
          });
        }
      } finally {
        setAnalyzing(false);
      }
    },
    [],
  );

  const handleSelectFile = useCallback(
    async (filePath: string) => {
      if (!analysisData) return;
      setSelectedFilePath(filePath);
      setFileError(null);
      setExplainError(null);

      // Scroll softly toward inspector
      setTimeout(() => {
        document.getElementById('file-inspector')?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      }, 60);

      if (fileCache[filePath]) {
        return;
      }

      setFileLoading(true);
      try {
        const fetched = await requestFileContent({
          owner: analysisData.repo.owner,
          repo: analysisData.repo.repo,
          branch: analysisData.repo.defaultBranch,
          path: filePath,
        });
        setFileCache((prev) => ({ ...prev, [filePath]: fetched }));
      } catch (err) {
        setFileError(formatClientError(err));
      } finally {
        setFileLoading(false);
      }
    },
    [analysisData, fileCache],
  );

  const handleExplainActiveFile = async () => {
    if (!analysisData || !selectedFilePath) return;
    const activeData = fileCache[selectedFilePath];
    if (!activeData) return;

    setExplainingFile(true);
    setExplainError(null);
    try {
      const res = await requestFileExplanation({
        repoFullName: analysisData.repo.fullName,
        architectureSummary: analysisData.analysis.architecture_summary,
        filePath: selectedFilePath,
        fileContent: activeData.content,
      });
      setFileExplanations((prev) => ({
        ...prev,
        [selectedFilePath]: { text: res.explanation, latencyMs: res.latencyMs },
      }));
    } catch (err) {
      setExplainError(formatClientError(err));
    } finally {
      setExplainingFile(false);
    }
  };

  const handleAskAboutFile = (path: string) => {
    setQaPrefill(`Explain how ${path} interacts with the rest of the codebase and what breaks if it changes.`);
    document.getElementById('ask-codebase')?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleSaveSessionKey = (e: React.FormEvent) => {
    e.preventDefault();
    setSessionApiKey(keyDraft);
    setSessionKey(keyDraft.trim());
    setShowKeyDrawer(false);
  };

  const handleClearSessionKey = () => {
    setSessionApiKey('');
    setSessionKey('');
    setKeyDraft('');
  };

  const handleClearCache = () => {
    clearAnalysisCache();
    setCachedSlugs([]);
  };

  const activeFileData = selectedFilePath ? fileCache[selectedFilePath] || null : null;
  const activeExplanation = selectedFilePath ? fileExplanations[selectedFilePath] || null : null;
  const keyConfigured = Boolean(sessionKey || apiStatus.hasServerKey);

  return (
    <div className="min-h-screen bg-[#0B0D10] text-[#E6EDF3] flex flex-col">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-[#0B0D10]/95 backdrop-blur border-b border-[#1E2530]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="font-display text-lg font-bold tracking-tight text-[#E6EDF3] hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0"
          >
            RepoLens AI
          </a>

          {/* Zone 2: 4 Concise Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#8E99A8]">
            <a
              href="#overview"
              className="hover:text-[#E6EDF3] transition-colors whitespace-nowrap shrink-0"
            >
              Overview
            </a>
            <a
              href="#diagram"
              className="hover:text-[#E6EDF3] transition-colors whitespace-nowrap shrink-0"
            >
              Diagram
            </a>
            <a
              href="#key-files"
              className="hover:text-[#E6EDF3] transition-colors whitespace-nowrap shrink-0"
            >
              Key Files
            </a>
            <a
              href="#ask-codebase"
              className="hover:text-[#E6EDF3] transition-colors whitespace-nowrap shrink-0"
            >
              Ask Codebase
            </a>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              disabled={!analysisData}
              onClick={() => analysisData && downloadArchitectureMarkdown(analysisData)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export ARCHITECTURE.md
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Repository Command Studio Bar */}
        <section className="border border-[#232A35] bg-[#11151B] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-bold text-[#E6EDF3]">
                GitHub Project Architecture Explainer
              </h1>
              <p className="text-sm text-[#8E99A8]">
                Inspect any public repository with{' '}
                <span className="font-mono text-xs text-[#CBD5E1]">{apiStatus.model}</span> —
                interactive diagrams, file complexity, source breakdown, and codebase Q&amp;A.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Latency & Cache Readout (when analysis is loaded) */}
              {analysisData && (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0B0D10] border border-[#232A35] text-xs">
                  {analysisData.fromCache ? (
                    <>
                      <Database className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-300 font-medium whitespace-nowrap">
                        Session Cache
                      </span>
                      <span aria-hidden="true" className="text-[#4B5565]">
                        ·
                      </span>
                      <span className="font-mono tabular-nums text-[#8E99A8] whitespace-nowrap">
                        orig {formatLatency(analysisData.latencyMs)}
                      </span>
                    </>
                  ) : (
                    <>
                      <Clock className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="font-mono tabular-nums text-[#E6EDF3] whitespace-nowrap">
                        {formatLatency(analysisData.latencyMs)}
                      </span>
                      <span aria-hidden="true" className="text-[#4B5565]">
                        ·
                      </span>
                      <span className="font-mono text-[#8E99A8] whitespace-nowrap">
                        {analysisData.model}
                      </span>
                    </>
                  )}
                </div>
              )}

              {/* API Key Drawer Toggle */}
              <button
                type="button"
                onClick={() => setShowKeyDrawer((prev) => !prev)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showKeyDrawer || !keyConfigured
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#0B0D10] border-[#232A35] text-[#CBD5E1] hover:border-[#364152]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                {sessionKey
                  ? 'Session Key Active'
                  : apiStatus.hasServerKey
                    ? 'API Key (Env Active)'
                    : 'Enter Gemini API Key'}
              </button>
            </div>
          </div>

          {/* Optional Session API Key Drawer */}
          {showKeyDrawer && (
            <form
              onSubmit={handleSaveSessionKey}
              className="p-4 rounded-lg bg-[#0D1117] border border-[#232A35] space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xs font-semibold text-[#E6EDF3]">
                    Gemini API Key (Current Tab Session Only)
                  </h2>
                  <p className="text-xs text-[#8E99A8] mt-0.5">
                    Stored strictly in browser <code className="text-[#CBD5E1]">sessionStorage</code>{' '}
                    and cleared when this tab closes.{' '}
                    {apiStatus.hasServerKey
                      ? 'Leave empty to use the server environment GEMINI_API_KEY.'
                      : 'Required when no server GEMINI_API_KEY environment variable is configured.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowKeyDrawer(false)}
                  aria-label="Close API key panel"
                  className="text-[#7B8796] hover:text-[#E6EDF3] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  placeholder="AIza..."
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1 min-w-[240px] px-3 py-2 text-xs font-mono bg-[#0B0D10] border border-[#232A35] rounded-lg text-[#E6EDF3] placeholder:text-[#566272] focus:outline-none focus:border-emerald-500/60"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Save for Session
                </button>
                {sessionKey && (
                  <button
                    type="button"
                    onClick={handleClearSessionKey}
                    className="px-3 py-2 text-xs font-medium rounded-lg bg-[#161C24] border border-[#232A35] text-[#CBD5E1] hover:text-red-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Clear Key
                  </button>
                )}
              </div>
            </form>
          )}

          {/* Repository URL Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runAnalysis(repoInput);
            }}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <input
              type="text"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="https://github.com/owner/repo or owner/repo"
              aria-label="Public GitHub repository URL"
              className="flex-1 px-4 py-2.5 text-sm font-mono bg-[#0B0D10] border border-[#232A35] rounded-lg text-[#E6EDF3] placeholder:text-[#5B6777] focus:outline-none focus:border-emerald-500/70"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={analyzing}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {analyzing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Analyzing…
                  </>
                ) : (
                  <>
                    Analyze Repository
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              {analysisData && (
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => runAnalysis(analysisData.repo.fullName, { bypassCache: true })}
                  title="Bypass session cache and re-analyze from GitHub"
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium rounded-lg bg-[#0B0D10] border border-[#232A35] text-[#CBD5E1] hover:border-[#364152] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              )}
            </div>
          </form>

          {/* Preset Repo Buttons + Session Cache Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#7B8796] mr-1">Demo presets:</span>
              {PRESET_REPOS.map((preset) => {
                const isActive =
                  analysisData?.repo.fullName.toLowerCase() === preset.slug.toLowerCase();
                const isCached = cachedSlugs.includes(preset.slug.toLowerCase());
                return (
                  <button
                    key={preset.slug}
                    type="button"
                    disabled={analyzing}
                    onClick={() => {
                      setRepoInput(`https://github.com/${preset.slug}`);
                      runAnalysis(preset.slug);
                    }}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-mono rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                        : 'bg-[#0B0D10] border-[#232A35] text-[#CBD5E1] hover:border-[#3A4658] hover:text-white'
                    }`}
                  >
                    <span>{preset.label}</span>
                    <span className="font-sans text-[11px] text-[#7B8796]">{preset.language}</span>
                    {isCached && (
                      <span className="font-sans text-[10px] text-emerald-400/90">Cached</span>
                    )}
                  </button>
                );
              })}
            </div>

            {cachedSlugs.length > 0 && (
              <button
                type="button"
                onClick={handleClearCache}
                className="inline-flex items-center gap-1.5 text-xs text-[#7B8796] hover:text-[#CBD5E1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Session Cache ({cachedSlugs.length})
              </button>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="p-4 rounded-lg border border-red-500/40 bg-red-500/10 space-y-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-red-300">
                      <span className="font-semibold">
                        {error.httpStatus ? `HTTP ${error.httpStatus}` : 'Request Failed'}
                      </span>
                      {error.code && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{error.code}</span>
                        </>
                      )}
                      {error.stage && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-red-300/80">stage: {error.stage}</span>
                        </>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm text-red-100 leading-relaxed">
                      {error.error}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {(error.httpStatus === 400 ||
                    error.httpStatus === 401 ||
                    error.httpStatus === 403 ||
                    error.code === 'MISSING_API_KEY') && (
                    <button
                      type="button"
                      onClick={() => setShowKeyDrawer(true)}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0B0D10] border border-red-400/35 text-red-200 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Configure API Key
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => runAnalysis(repoInput, { bypassCache: true })}
                    disabled={analyzing}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-500/20 border border-red-400/40 text-red-100 hover:bg-red-500/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry
                  </button>
                </div>
              </div>

              {error.details && (
                <div className="pt-2 border-t border-red-500/20 text-[11px] font-mono text-red-200/85 break-all">
                  Attempts: {error.details}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Loading State */}
        {analyzing && (
          <section className="border border-[#232A35] bg-[#11151B] rounded-xl p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Loader2 className="w-5 h-5 animate-spin text-emerald-400 shrink-0" />
                <div>
                  <h2 className="text-base font-semibold text-[#E6EDF3]">
                    Building Architectural Dossier
                  </h2>
                  <p className="text-xs text-[#8E99A8] mt-0.5">{ANALYSIS_STAGES[stageIndex]}</p>
                </div>
              </div>
              <span className="text-xs font-mono tabular-nums text-[#8E99A8]">
                Elapsed {formatLatency(elapsedMs)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {ANALYSIS_STAGES.map((label, idx) => (
                <div
                  key={label}
                  className={`p-3.5 rounded-lg border text-xs transition-colors ${
                    idx <= stageIndex
                      ? 'border-emerald-500/35 bg-emerald-500/5 text-[#E6EDF3]'
                      : 'border-[#232A35] bg-[#0D1117] text-[#637080]'
                  }`}
                >
                  <span className="font-mono tabular-nums text-emerald-400 mr-2">
                    0{idx + 1}.
                  </span>
                  {label}
                </div>
              ))}
            </div>

            {/* Skeleton geometry matching workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 animate-pulse">
              <div className="h-72 rounded-lg bg-[#161C24]" />
              <div className="lg:col-span-3 space-y-4">
                <div className="h-28 rounded-lg bg-[#161C24]" />
                <div className="h-40 rounded-lg bg-[#161C24]" />
              </div>
            </div>
          </section>
        )}

        {/* Empty / Zero State */}
        {!analyzing && !analysisData && (
          <section className="border border-[#232A35] bg-[#11151B] rounded-xl p-8 sm:p-10 space-y-8">
            <div className="max-w-2xl space-y-2.5">
              <h2 className="text-xl font-semibold text-[#E6EDF3]">
                Select a repository to map its architecture
              </h2>
              <p className="text-sm text-[#8E99A8] leading-relaxed">
                RepoLens fetches the public file tree, reads high-signal manifests and entry points,
                and generates a structured blueprint with interactive Mermaid diagrams, complexity
                rankings, inline code previews, spoken narration, and grounded codebase Q&amp;A.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {PRESET_REPOS.map((preset) => (
                <button
                  key={preset.slug}
                  type="button"
                  onClick={() => {
                    setRepoInput(`https://github.com/${preset.slug}`);
                    runAnalysis(preset.slug);
                  }}
                  className="text-left p-5 rounded-xl bg-[#0D1117] border border-[#232A35] hover:border-emerald-500/50 transition-colors space-y-2 group cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-medium text-[#E6EDF3] group-hover:text-emerald-300 transition-colors">
                      {preset.label}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#637080] group-hover:text-emerald-400 transition-colors shrink-0" />
                  </div>
                  <p className="text-xs text-[#8E99A8] leading-relaxed">{preset.tagline}</p>
                  <div className="pt-1 text-[11px] text-[#6F7C8C]">
                    <span>{preset.language}</span>
                    <span aria-hidden="true"> · </span>
                    <span>One-click analysis</span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Populated Architecture Studio Workspace */}
        {!analyzing && analysisData && (
          <div className="grid grid-cols-1 lg:grid-cols-[272px_minmax(0,1fr)] gap-6 items-start">
            {/* Left Sidebar: Clickable File Tree */}
            <div className="lg:sticky lg:top-20">
              <FileTreeExplorer
                nodes={analysisData.fileTree}
                keyFilePaths={keyFilePaths}
                selectedPath={selectedFilePath}
                onSelectFile={handleSelectFile}
                totalFilesInRepo={analysisData.totalFilesInRepo}
              />
            </div>

            {/* Main Viewport */}
            <div className="space-y-6 min-w-0">
              {/* GitHub Rate Limit & Gemini Model Fallback Notices */}
              {(analysisData.fallbackNotice || analysisData.modelFallbackNotice) && (
                <div className="space-y-2">
                  {analysisData.fallbackNotice && (
                    <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-200">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>{analysisData.fallbackNotice}</span>
                    </div>
                  )}
                  {analysisData.modelFallbackNotice && (
                    <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-200">
                      <RefreshCw className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{analysisData.modelFallbackNotice}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Overview & Audio Walkthrough Card */}
              <section
                id="overview"
                className="border border-[#232A35] bg-[#11151B] rounded-xl p-6 space-y-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E99A8]">
                      <a
                        href={analysisData.repo.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#CBD5E1] hover:text-emerald-300 transition-colors"
                      >
                        {analysisData.repo.fullName}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <span aria-hidden="true">·</span>
                      <span>{analysisData.repo.language}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <GitBranch className="w-3 h-3 text-[#6F7C8C]" />
                        {analysisData.repo.defaultBranch}
                      </span>
                      {analysisData.repo.stars > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                            <Star className="w-3 h-3 text-amber-400" />
                            {analysisData.repo.stars.toLocaleString()}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {analysisData.analyzedKeyFiles.length} key files inspected
                      </span>
                    </div>

                    <h2 className="text-2xl font-bold text-[#E6EDF3]">
                      {analysisData.analysis.project_name}
                    </h2>
                    <p className="text-sm sm:text-base text-[#CBD5E1]">
                      {analysisData.analysis.one_liner}
                    </p>
                  </div>
                </div>

                {/* Spoken Walkthrough Controls */}
                <div className="pt-1 pb-2 border-b border-[#1E2530]">
                  <SpokenWalkthrough
                    analysis={analysisData.analysis}
                    repoKey={`${analysisData.repo.fullName}_${analysisData.analyzedAt}`}
                  />
                </div>

                {/* Architecture Summary Prose */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-[#8E99A8]">Architecture Summary</h3>
                  <div className="text-sm text-[#D1D9E0] leading-relaxed whitespace-pre-line max-w-[78ch]">
                    {analysisData.analysis.architecture_summary}
                  </div>
                </div>
              </section>

              {/* Inline Source Code Inspector (shown when any file in tree or table is clicked) */}
              {selectedFilePath && (
                <FileInspectorPanel
                  filePath={selectedFilePath}
                  fileData={activeFileData}
                  loading={fileLoading}
                  error={fileError}
                  explanation={activeExplanation?.text || null}
                  explanationLatencyMs={activeExplanation?.latencyMs ?? null}
                  explaining={explainingFile}
                  explainError={explainError}
                  onExplainFile={handleExplainActiveFile}
                  onAskAboutFile={handleAskAboutFile}
                  onClose={() => setSelectedFilePath(null)}
                />
              )}

              {/* Interactive Mermaid Architecture Diagram */}
              <MermaidDiagram chart={analysisData.analysis.mermaid_diagram} />

              {/* Tech Stack, Execution Flow, Setup Commands & Onboarding Tips */}
              <ArchitectureDetails analysis={analysisData.analysis} />

              {/* Searchable & Complexity-Filterable Key Files Table */}
              <KeyFilesTable
                files={analysisData.analysis.key_files}
                selectedPath={selectedFilePath}
                onSelectFile={handleSelectFile}
              />

              {/* Grounded Ask the Codebase Q&A */}
              <AskCodebasePanel
                data={analysisData}
                activeFile={
                  selectedFilePath && activeFileData
                    ? { path: selectedFilePath, content: activeFileData.content }
                    : null
                }
                knownFilePaths={knownFilePaths}
                prefillQuestion={qaPrefill}
                onPrefillConsumed={() => setQaPrefill(null)}
                onSelectFile={handleSelectFile}
              />
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[#1C222D] mt-10">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#6F7C8C]">
          <span>RepoLens AI — GitHub Project Architecture Explainer</span>
          <span>Public repositories · Session-scoped cache · Markdown export</span>
        </div>
      </footer>
    </div>
  );
}
