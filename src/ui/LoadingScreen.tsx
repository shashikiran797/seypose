import React, { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { usePreloadStore } from '../store/usePreloadStore';

export const LoadingScreen: React.FC = () => {
  const { visible, progress, currentLabel, currentDetail, tasks, error } =
    usePreloadStore();
  const [rendered, setRendered] = useState(visible);

  useEffect(() => {
    if (visible) {
      setRendered(true);
      return;
    }
    const timer = window.setTimeout(() => setRendered(false), 450);
    return () => window.clearTimeout(timer);
  }, [visible]);

  if (!rendered) return null;

  const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center bg-[#0c0e13] transition-opacity duration-400 ${
        visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
    >
      {/* Subtle studio cyclorama glow */}
      <div
        className="absolute inset-0 pointer-events-none splash-pulse"
        style={{
          background:
            'radial-gradient(ellipse 58% 48% at 50% 42%, rgba(var(--ui-accent-rgb), 0.14), rgba(12, 14, 19, 0) 70%)',
        }}
      />

      {/* Subtle architectural perspective grid */}
      <div
        className="absolute inset-0 pointer-events-none opacity-[0.06]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.4) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
          maskImage: 'radial-gradient(ellipse 55% 50% at 50% 45%, black, transparent 75%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 55% 50% at 50% 45%, black, transparent 75%)',
        }}
      />

      <div className="relative w-full max-w-[390px] px-6 flex flex-col items-center gap-6 splash-rise">
        {/* Animated geometric aperture & studio figure mark */}
        <div className="relative w-28 h-28 flex items-center justify-center">
          <svg
            viewBox="0 0 120 120"
            className="absolute inset-0 w-full h-full"
            aria-hidden="true"
          >
            {/* Outer rotating calibration ticks */}
            <g className="splash-spin-slow">
              <circle
                cx="60"
                cy="60"
                r="54"
                fill="none"
                stroke="rgba(255,255,255,0.12)"
                strokeWidth="1"
                strokeDasharray="3 8"
              />
              <circle
                cx="60"
                cy="6"
                r="2.2"
                fill="var(--ui-accent)"
                opacity="0.9"
              />
            </g>

            {/* Counter-rotating accent arc */}
            <g className="splash-spin-reverse">
              <circle
                cx="60"
                cy="60"
                r="43"
                fill="none"
                stroke="rgba(var(--ui-accent-rgb),0.45)"
                strokeWidth="1.5"
                strokeDasharray="68 200"
                strokeLinecap="round"
              />
              <circle
                cx="60"
                cy="60"
                r="43"
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="1"
              />
            </g>

            {/* Minimalist stylized mannequin rig emblem */}
            <g className="splash-pulse">
              <circle
                cx="60"
                cy="38"
                r="6.2"
                fill="none"
                stroke="var(--ui-accent)"
                strokeWidth="2"
              />
              <path
                d="M46 54 L60 49 L74 54"
                fill="none"
                stroke="#f5f6f8"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <line
                x1="60"
                y1="49"
                x2="60"
                y2="68"
                stroke="#f5f6f8"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M52 84 L60 68 L68 84"
                fill="none"
                stroke="#f5f6f8"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="46" cy="54" r="2.2" fill="var(--ui-accent)" />
              <circle cx="74" cy="54" r="2.2" fill="var(--ui-accent)" />
              <circle cx="60" cy="68" r="2.2" fill="var(--ui-accent)" />
            </g>
          </svg>
        </div>

        {/* Title lockup */}
        <div className="text-center -mt-2">
          <h1 className="text-[22px] font-semibold tracking-tight text-white leading-tight">
            FigureStudio
          </h1>
          <p className="text-[11.5px] text-[#8d919c] mt-0.5 tracking-wide">
            3D Pose, Lighting &amp; Reference Workspace
          </p>
        </div>

        {/* Progress track */}
        <div className="w-full flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[12px] font-medium text-[#e6e8ee] truncate">
              {currentLabel}
            </span>
            <span
              className="text-[12px] font-mono-num font-semibold shrink-0"
              style={{ color: 'var(--ui-accent)' }}
            >
              {pct}%
            </span>
          </div>

          <div className="relative h-1.5 w-full rounded-full bg-white/8 overflow-hidden">
            <div
              className="h-full rounded-full transition-[width] duration-200 ease-out"
              style={{
                width: `${pct}%`,
                backgroundColor: 'var(--ui-accent)',
                boxShadow: '0 0 14px rgba(var(--ui-accent-rgb), 0.5)',
              }}
            />
            {visible && pct < 100 && (
              <div className="loading-shimmer absolute inset-y-0 w-24 bg-gradient-to-r from-transparent via-white/35 to-transparent" />
            )}
          </div>

          <div className="h-4 text-center text-[10.5px] font-mono-num text-[#7f8594] truncate">
            {error ?? currentDetail ?? 'Initializing studio modules...'}
          </div>
        </div>

        {/* Compact stage checklist */}
        <div className="w-full border-t border-white/8 pt-3 flex flex-col gap-1.5">
          {tasks.map((task) => {
            const done = task.status === 'done';
            const active = task.status === 'active';
            return (
              <div
                key={task.id}
                className={`flex items-center justify-between gap-3 text-[11px] transition-colors ${
                  done
                    ? 'text-[#9ea4b2]'
                    : active
                      ? 'text-white'
                      : 'text-[#555a68]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {done ? (
                    <Check
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: 'var(--ui-accent)' }}
                    />
                  ) : active ? (
                    <Loader2
                      className="w-3.5 h-3.5 shrink-0 animate-spin"
                      style={{ color: 'var(--ui-accent)' }}
                    />
                  ) : (
                    <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-white/20" />
                    </span>
                  )}
                  <span className="truncate">{task.label}</span>
                </div>
                {task.meta && (
                  <span className="font-mono-num text-[10px] text-[#7c8291] shrink-0">
                    {task.meta}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
