import React from 'react';
import {
  HelpCircle,
  Maximize2,
  Minimize2,
  MousePointer2,
  Move,
  Move3d,
  Redo2,
  RotateCw,
  Undo2,
} from 'lucide-react';
import { studioController } from '../core/studioController';
import type { AngleSnap } from '../core/types';
import { useStudioStore } from '../store/useStudioStore';

interface ToolBtnProps {
  active?: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}

const ToolBtn: React.FC<ToolBtnProps> = ({ active, disabled, title, onClick, children }) => (
  <button
    type="button"
    title={title}
    disabled={disabled}
    onClick={onClick}
    className={`w-9 h-9 flex items-center justify-center rounded-md transition-colors text-xs font-medium shrink-0 ${
      active
        ? 'bg-amber-500 text-slate-950 shadow-sm'
        : 'text-slate-300 hover:bg-white/8 hover:text-white'
    } ${disabled ? 'opacity-35 pointer-events-none' : ''}`}
  >
    {children}
  </button>
);

export const LeftToolbar: React.FC = () => {
  const {
    tool,
    angleSnap,
    zenMode,
    canUndo,
    canRedo,
    setTool,
    setAngleSnap,
    setZenMode,
    setShowShortcutsModal,
  } = useStudioStore();

  const cycleSnap = () => {
    const order: AngleSnap[] = [0, 5, 15, 45];
    const next = order[(order.indexOf(angleSnap) + 1) % order.length];
    setAngleSnap(next);
    studioController.sceneManager?.syncSelectionGizmo();
  };

  if (zenMode) {
    return (
      <div className="fixed left-3 top-3 z-30">
        <button
          type="button"
          title="Exit Zen Mode (H)"
          onClick={() => setZenMode(false)}
          className="px-3 py-1.5 rounded-md bg-[#181b22]/95 border border-white/10 text-xs text-slate-200 hover:bg-[#222630] flex items-center gap-1.5 whitespace-nowrap"
        >
          <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
          Show UI
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="Posing Tools"
      className="ui-glass-panel w-12 border-r flex flex-col items-center py-2.5 gap-1.5 z-20 select-none shrink-0 overflow-y-auto overflow-x-hidden"
    >
      {/* Brand Mark */}
      <div
        title="FigureStudio — 3D Artist Posing Studio"
        className="w-8 h-8 rounded-md bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 font-bold text-xs mb-1"
      >
        FS
      </div>

      {/* Transform Tools */}
      <ToolBtn
        active={tool === 'select'}
        title="Select (Q)"
        onClick={() => {
          setTool('select');
          studioController.sceneManager?.syncSelectionGizmo();
        }}
      >
        <MousePointer2 className="w-4 h-4" />
      </ToolBtn>
      <ToolBtn
        active={tool === 'move'}
        title="Move Root / IK Handle (W)"
        onClick={() => {
          setTool('move');
          studioController.sceneManager?.syncSelectionGizmo();
        }}
      >
        <Move className="w-4 h-4" />
      </ToolBtn>
      <ToolBtn
        active={tool === 'rotate'}
        title="Rotate Bone / Effector (E)"
        onClick={() => {
          setTool('rotate');
          studioController.sceneManager?.syncSelectionGizmo();
        }}
      >
        <RotateCw className="w-4 h-4" />
      </ToolBtn>
      <ToolBtn
        active={tool === 'both'}
        title="Move + Rotate Combined (T)"
        onClick={() => {
          setTool('both');
          studioController.sceneManager?.syncSelectionGizmo();
        }}
      >
        <Move3d className="w-4 h-4" />
      </ToolBtn>

      <div className="w-6 h-px bg-white/10 my-0.5" />

      {/* Angle Snap */}
      <ToolBtn
        active={angleSnap > 0}
        title={`Angle Snap: ${angleSnap > 0 ? `${angleSnap}°` : 'Off'} (Click to cycle 5°/15°/45°)`}
        onClick={cycleSnap}
      >
        <span className="font-mono-num text-[10px] font-semibold">
          {angleSnap > 0 ? `${angleSnap}°` : 'Snap'}
        </span>
      </ToolBtn>

      <div className="w-6 h-px bg-white/10 my-0.5" />

      {/* Undo / Redo */}
      <ToolBtn
        disabled={!canUndo}
        title="Undo (Ctrl+Z)"
        onClick={() => studioController.performUndo()}
      >
        <Undo2 className="w-4 h-4" />
      </ToolBtn>
      <ToolBtn
        disabled={!canRedo}
        title="Redo (Ctrl+Shift+Z)"
        onClick={() => studioController.performRedo()}
      >
        <Redo2 className="w-4 h-4" />
      </ToolBtn>

      <div className="flex-1" />

      {/* Zen Mode & Help */}
      <ToolBtn
        title="Zen Viewport Mode (H)"
        onClick={() => setZenMode(true)}
      >
        <Maximize2 className="w-4 h-4" />
      </ToolBtn>
      <ToolBtn
        title="Keyboard Shortcuts (?)"
        onClick={() => setShowShortcutsModal(true)}
      >
        <HelpCircle className="w-4 h-4" />
      </ToolBtn>
    </aside>
  );
};
