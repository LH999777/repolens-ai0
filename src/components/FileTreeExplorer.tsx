import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  Search,
  X,
} from 'lucide-react';
import type { FileTreeNode } from '../types';

interface FileTreeExplorerProps {
  nodes: FileTreeNode[];
  keyFilePaths: Set<string>;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  totalFilesInRepo: number;
}

interface TreeBranch {
  name: string;
  path: string;
  type: 'blob' | 'tree';
  size?: number;
  children: TreeBranch[];
}

function buildHierarchy(nodes: FileTreeNode[]): TreeBranch[] {
  const root: TreeBranch = { name: '', path: '', type: 'tree', children: [] };
  const dirMap = new Map<string, TreeBranch>();
  dirMap.set('', root);

  const ensureDir = (dirPath: string): TreeBranch => {
    const existing = dirMap.get(dirPath);
    if (existing) return existing;

    const parts = dirPath.split('/');
    const name = parts[parts.length - 1];
    const parentPath = parts.slice(0, -1).join('/');
    const parent = ensureDir(parentPath);

    const branch: TreeBranch = {
      name,
      path: dirPath,
      type: 'tree',
      children: [],
    };
    parent.children.push(branch);
    dirMap.set(dirPath, branch);
    return branch;
  };

  for (const node of nodes) {
    if (node.type === 'tree') {
      ensureDir(node.path);
    } else {
      const parts = node.path.split('/');
      const name = parts[parts.length - 1];
      const parentPath = parts.slice(0, -1).join('/');
      const parent = ensureDir(parentPath);
      if (!parent.children.some((c) => c.path === node.path)) {
        parent.children.push({
          name,
          path: node.path,
          type: 'blob',
          size: node.size,
          children: [],
        });
      }
    }
  }

  const sortBranches = (list: TreeBranch[]) => {
    list.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'tree' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    list.forEach((item) => {
      if (item.children.length > 0) sortBranches(item.children);
    });
  };

  sortBranches(root.children);
  return root.children;
}

export function FileTreeExplorer({
  nodes,
  keyFilePaths,
  selectedPath,
  onSelectFile,
  totalFilesInRepo,
}: FileTreeExplorerProps) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const tree = useMemo(() => buildHierarchy(nodes), [nodes]);

  // Expand top-level directories and key-file parent directories whenever a new repo loads
  useEffect(() => {
    const next = new Set<string>();
    tree.forEach((branch) => {
      if (branch.type === 'tree') {
        next.add(branch.path);
      }
    });
    keyFilePaths.forEach((filePath) => {
      const parts = filePath.split('/');
      for (let i = 1; i < parts.length; i++) {
        next.add(parts.slice(0, i).join('/'));
      }
    });
    setExpanded(next);
    setSearch('');
  }, [tree, keyFilePaths]);

  const normalizedSearch = search.trim().toLowerCase();

  const filteredBlobs = useMemo(() => {
    if (!normalizedSearch) return [];
    return nodes
      .filter((n) => n.type === 'blob' && n.path.toLowerCase().includes(normalizedSearch))
      .slice(0, 80);
  }, [nodes, normalizedSearch]);

  const toggleDir = (dirPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
      }
      return next;
    });
  };

  const renderBranch = (branch: TreeBranch, depth: number) => {
    const isDir = branch.type === 'tree';
    const isOpen = expanded.has(branch.path);
    const isSelected = selectedPath === branch.path;
    const isKeyFile = !isDir && keyFilePaths.has(branch.path);

    return (
      <div key={branch.path}>
        <button
          type="button"
          onClick={() => (isDir ? toggleDir(branch.path) : onSelectFile(branch.path))}
          style={{ paddingLeft: `${depth * 14 + 10}px` }}
          className={`w-full flex items-center gap-2 pr-3 py-1.5 text-left text-xs transition-colors rounded-md cursor-pointer ${
            isSelected
              ? 'bg-emerald-500/15 text-emerald-300 font-medium'
              : 'text-[#B4BECB] hover:bg-[#19202A] hover:text-[#E6EDF3]'
          }`}
          title={branch.path}
        >
          {isDir ? (
            <>
              {isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-[#6F7C8C] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[#6F7C8C] shrink-0" />
              )}
              {isOpen ? (
                <FolderOpen className="w-3.5 h-3.5 text-[#8E99A8] shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-[#8E99A8] shrink-0" />
              )}
            </>
          ) : (
            <>
              <span className="w-3.5 shrink-0" />
              <FileCode2
                className={`w-3.5 h-3.5 shrink-0 ${
                  isSelected || isKeyFile ? 'text-emerald-400' : 'text-[#6F7C8C]'
                }`}
              />
            </>
          )}
          <span className="truncate font-mono">{branch.name}</span>
          {isKeyFile && (
            <span className="ml-auto text-[10px] font-sans font-medium text-emerald-400/90 shrink-0">
              Key
            </span>
          )}
        </button>

        {isDir && isOpen && branch.children.length > 0 && (
          <div>{branch.children.map((child) => renderBranch(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <aside className="flex flex-col h-full bg-[#11151B] border border-[#232A35] rounded-xl overflow-hidden">
      <div className="px-4 py-3.5 border-b border-[#232A35]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">Repository Explorer</h2>
          <span className="text-xs font-mono tabular-nums text-[#8E99A8]">
            {totalFilesInRepo.toLocaleString()} files
          </span>
        </div>
        <p className="text-xs text-[#7B8796] mt-0.5">
          Click any file to inspect code and explain it
        </p>

        <div className="relative mt-3">
          <Search className="w-3.5 h-3.5 text-[#6F7C8C] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter file paths..."
            aria-label="Filter repository file paths"
            className="w-full pl-8 pr-7 py-1.5 text-xs font-mono bg-[#0B0D10] border border-[#232A35] rounded-lg text-[#E6EDF3] placeholder:text-[#637080] focus:outline-none focus:border-emerald-500/60"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear file filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6F7C8C] hover:text-[#E6EDF3] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 max-h-[680px] lg:max-h-[calc(100vh-240px)]">
        {normalizedSearch ? (
          filteredBlobs.length > 0 ? (
            <div className="space-y-0.5">
              {filteredBlobs.map((node) => {
                const isSelected = selectedPath === node.path;
                return (
                  <button
                    key={node.path}
                    type="button"
                    onClick={() => onSelectFile(node.path)}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left text-xs font-mono transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-[#B4BECB] hover:bg-[#19202A] hover:text-[#E6EDF3]'
                    }`}
                    title={node.path}
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
                    <span className="truncate">{node.path}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="px-3 py-8 text-center text-xs text-[#7B8796]">
              No files match &ldquo;{search}&rdquo;
            </div>
          )
        ) : tree.length > 0 ? (
          <div className="space-y-0.5">{tree.map((branch) => renderBranch(branch, 0))}</div>
        ) : (
          <div className="px-3 py-8 text-center text-xs text-[#7B8796]">
            No file tree entries loaded.
          </div>
        )}
      </div>
    </aside>
  );
}
