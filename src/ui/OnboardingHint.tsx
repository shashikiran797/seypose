import React from 'react';
import { Sparkles, X } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';

export const OnboardingHint: React.FC = () => {
  const { showOnboardingHint, dismissOnboarding } = useStudioStore();
  if (!showOnboardingHint) return null;

  return (
    <div className="fixed bottom-10 left-16 z-30 w-72 bg-[#181b22]/95 border border-white/12 rounded-lg p-3.5 shadow-xl text-xs">
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <span className="font-semibold text-white flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
          Quick Posing Guide
        </span>
        <button
          type="button"
          onClick={dismissOnboarding}
          className="text-slate-400 hover:text-white"
          title="Dismiss"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <ul className="space-y-1 text-slate-300 leading-relaxed">
        <li>• Drag cyan/emerald IK handles to pose hands & feet naturally.</li>
        <li>• Click any joint sphere or limb mesh to rotate bones directly (FK).</li>
        <li>• Orbit with left-drag, pan with right-drag, zoom with scroll/pinch.</li>
        <li>• Drop any Mixamo <span className="text-amber-300">.fbx</span> or <span className="text-amber-300">.glb</span> into the viewport.</li>
      </ul>
      <button
        type="button"
        onClick={dismissOnboarding}
        className="mt-2.5 w-full py-1.5 rounded bg-amber-500 text-slate-950 font-semibold text-xs hover:bg-amber-400 transition-colors"
      >
        Got it
      </button>
    </div>
  );
};
