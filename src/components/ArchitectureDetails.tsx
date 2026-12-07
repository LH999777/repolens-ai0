import { useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';
import type { ArchitectureAnalysis } from '../types';

interface ArchitectureDetailsProps {
  analysis: ArchitectureAnalysis;
}

export function ArchitectureDetails({ analysis }: ArchitectureDetailsProps) {
  const [copiedIndex, setCopiedIndex] = useState<number | 'all' | null>(null);

  const copyCommand = async (text: string, id: number | 'all') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIndex(id);
      setTimeout(() => setCopiedIndex(null), 1700);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="space-y-6">
      {/* Tech Stack + Execution Flow 2-column split */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
        {/* Tech Stack Table */}
        <section className="border border-[#232A35] bg-[#11151B] rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[#232A35]">
            <h2 className="text-base font-semibold text-[#E6EDF3]">Technology Stack</h2>
            <p className="text-xs text-[#8E99A8] mt-0.5">
              Core languages, frameworks, and tooling detected in this repository
            </p>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#232A35] bg-[#0E1218] text-xs font-medium text-[#7B8796]">
                  <th className="py-2.5 px-5 w-36">Technology</th>
                  <th className="py-2.5 px-3 w-28">Category</th>
                  <th className="py-2.5 px-5">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D232E] text-xs">
                {analysis.tech_stack.map((item, idx) => (
                  <tr key={`${item.name}-${idx}`} className="hover:bg-[#171C24] transition-colors">
                    <td className="py-3 px-5 font-medium text-[#E6EDF3] align-top whitespace-nowrap">
                      {item.name}
                    </td>
                    <td className="py-3 px-3 text-[#8E99A8] align-top whitespace-nowrap">
                      {item.category}
                    </td>
                    <td className="py-3 px-5 text-[#B4BECB] leading-relaxed align-top">
                      {item.role}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Execution Flow */}
        <section className="border border-[#232A35] bg-[#11151B] rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[#232A35]">
            <h2 className="text-base font-semibold text-[#E6EDF3]">Execution Flow</h2>
            <p className="text-xs text-[#8E99A8] mt-0.5">
              End-to-end runtime path from entry point to response or state update
            </p>
          </div>
          <ol className="divide-y divide-[#1D232E] flex-1">
            {analysis.execution_flow.map((step, idx) => (
              <li key={idx} className="flex items-start gap-4 px-5 py-3.5">
                <span className="font-mono text-xs font-semibold tabular-nums text-emerald-400 pt-0.5 shrink-0">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <p className="text-sm text-[#CBD5E1] leading-relaxed">{step}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {/* Setup Commands + Onboarding Tips 2-column split */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
        {/* Copyable Setup Commands */}
        <section className="border border-[#232A35] bg-[#11151B] rounded-xl overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#232A35]">
            <div>
              <h2 className="text-base font-semibold text-[#E6EDF3]">Local Setup Commands</h2>
              <p className="text-xs text-[#8E99A8] mt-0.5">
                Copy individual commands or grab the full quickstart sequence
              </p>
            </div>
            {analysis.setup_commands.length > 0 && (
              <button
                type="button"
                onClick={() => copyCommand(analysis.setup_commands.join('\n'), 'all')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0B0D10] border border-[#232A35] text-[#CBD5E1] hover:border-[#364152] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedIndex === 'all' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied All
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy All
                  </>
                )}
              </button>
            )}
          </div>

          <div className="p-4 bg-[#0D1117] space-y-2 flex-1">
            {analysis.setup_commands.map((cmd, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#131820] border border-[#1F2733] group"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Terminal className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
                  <code className="text-xs font-mono text-[#E6EDF3] overflow-x-auto whitespace-pre">
                    {cmd}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => copyCommand(cmd, idx)}
                  aria-label={`Copy command ${cmd}`}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-[#0B0D10] border border-[#232A35] text-[#9BA6B5] hover:text-[#E6EDF3] hover:border-[#364152] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedIndex === idx ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Onboarding Tips */}
        <section className="border border-[#232A35] bg-[#11151B] rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[#232A35]">
            <h2 className="text-base font-semibold text-[#E6EDF3]">Contributor Onboarding Tips</h2>
            <p className="text-xs text-[#8E99A8] mt-0.5">
              Practical guidance before opening your first pull request
            </p>
          </div>
          <ul className="divide-y divide-[#1D232E] flex-1">
            {analysis.onboarding_tips.map((tip, idx) => (
              <li key={idx} className="flex items-start gap-3.5 px-5 py-3.5">
                <span className="font-mono text-xs tabular-nums text-[#7B8796] pt-0.5 shrink-0">
                  {String(idx + 1).padStart(2, '0')}.
                </span>
                <p className="text-sm text-[#CBD5E1] leading-relaxed">{tip}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
