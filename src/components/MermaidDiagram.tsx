import { useEffect, useId, useMemo, useRef, useState } from 'react';
import mermaid from 'mermaid';
import {
  Check,
  Code2,
  Copy,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface MermaidDiagramProps {
  chart: string;
}

let mermaidInitialized = false;

function ensureMermaidInitialized() {
  if (mermaidInitialized) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily: '"DM Sans", system-ui, sans-serif',
    themeVariables: {
      darkMode: true,
      background: '#0D1117',
      primaryColor: '#161D27',
      primaryTextColor: '#E6EDF3',
      primaryBorderColor: '#10B981',
      secondaryColor: '#19222E',
      secondaryTextColor: '#D1D9E0',
      secondaryBorderColor: '#334155',
      tertiaryColor: '#121821',
      lineColor: '#526072',
      textColor: '#E6EDF3',
      edgeLabelBackground: '#0D1117',
      clusterBkg: '#11161E',
      clusterBorder: '#263140',
      fontSize: '13px',
    },
    flowchart: {
      curve: 'basis',
      padding: 18,
      nodeSpacing: 46,
      rankSpacing: 52,
      htmlLabels: false,
    },
  });
  mermaidInitialized = true;
}

function applyDirection(source: string, direction: 'TD' | 'LR'): string {
  const trimmed = source.trim();
  if (/^(graph|flowchart)\s+(TD|TB|LR|RL|BT)\b/i.test(trimmed)) {
    return trimmed.replace(/^(graph|flowchart)\s+(TD|TB|LR|RL|BT)\b/i, `$1 ${direction}`);
  }
  return `graph ${direction}\n${trimmed}`;
}

function repairMermaidSyntax(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || /^(graph|flowchart|subgraph|end|style|classDef|class)\b/i.test(trimmed)) {
        return line;
      }
      // Normalize unquoted bracket labels that contain special punctuation like () or /
      return line.replace(/\[([^\]"]+)\]/g, (_match, label: string) => {
        const cleanLabel = label.replace(/"/g, "'").replace(/[()]/g, '').trim();
        return `["${cleanLabel}"]`;
      });
    })
    .join('\n');
}

function mountSafeSvg(container: HTMLDivElement, svgString: string) {
  container.replaceChildren();
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl) return;

  // Strip any script tags or inline event handler attributes defensively
  svgEl.querySelectorAll('script').forEach((el) => el.remove());
  svgEl.querySelectorAll('*').forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      if (attr.name.toLowerCase().startsWith('on')) {
        el.removeAttribute(attr.name);
      }
    });
  });

  const imported = document.importNode(svgEl, true);
  container.appendChild(imported);
}

export function MermaidDiagram({ chart }: MermaidDiagramProps) {
  const [direction, setDirection] = useState<'TD' | 'LR'>('TD');
  const [zoom, setZoom] = useState<number>(1);
  const [showSource, setShowSource] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState<boolean>(true);

  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const rawId = useId();
  const safeIdBase = useMemo(() => `repolens_mermaid_${rawId.replace(/[^a-zA-Z0-9]/g, '')}`, [rawId]);

  const orientedChart = useMemo(() => applyDirection(chart, direction), [chart, direction]);

  useEffect(() => {
    let cancelled = false;

    async function renderChart() {
      ensureMermaidInitialized();
      setIsRendering(true);
      setRenderError(null);

      const renderId = `${safeIdBase}_${Date.now()}`;
      try {
        const result = await mermaid.render(renderId, orientedChart);
        if (!cancelled && svgHostRef.current) {
          mountSafeSvg(svgHostRef.current, result.svg);
          setIsRendering(false);
        }
      } catch {
        // Attempt automatic syntax repair pass
        try {
          const repaired = repairMermaidSyntax(orientedChart);
          const retryId = `${safeIdBase}_retry_${Date.now()}`;
          const retryResult = await mermaid.render(retryId, repaired);
          if (!cancelled && svgHostRef.current) {
            mountSafeSvg(svgHostRef.current, retryResult.svg);
            setIsRendering(false);
          }
        } catch (err) {
          if (!cancelled) {
            setRenderError(
              err instanceof Error ? err.message : 'Unable to parse Mermaid diagram syntax.',
            );
            setIsRendering(false);
          }
        }
      }
    }

    if (!showSource) {
      renderChart();
    }

    return () => {
      cancelled = true;
    };
  }, [orientedChart, safeIdBase, showSource]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(orientedChart);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <section
      id="diagram"
      className="border border-[#232A35] bg-[#11151B] rounded-xl overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#232A35]">
        <div>
          <h2 className="text-base font-semibold text-[#E6EDF3]">System Architecture Diagram</h2>
          <p className="text-xs text-[#8E99A8] mt-0.5">
            Interactive Mermaid topology · Switch flow orientation or inspect raw syntax
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* TD / LR segmented layout toggle */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-[#0B0D10] border border-[#232A35]"
            role="group"
            aria-label="Diagram layout direction"
          >
            <button
              type="button"
              onClick={() => setDirection('TD')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                direction === 'TD'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'text-[#8E99A8] hover:text-[#E6EDF3] border border-transparent'
              }`}
            >
              Top-Down (TD)
            </button>
            <button
              type="button"
              onClick={() => setDirection('LR')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                direction === 'LR'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'text-[#8E99A8] hover:text-[#E6EDF3] border border-transparent'
              }`}
            >
              Left-Right (LR)
            </button>
          </div>

          {/* Zoom controls */}
          <div className="inline-flex items-center rounded-lg bg-[#0B0D10] border border-[#232A35] divide-x divide-[#232A35]">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
              disabled={showSource || zoom <= 0.5}
              title="Zoom out"
              aria-label="Zoom out"
              className="p-1.5 text-[#9BA6B5] hover:text-[#E6EDF3] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2.5 py-1 text-xs font-mono tabular-nums text-[#CBD5E1] select-none">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.0, Number((z + 0.15).toFixed(2))))}
              disabled={showSource || zoom >= 2.0}
              title="Zoom in"
              aria-label="Zoom in"
              className="p-1.5 text-[#9BA6B5] hover:text-[#E6EDF3] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              disabled={showSource || zoom === 1}
              title="Reset zoom"
              aria-label="Reset zoom"
              className="p-1.5 text-[#9BA6B5] hover:text-[#E6EDF3] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowSource((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showSource
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : 'bg-[#0B0D10] border-[#232A35] text-[#CBD5E1] hover:border-[#364152]'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            {showSource ? 'View Diagram' : 'Mermaid Source'}
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0B0D10] border border-[#232A35] text-[#CBD5E1] hover:border-[#364152] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
        </div>
      </div>

      {showSource ? (
        <div className="p-5 bg-[#0D1117] overflow-x-auto">
          <pre className="text-xs font-mono leading-relaxed text-[#CBD5E1] whitespace-pre">
            {orientedChart}
          </pre>
        </div>
      ) : renderError ? (
        <div className="p-6 bg-[#0D1117] space-y-4">
          <div className="text-sm text-amber-300">
            Could not render the Mermaid SVG directly ({renderError}). Displaying raw diagram source below:
          </div>
          <pre className="p-4 rounded-lg bg-[#11151B] border border-[#232A35] text-xs font-mono text-[#CBD5E1] overflow-x-auto">
            {orientedChart}
          </pre>
        </div>
      ) : (
        <div className="relative blueprint-grid overflow-auto min-h-[340px] max-h-[560px] p-6">
          {isRendering && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0D1117]/75 z-10">
              <span className="text-xs font-mono text-[#8E99A8]">Rendering architecture graph…</span>
            </div>
          )}
          <div className="min-w-full flex justify-center">
            <div
              ref={svgHostRef}
              className="mermaid-svg-host origin-top transition-transform duration-150"
              style={{ transform: `scale(${zoom})` }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
