import { useEffect, useRef, useState } from 'react';
import { Loader2, Send, Trash2 } from 'lucide-react';
import type { AnalysisResponse, QAChatMessage } from '../types';
import { formatClientError, requestCodebaseAnswer } from '../utils/api';

interface AskCodebasePanelProps {
  data: AnalysisResponse;
  activeFile: { path: string; content: string } | null;
  knownFilePaths: Set<string>;
  prefillQuestion: string | null;
  onPrefillConsumed: () => void;
  onSelectFile: (path: string) => void;
}

export function AskCodebasePanel({
  data,
  activeFile,
  knownFilePaths,
  prefillQuestion,
  onPrefillConsumed,
  onSelectFile,
}: AskCodebasePanelProps) {
  const [messages, setMessages] = useState<QAChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Reset conversation when switching repositories
  useEffect(() => {
    setMessages([]);
    setInput('');
    setError(null);
  }, [data.repo.fullName]);

  // Handle "Ask Q&A" prefill from File Inspector
  useEffect(() => {
    if (prefillQuestion) {
      setInput(prefillQuestion);
      onPrefillConsumed();
      inputRef.current?.focus();
    }
  }, [prefillQuestion, onPrefillConsumed]);

  const starterPrompts = [
    `Where does execution start in ${data.analysis.project_name}?`,
    `Which high-complexity files carry the most risk when refactoring?`,
    `How do the main modules in the architecture diagram communicate?`,
  ];

  const handleSubmit = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || loading) return;

    const userMsg: QAChatMessage = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setError(null);
    setLoading(true);

    try {
      const res = await requestCodebaseAnswer({
        question: trimmed,
        data,
        activeFile,
        history: messages,
      });

      const assistantMsg: QAChatMessage = {
        id: `assistant_${Date.now()}`,
        role: 'assistant',
        content: res.answer,
        timestamp: new Date().toISOString(),
        latencyMs: res.latencyMs,
      };
      setMessages([...nextHistory, assistantMsg]);
    } catch (err) {
      setError(formatClientError(err));
    } finally {
      setLoading(false);
    }
  };

  // Safely render text with clickable backtick-wrapped file references
  const renderRichText = (text: string) => {
    const parts = text.split(/(`[^`\n]+`)/g);
    return parts.map((segment, index) => {
      if (segment.startsWith('`') && segment.endsWith('`') && segment.length > 2) {
        const inner = segment.slice(1, -1);
        const isKnownFile = knownFilePaths.has(inner);
        if (isKnownFile) {
          return (
            <button
              key={index}
              type="button"
              onClick={() => onSelectFile(inner)}
              className="inline font-mono text-xs px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer"
              title={`Inspect ${inner}`}
            >
              {inner}
            </button>
          );
        }
        return (
          <code
            key={index}
            className="font-mono text-xs px-1.5 py-0.5 rounded bg-[#1B222D] text-[#E6EDF3]"
          >
            {inner}
          </code>
        );
      }
      return <span key={index}>{segment}</span>;
    });
  };

  return (
    <section
      id="ask-codebase"
      className="border border-[#232A35] bg-[#11151B] rounded-xl overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#232A35]">
        <div>
          <h2 className="text-base font-semibold text-[#E6EDF3]">Ask the Codebase</h2>
          <p className="text-xs text-[#8E99A8] mt-0.5">
            Grounded in {data.repo.fullName} architecture, file tree, and key files
            {activeFile ? ` · Plus active file ${activeFile.path}` : ''}
          </p>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setError(null);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#0B0D10] border border-[#232A35] text-[#9BA6B5] hover:text-[#E6EDF3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear Thread
          </button>
        )}
      </div>

      <div className="p-5 space-y-4">
        {/* Starter prompts */}
        {messages.length === 0 && (
          <div className="space-y-2.5">
            <p className="text-xs text-[#7B8796]">Suggested architectural questions:</p>
            <div className="flex flex-wrap gap-2">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => handleSubmit(prompt)}
                  disabled={loading}
                  className="text-left px-3 py-2 text-xs text-[#CBD5E1] bg-[#0B0D10] border border-[#232A35] rounded-lg hover:border-emerald-500/50 hover:text-emerald-200 transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Messages thread */}
        {messages.length > 0 && (
          <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`p-4 rounded-lg border ${
                  msg.role === 'user'
                    ? 'bg-[#171E27] border-[#263140] ml-6 sm:ml-14'
                    : 'bg-[#0D1117] border-[#1F2733] mr-0 sm:mr-10'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs text-[#7B8796] mb-1.5">
                  <span className={msg.role === 'assistant' ? 'text-emerald-400 font-medium' : 'font-medium text-[#CBD5E1]'}>
                    {msg.role === 'user' ? 'You' : 'RepoLens AI'}
                  </span>
                  {msg.latencyMs !== undefined && (
                    <span className="font-mono tabular-nums text-[11px]">
                      {(msg.latencyMs / 1000).toFixed(2)}s
                    </span>
                  )}
                </div>
                <div className="text-sm text-[#D8E2EC] leading-relaxed whitespace-pre-wrap">
                  {msg.role === 'assistant' ? renderRichText(msg.content) : msg.content}
                </div>
              </div>
            ))}

            {loading && (
              <div className="p-4 rounded-lg border border-[#1F2733] bg-[#0D1117] flex items-center gap-2.5 text-xs text-[#8E99A8]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                Consulting repository context with Gemini 3.8 Flash…
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="px-3.5 py-2.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-300">
            {error}
          </div>
        )}

        {/* Question input form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit(input);
          }}
          className="flex items-center gap-2.5"
        >
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Ask anything about ${data.repo.fullName} architecture, patterns, or files...`}
            aria-label="Ask the codebase"
            disabled={loading}
            className="flex-1 px-4 py-2.5 text-sm bg-[#0B0D10] border border-[#232A35] rounded-lg text-[#E6EDF3] placeholder:text-[#637080] focus:outline-none focus:border-emerald-500/60"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            Ask
          </button>
        </form>
      </div>
    </section>
  );
}
