import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Square, Volume2, VolumeX } from 'lucide-react';
import type { ArchitectureAnalysis } from '../types';

interface SpokenWalkthroughProps {
  analysis: ArchitectureAnalysis;
  repoKey: string;
}

interface NarrationSegment {
  label: string;
  text: string;
}

const RATES = [0.9, 1.0, 1.25] as const;

export function SpokenWalkthrough({ analysis, repoKey }: SpokenWalkthroughProps) {
  const [status, setStatus] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [activeSegmentIndex, setActiveSegmentIndex] = useState<number>(0);
  const [rate, setRate] = useState<number>(1.0);
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  const cancelledRef = useRef(false);

  const segments = useMemo<NarrationSegment[]>(() => {
    const list: NarrationSegment[] = [
      {
        label: 'Overview',
        text: `${analysis.project_name}. ${analysis.one_liner}`,
      },
      {
        label: 'Architecture Summary',
        text: `Architecture summary. ${analysis.architecture_summary}`,
      },
    ];

    if (analysis.execution_flow.length > 0) {
      list.push({
        label: 'Execution Flow',
        text: `Execution flow. ${analysis.execution_flow
          .map((step, i) => `Step ${i + 1}. ${step}`)
          .join(' ')}`,
      });
    }

    if (analysis.onboarding_tips.length > 0) {
      list.push({
        label: 'Onboarding Tips',
        text: `Onboarding tips for contributors. ${analysis.onboarding_tips.slice(0, 3).join(' ')}`,
      });
    }

    return list;
  }, [analysis]);

  const stopNarration = () => {
    cancelledRef.current = true;
    if (supported) {
      window.speechSynthesis.cancel();
    }
    setStatus('idle');
    setActiveSegmentIndex(0);
  };

  // Stop speech whenever repository changes or component unmounts
  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [repoKey]);

  const speakFromIndex = (startIndex: number, playbackRate: number) => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    cancelledRef.current = false;

    const speakNext = (index: number) => {
      if (cancelledRef.current || index >= segments.length) {
        if (!cancelledRef.current) {
          setStatus('idle');
          setActiveSegmentIndex(0);
        }
        return;
      }

      setActiveSegmentIndex(index);
      const utterance = new SpeechSynthesisUtterance(segments[index].text);
      utterance.rate = playbackRate;
      utterance.pitch = 1.0;

      utterance.onend = () => {
        if (!cancelledRef.current) {
          speakNext(index + 1);
        }
      };

      utterance.onerror = () => {
        if (!cancelledRef.current) {
          setStatus('idle');
        }
      };

      window.speechSynthesis.speak(utterance);
    };

    setStatus('playing');
    speakNext(startIndex);
  };

  const handleTogglePlay = () => {
    if (!supported) return;
    if (status === 'idle') {
      speakFromIndex(0, rate);
    } else if (status === 'playing') {
      window.speechSynthesis.pause();
      setStatus('paused');
    } else if (status === 'paused') {
      window.speechSynthesis.resume();
      setStatus('playing');
    }
  };

  const handleRateChange = (nextRate: number) => {
    setRate(nextRate);
    if (status === 'playing') {
      speakFromIndex(activeSegmentIndex, nextRate);
    }
  };

  if (!supported) {
    return (
      <div className="inline-flex items-center gap-2 text-xs text-[#7B8796]">
        <VolumeX className="w-3.5 h-3.5" />
        <span>Speech synthesis unavailable in this browser</span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <button
        type="button"
        onClick={handleTogglePlay}
        className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          status === 'playing'
            ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
            : 'bg-[#171D26] border-[#293342] text-[#E6EDF3] hover:border-emerald-500/50'
        }`}
      >
        {status === 'playing' ? (
          <>
            <Pause className="w-3.5 h-3.5 text-emerald-400" />
            Pause Walkthrough
          </>
        ) : status === 'paused' ? (
          <>
            <Play className="w-3.5 h-3.5 text-emerald-400" />
            Resume Walkthrough
          </>
        ) : (
          <>
            <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
            Spoken Walkthrough
          </>
        )}
      </button>

      {status !== 'idle' && (
        <>
          <button
            type="button"
            onClick={stopNarration}
            aria-label="Stop spoken walkthrough"
            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg bg-[#0B0D10] border border-[#232A35] text-[#CBD5E1] hover:text-white hover:border-[#364152] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Square className="w-3 h-3" />
            Stop
          </button>

          <span className="text-xs text-[#8E99A8] whitespace-nowrap">
            {status === 'paused' ? 'Paused on' : 'Reading'}{' '}
            <span className="text-emerald-300 font-medium">
              {segments[activeSegmentIndex]?.label}
            </span>{' '}
            <span className="font-mono tabular-nums text-[#6F7C8C]">
              ({activeSegmentIndex + 1}/{segments.length})
            </span>
          </span>
        </>
      )}

      <div
        className="inline-flex items-center p-0.5 rounded-lg bg-[#0B0D10] border border-[#232A35]"
        role="group"
        aria-label="Narration speed"
      >
        {RATES.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => handleRateChange(option)}
            className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              rate === option
                ? 'bg-[#1D2531] text-[#E6EDF3]'
                : 'text-[#7B8796] hover:text-[#CBD5E1]'
            }`}
          >
            {option}x
          </button>
        ))}
      </div>
    </div>
  );
}
