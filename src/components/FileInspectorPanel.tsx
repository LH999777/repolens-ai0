import { useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  MessageSquare,
  X,
} from 'lucide-react';
import type { FileContentResponse } from '../types';

interface FileInspectorPanelProps {
  filePath: string;
  fileData: FileContentResponse | null;
  loading: boolean;
  error: string | null;
  explanation: string | null;
  explanationLatencyMs: number | null;
  explaining: boolean;
  explainError: string | null;
  onExplainFile: () => void;
  onAskAboutFile: (filePath: string) => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function FileInspectorPanel({
  filePath,
  fileData,
  loading,
  error,
  explanation,
  explanationLatencyMs,
  explaining,
  explainError,
  onExplainFile,
  onAskAboutFile,
  onClose,
}: FileInspectorPanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyCode = async () => {
    if (!fileData?.content) return;
    try {
      await navigator.clipboard.writeText(fileData.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  const lines = fileData?.content ? fileData.content.split('\n') : [];

  return (
    <section
      id="file-inspector"
      className="border border-emerald-500/35 bg-[#11151B] rounded-xl overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#232A35] bg-[#141921]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-[#8E99A8]">
            <span>Source Inspector</span>
            {fileData && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{lines.length} lines</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{formatBytes(fileData.size)}</span>
              </>
            )}
          </div>
          <h3 className="text-sm font-mono font-medium text-[#E6EDF3] truncate mt-0.5">
            {filePath}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExplainFile}
            disabled={loading || explaining || !fileData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {explaining ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Explaining…
              </>
            ) : (
              <>
                <BookOpen className="w-3.5 h-3.5" />
                Explain This File
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onAskAboutFile(filePath)}
            disabled={loading || !fileData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0B0D10] border border-[#232A35] text-[#CBD5E1] hover:border-[#364152] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Ask Q&amp;A
          </button>

          {fileData && (
            <>
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#0B0D10] border border-[#232A35] text-[#CBD5E1] hover:border-[#364152] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy
                  </>
                )}
              </button>

              <a
                href={fileData.githubUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#0B0D10] border border-[#232A35] text-[#CBD5E1] hover:border-[#364152] transition-colors whitespace-nowrap shrink-0"
              >
                GitHub
                <ExternalLink className="w-3 h-3" />
              </a>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close source inspector"
            className="p-1.5 rounded-lg text-[#8E99A8] hover:text-[#E6EDF3] hover:bg-[#1E2530] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Inline AI File Explanation */}
      {(explanation || explainError) && (
        <div className="px-5 py-4 border-b border-[#232A35] bg-[#0F1815]">
          {explainError ? (
            <p className="text-xs text-red-300">{explainError}</p>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-emerald-300">
                <span className="font-medium">Gemini 3.8 Flash File Breakdown</span>
                {explanationLatencyMs !== null && (
                  <span className="font-mono tabular-nums text-emerald-400/80">
                    {(explanationLatencyMs / 1000).toFixed(2)}s
                  </span>
                )}
              </div>
              <div className="text-sm text-[#D8E2EC] leading-relaxed whitespace-pre-wrap">
                {explanation}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Source code body */}
      {loading ? (
        <div className="p-6 flex items-center gap-2.5 text-xs text-[#8E99A8] bg-[#0D1117]">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
          Fetching raw source from GitHub…
        </div>
      ) : error ? (
        <div className="p-6 text-xs text-red-300 bg-[#0D1117]">{error}</div>
      ) : fileData ? (
        <div className="bg-[#0D1117] max-h-[420px] overflow-auto">
          <table className="w-full border-collapse font-mono text-xs leading-5">
            <tbody>
              {lines.map((line, index) => (
                <tr key={index} className="hover:bg-[#151B24]">
                  <td className="select-none text-right pr-4 pl-4 py-0.5 text-[#566272] tabular-nums w-12 align-top border-r border-[#1D2430]">
                    {index + 1}
                  </td>
                  <td className="pl-4 pr-5 py-0.5 text-[#D1D9E0] whitespace-pre align-top">
                    {line || ' '}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
