import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Boxes,
  Camera,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  Layers,
  PersonStanding,
  Search,
  Sliders,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import {
  useInspectorPrefsStore,
  type MobileSheetSnap,
} from '../store/useInspectorPrefsStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useStudioStore, type InspectorTab } from '../store/useStudioStore';
import { AutoposePanel } from './panels/AutoposePanel';
import { CameraPanel } from './panels/CameraPanel';
import { CharacterPanel } from './panels/CharacterPanel';
import { DisplayPanel } from './panels/DisplayPanel';
import { ExportPanel } from './panels/ExportPanel';
import { LightsPanel } from './panels/LightsPanel';
import { InspectorTabProvider } from './panels/PanelPrimitives';
import { PosePanel } from './panels/PosePanel';
import { SceneTreePanel } from './panels/SceneTreePanel';

const BASE_TABS: Array<{ id: InspectorTab; label: string; icon: React.ReactNode }> = [
  { id: 'scene', label: 'Scene', icon: <Boxes className="w-[14px] h-[14px]" /> },
  { id: 'character', label: 'Char', icon: <PersonStanding className="w-[14px] h-[14px]" /> },
  { id: 'pose', label: 'Pose', icon: <Sliders className="w-[14px] h-[14px]" /> },
  { id: 'camera', label: 'Cam', icon: <Camera className="w-[14px] h-[14px]" /> },
  { id: 'lights', label: 'Light', icon: <Sun className="w-[14px] h-[14px]" /> },
  { id: 'display', label: 'View', icon: <Layers className="w-[14px] h-[14px]" /> },
  { id: 'export', label: 'Export', icon: <Download className="w-[14px] h-[14px]" /> },
];

const SNAP_PCT: Record<MobileSheetSnap, number> = {
  peek: 30,
  half: 55,
  full: 90,
};

export const RightInspector: React.FC = () => {
  const { activeTab, setActiveTab, zenMode } = useStudioStore();
  const posingMode = useSettingsStore((s) => s.posingMode);
  const {
    density,
    sectionOpen,
    searchQuery,
    mobileSnap,
    hydrate,
    setDensity,
    setSearchQuery,
    setMobileSnap,
    setAllTabSections,
  } = useInspectorPrefsStore();

  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [dragHeightPct, setDragHeightPct] = useState<number | null>(null);

  // Track registered sections for the active tab so Collapse All / Expand All works reliably
  const registeredRef = useRef<Map<string, boolean>>(new Map());
  const [, setRegTick] = useState(0);

  const registerSection = useCallback((id: string, defaultOpen: boolean) => {
    registeredRef.current.set(id, defaultOpen);
    setRegTick((t) => t + 1);
    return () => {
      registeredRef.current.delete(id);
    };
  }, []);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (posingMode !== 'autopose' && activeTab === 'autopose') {
      setActiveTab('pose');
    }
  }, [posingMode, activeTab, setActiveTab]);

  const visibleTabs =
    posingMode === 'autopose'
      ? [
          ...BASE_TABS.slice(0, 3),
          { id: 'autopose' as InspectorTab, label: 'Auto', icon: <Sparkles className="w-[14px] h-[14px]" /> },
          ...BASE_TABS.slice(3),
        ]
      : BASE_TABS;

  // Mobile draggable bottom sheet (3 snap heights: 30% / 55% / 90%)
  // Declared before early return to obey React Rules of Hooks when toggling Zen Mode.
  const sheetDragRef = useRef<{
    pointerId: number;
    startY: number;
    startPct: number;
    moved: boolean;
  } | null>(null);

  if (zenMode) return null;

  const sectionEntries = Array.from(registeredRef.current.entries());
  const tabMap = sectionOpen[activeTab] ?? {};
  const anyOpen =
    sectionEntries.length === 0
      ? true
      : sectionEntries.some(([id, def]) => (tabMap[id] !== undefined ? tabMap[id] : def));

  const toggleAllSections = () => {
    const ids = sectionEntries.map(([id]) => id);
    if (ids.length === 0) return;
    setAllTabSections(activeTab, ids, !anyOpen);
  };

  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isMobile || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    sheetDragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startPct: SNAP_PCT[mobileSnap],
      moved: false,
    };
  };

  const handleSheetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = sheetDragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const dy = st.startY - e.clientY;
    if (Math.abs(dy) >= 4) st.moved = true;
    if (!st.moved) return;
    const vh = Math.max(window.innerHeight, 320);
    const deltaPct = (dy / vh) * 100;
    const clamped = Math.max(24, Math.min(92, st.startPct + deltaPct));
    setDragHeightPct(clamped);
  };

  const handleSheetPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = sheetDragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    sheetDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!st.moved) {
      // Tap drag handle cycles peek -> half -> full -> peek
      const next: MobileSheetSnap =
        mobileSnap === 'peek' ? 'half' : mobileSnap === 'half' ? 'full' : 'peek';
      setMobileSnap(next);
      setDragHeightPct(null);
      return;
    }
    const current = dragHeightPct ?? st.startPct;
    const snaps: Array<[MobileSheetSnap, number]> = [
      ['peek', 30],
      ['half', 55],
      ['full', 90],
    ];
    let best: MobileSheetSnap = 'half';
    let bestDist = Infinity;
    for (const [k, pct] of snaps) {
      const d = Math.abs(current - pct);
      if (d < bestDist) {
        bestDist = d;
        best = k;
      }
    }
    setMobileSnap(best);
    setDragHeightPct(null);
  };

  const mobileHeightStyle: React.CSSProperties | undefined = isMobile
    ? {
        height: `${dragHeightPct ?? SNAP_PCT[mobileSnap]}vh`,
        maxHeight: 'calc(100dvh - 28px)',
      }
    : undefined;

  return (
    <aside
      aria-label="Studio Properties Inspector"
      data-density={density}
      style={mobileHeightStyle}
      className={`prop-editor flex flex-col select-none z-30 ${
        isMobile
          ? 'fixed left-0 right-0 bottom-7 border-t'
          : 'w-[316px] h-full shrink-0 border-l'
      }`}
    >
      {/* Mobile Draggable Bottom Sheet Handle */}
      {isMobile && (
        <div
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={handleSheetPointerUp}
          onPointerCancel={handleSheetPointerUp}
          style={{ touchAction: 'none' }}
          className="h-5 bg-[#242426] border-b border-[#3a3a3d] flex items-center justify-between px-2.5 shrink-0 cursor-ns-resize"
        >
          <span className="text-[10.5px] text-[#9b9ba1] font-medium">Properties</span>
          <div className="w-9 h-1 rounded-[2px] bg-[#525258]" />
          <div className="flex items-center gap-1">
            {(['peek', 'half', 'full'] as MobileSheetSnap[]).map((snap) => (
              <button
                key={snap}
                type="button"
                onClick={() => setMobileSnap(snap)}
                className={`px-1 py-px rounded-[3px] text-[9.5px] tabular-nums ${
                  mobileSnap === snap
                    ? 'bg-[#FF9500] text-[#141416] font-semibold'
                    : 'text-[#9b9ba1] hover:text-white'
                }`}
              >
                {SNAP_PCT[snap]}%
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Pinned Top Tab Bar (40px high, icon + tiny label, active accent underline) */}
      <nav
        className={`grid ${
          visibleTabs.length === 8 ? 'grid-cols-8' : 'grid-cols-7'
        } h-[40px] border-b border-white/10 bg-black/15 shrink-0`}
      >
        {visibleTabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              title={t.label}
              onClick={() => setActiveTab(t.id)}
              className={`h-full flex flex-col items-center justify-center gap-0.5 text-[9.5px] font-medium border-b-2 whitespace-nowrap cursor-pointer ${
                active
                  ? 'border-[#FF9500] text-[#FF9500] bg-white/8'
                  : 'border-transparent text-[#9b9ba1] hover:text-[#e6e8ee] hover:bg-white/4'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Search Filter + Collapse/Expand All + Density Quick Switch */}
      <div className="px-1.5 py-1 border-b border-white/10 bg-black/10 flex items-center gap-1 shrink-0">
        <div className="relative flex-1 min-w-0 flex items-center">
          <Search className="w-3 h-3 text-[#8a8a92] absolute left-1.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter properties..."
            className="w-full h-[22px] pl-5 pr-5 rounded-[4px] bg-[#2b2b2e] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] placeholder:text-[#787880] outline-none focus:border-[#FF9500]"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => setSearchQuery('')}
              className="absolute right-1 text-[#9b9ba1] hover:text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <button
          type="button"
          title={anyOpen ? 'Collapse all sections' : 'Expand all sections'}
          onClick={toggleAllSections}
          className="h-[22px] w-[22px] rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[#c7c9d1] flex items-center justify-center shrink-0 cursor-pointer"
        >
          {anyOpen ? (
            <ChevronsDownUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronsUpDown className="w-3.5 h-3.5" />
          )}
        </button>

        <button
          type="button"
          title={`UI Density: ${density === 'compact' ? 'Compact' : 'Comfortable'} (click to switch)`}
          onClick={() => setDensity(density === 'compact' ? 'comfortable' : 'compact')}
          className={`h-[22px] px-1.5 rounded-[4px] border text-[10.5px] font-medium shrink-0 cursor-pointer ${
            density === 'comfortable'
              ? 'bg-[#FF9500]/20 border-[#FF9500] text-[#FF9500]'
              : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#9b9ba1]'
          }`}
        >
          {density === 'compact' ? 'Dense' : 'Comfy'}
        </button>
      </div>

      {/* Scrollable Properties Body */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <InspectorTabProvider
          tabId={activeTab}
          searchQuery={searchQuery}
          registerSection={registerSection}
        >
          {activeTab === 'scene' && <SceneTreePanel />}
          {activeTab === 'character' && <CharacterPanel />}
          {activeTab === 'pose' && <PosePanel />}
          {posingMode === 'autopose' && activeTab === 'autopose' && <AutoposePanel />}
          {activeTab === 'camera' && <CameraPanel />}
          {activeTab === 'lights' && <LightsPanel />}
          {activeTab === 'display' && <DisplayPanel />}
          {activeTab === 'export' && <ExportPanel />}
        </InspectorTabProvider>
      </div>
    </aside>
  );
};
