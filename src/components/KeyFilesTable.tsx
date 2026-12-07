import { useMemo, useState } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
import type { ComplexityLevel, KeyFileItem } from '../types';

interface KeyFilesTableProps {
  files: KeyFileItem[];
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
}

type ComplexityFilter = 'All' | ComplexityLevel;

const FILTERS: ComplexityFilter[] = ['All', 'High', 'Medium', 'Low'];

function complexityStyle(level: ComplexityLevel): string {
  switch (level) {
    case 'High':
      return 'text-red-400';
    case 'Medium':
      return 'text-amber-300';
    case 'Low':
      return 'text-emerald-400';
  }
}

export function KeyFilesTable({
  files,
  selectedPath,
  onSelectFile,
}: KeyFilesTableProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ComplexityFilter>('All');

  const counts = useMemo(() => {
    const map: Record<ComplexityFilter, number> = {
      All: files.length,
      High: 0,
      Medium: 0,
      Low: 0,
    };
    files.forEach((item) => {
      map[item.complexity] = (map[item.complexity] || 0) + 1;
    });
    return map;
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((file) => {
      const matchesComplexity = filter === 'All' || file.complexity === filter;
      const matchesQuery =
        !q ||
        file.path.toLowerCase().includes(q) ||
        file.purpose.toLowerCase().includes(q);
      return matchesComplexity && matchesQuery;
    });
  }, [files, query, filter]);

  return (
    <section
      id="key-files"
      className="border border-[#232A35] bg-[#11151B] rounded-xl overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-[#232A35]">
        <div>
          <h2 className="text-base font-semibold text-[#E6EDF3]">Key Architectural Files</h2>
          <p className="text-xs text-[#8E99A8] mt-0.5">
            Search by path or responsibility · Click any row to preview source code
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Search input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6F7C8C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search key files..."
              aria-label="Search key architectural files"
              className="w-56 pl-8 pr-7 py-1.5 text-xs bg-[#0B0D10] border border-[#232A35] rounded-lg text-[#E6EDF3] placeholder:text-[#637080] focus:outline-none focus:border-emerald-500/60"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6F7C8C] hover:text-[#E6EDF3] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Complexity segmented filter */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-[#0B0D10] border border-[#232A35]"
            role="group"
            aria-label="Filter files by complexity"
          >
            {FILTERS.map((level) => {
              const active = filter === level;
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => setFilter(level)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'text-[#8E99A8] hover:text-[#E6EDF3] border border-transparent'
                  }`}
                >
                  {level}{' '}
                  <span className="font-mono tabular-nums text-[11px] opacity-75">
                    {counts[level]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#232A35] bg-[#0E1218] text-xs font-medium text-[#7B8796]">
              <th className="py-2.5 px-5 w-[34%]">File Path</th>
              <th className="py-2.5 px-4">Purpose</th>
              <th className="py-2.5 px-4 text-right w-28">Complexity</th>
              <th className="py-2.5 px-5 text-right w-24">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1D232E] text-sm">
            {filteredFiles.length > 0 ? (
              filteredFiles.map((file) => {
                const isSelected = selectedPath === file.path;
                return (
                  <tr
                    key={file.path}
                    onClick={() => onSelectFile(file.path)}
                    className={`transition-colors cursor-pointer ${
                      isSelected ? 'bg-emerald-500/10' : 'hover:bg-[#171C24]'
                    }`}
                  >
                    <td className="py-3 px-5 font-mono text-xs text-[#E6EDF3] align-top">
                      <span className="break-all">{file.path}</span>
                    </td>
                    <td className="py-3 px-4 text-xs sm:text-sm text-[#B4BECB] leading-relaxed align-top">
                      {file.purpose}
                    </td>
                    <td className="py-3 px-4 text-right align-top whitespace-nowrap">
                      <span
                        className={`text-xs font-mono font-medium ${complexityStyle(file.complexity)}`}
                      >
                        {file.complexity}
                      </span>
                    </td>
                    <td className="py-3 px-5 text-right align-top whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectFile(file.path);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
                      >
                        Inspect
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={4} className="py-10 px-5 text-center text-xs text-[#7B8796]">
                  No key files match the current search and complexity filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
