import React, { useEffect, useRef, useState } from 'react';
import {
  Anchor,
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  Footprints,
  Hand,
  Pin,
  PinOff,
  Rotate3d,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { studioController } from '../../core/studioController';
import type {
  AutoposeRegionStiffness,
  AutoposeStiffnessPreset,
} from '../../core/types';
import { AUTOPOSE_STARTER_POSES } from '../../engine/autopose/autoposePresets';
import {
  countActiveAutoposeOverlays,
  countAutoposePins,
  getAutoposeBalanceBadge,
  getAutoposeStiffnessLabel,
} from '../../engine/autopose/autoposeUiHelpers';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useStudioStore } from '../../store/useStudioStore';

type OpenPopover = 'stiffness' | 'constraints' | 'poses' | 'overlays' | null;

const FLOAT_TEXT = 'drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]';

const STIFFNESS_PRESETS: Array<{
  id: Exclude<AutoposeStiffnessPreset, 'custom'>;
  label: string;
}> = [
  { id: 'loose', label: 'Loose' },
  { id: 'natural', label: 'Natural' },
  { id: 'stiff', label: 'Stiff' },
];

const REGION_SLIDERS: Array<{
  key: keyof AutoposeRegionStiffness;
  label: string;
}> = [
  { key: 'hips', label: 'Hips' },
  { key: 'spine', label: 'Spine' },
  { key: 'shoulders', label: 'Shoulders' },
  { key: 'neckHead', label: 'Neck' },
  { key: 'arms', label: 'Arms' },
  { key: 'legs', label: 'Legs' },
];

export const AutoposeQuickBar: React.FC = () => {
  const rootRef = useRef<HTMLDivElement>(null);
  const [popover, setPopover] = useState<OpenPopover>(null);
  const [regionsExpanded, setRegionsExpanded] = useState(false);

  const characters = useStudioStore((s) => s.characters);
  const activeCharacterId = useStudioStore((s) => s.activeCharacterId);
  const selection = useStudioStore((s) => s.selection);
  const autopose = useStudioStore((s) => s.autopose);
  const autoposeLimbOnly = useStudioStore((s) => s.autoposeLimbOnly);
  const autoposeBalanced = useStudioStore((s) => s.autoposeBalanced);
  const showCenterOfMass = useStudioStore((s) => s.display.showCenterOfMass);
  const updateDisplay = useStudioStore((s) => s.updateDisplay);
  const updateAutopose = useStudioStore((s) => s.updateAutopose);
  const setAutoposePreset = useStudioStore((s) => s.setAutoposePreset);
  const setAutoposeRegionStiffness = useStudioStore((s) => s.setAutoposeRegionStiffness);
  const setAutoposeLimbOnly = useStudioStore((s) => s.setAutoposeLimbOnly);
  const toggleAutoposePin = useStudioStore((s) => s.toggleAutoposePin);
  const pinBothFeet = useStudioStore((s) => s.pinBothFeet);
  const unpinAllAutopose = useStudioStore((s) => s.unpinAllAutopose);

  const collapsed = useSettingsStore((s) => s.autoposeBarCollapsed);
  const showPinRings = useSettingsStore((s) => s.showPinRings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  useEffect(() => {
    if (!popover) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setPopover(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopover(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [popover]);

  const activeChar = characters.find((c) => c.id === activeCharacterId);
  if (!activeChar) return null;

  const selPinKey = studioController.sceneManager?.getAutoposePinKeyForSelection() ?? null;
  const isSelPinned = Boolean(
    selPinKey &&
      (activeChar.ik.pinnedJoints?.includes(selPinKey) ||
        ((selPinKey === 'leftHand' ||
          selPinKey === 'rightHand' ||
          selPinKey === 'leftFoot' ||
          selPinKey === 'rightFoot') &&
          activeChar.ik.pinned[selPinKey]))
  );

  const pinnedCount = countAutoposePins(activeChar);
  const activeOverlayCount = countActiveAutoposeOverlays({
    balanceAssist: showCenterOfMass,
    showGhost: autopose.showGhost,
    showPinRings,
  });
  const isPelvisSelected = Boolean(
    selection?.kind === 'bone' && /hips/i.test(selection.boneName)
  );
  const isPelvisRotating =
    isPelvisSelected && Boolean(studioController.sceneManager?.getContextualModes().rotate);
  const balance = getAutoposeBalanceBadge(autoposeBalanced);

  const syncAfterChange = () => {
    studioController.sceneManager?.syncAllCharactersState({ syncHandsFromSliders: false });
    studioController.sceneManager?.syncGoldPinHalos();
    studioController.sceneManager?.syncAutoposeOverlays();
    studioController.sceneManager?.requestRender();
  };

  if (collapsed) {
    return (
      <div
        data-testid="autopose-quickbar-collapsed"
        onPointerDown={(e) => e.stopPropagation()}
        className="self-start pointer-events-auto flex items-center"
      >
        <button
          type="button"
          onClick={() => updateSettings({ autoposeBarCollapsed: false })}
          title="Expand Autopose bar"
          className={`h-7 px-2 rounded-md text-[11px] font-medium text-[#d4d8e2] hover:text-white hover:bg-white/10 flex items-center gap-1.5 transition-colors cursor-pointer ${FLOAT_TEXT}`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              balance.tone === 'balanced'
                ? 'bg-emerald-400'
                : balance.tone === 'off_balance'
                  ? 'bg-rose-500'
                  : 'bg-white/30'
            }`}
          />
          <span>Autopose</span>
          <ChevronUp className="w-3.5 h-3.5 text-[#b0b6c4]" />
        </button>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      data-testid="autopose-quickbar"
      onPointerDown={(e) => e.stopPropagation()}
      className="relative pointer-events-auto flex items-center justify-center gap-0.5 sm:gap-1 max-w-full"
    >
      {/* Stiffness & Body Follow Popover (with expandable per-region sliders) */}
      {popover === 'stiffness' && (
        <div className="ui-glass-popover absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-[272px] p-3 rounded-xl border text-[11.5px] flex flex-col gap-2.5 z-30">
          <div className="text-[10.5px] font-semibold text-[#9aa0ac] tracking-wide">
            Body Follow & Stiffness
          </div>

          <label className="flex items-center gap-2 text-[11px] text-[#c8ccd6]">
            <span className="w-16 shrink-0">Follow</span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(autopose.bodyFollow)}
              onChange={(e) => updateAutopose({ bodyFollow: Number(e.target.value) })}
              className="flex-1 accent-[#FF9500]"
            />
            <span className="w-8 text-right font-mono text-[10.5px] text-[#e6e8ee]">
              {Math.round(autopose.bodyFollow)}%
            </span>
          </label>

          <div className="grid grid-cols-3 gap-1">
            {STIFFNESS_PRESETS.map((opt) => {
              const active = autopose.stiffnessPreset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAutoposePreset(opt.id)}
                  className={`h-7 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                    active
                      ? 'border-transparent text-[#141416] font-semibold'
                      : 'bg-white/6 hover:bg-white/14 border-white/8 text-[#d4d8e2]'
                  }`}
                  style={active ? { backgroundColor: 'var(--ui-accent)' } : undefined}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="border-t border-white/8 pt-2">
            <button
              type="button"
              onClick={() => setRegionsExpanded((v) => !v)}
              className="w-full flex items-center justify-between text-[10.5px] font-semibold text-[#aeb4c2] hover:text-white cursor-pointer"
            >
              <span>Per-Region Stiffness</span>
              {regionsExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
            </button>

            {regionsExpanded && (
              <div className="mt-2 flex flex-col gap-1.5">
                {REGION_SLIDERS.map((r) => (
                  <label key={r.key} className="flex items-center gap-2 text-[11px] text-[#aeb4c2]">
                    <span className="w-16 shrink-0">{r.label}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={Math.round(autopose.regionStiffness[r.key] * 100)}
                      onChange={(e) =>
                        setAutoposeRegionStiffness(r.key, Number(e.target.value) / 100)
                      }
                      className="flex-1 accent-[#FF9500]"
                    />
                    <span className="w-8 text-right font-mono text-[10.5px] text-[#e6e8ee]">
                      {Math.round(autopose.regionStiffness[r.key] * 100)}%
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Behavior & Balance Constraints Popover */}
      {popover === 'constraints' && (
        <div className="ui-glass-popover absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-[268px] p-3 rounded-xl border text-[11.5px] flex flex-col gap-2.5 z-30">
          <div className="text-[10.5px] font-semibold text-[#9aa0ac] tracking-wide">
            Autopose Behavior
          </div>

          <div className="grid grid-cols-2 gap-1">
            {[
              {
                label: 'Plant feet',
                checked: autopose.plantFeet,
                toggle: () => {
                  updateAutopose({ plantFeet: !autopose.plantFeet });
                  syncAfterChange();
                },
              },
              {
                label: 'Allow stepping',
                checked: autopose.allowStepping,
                toggle: () => updateAutopose({ allowStepping: !autopose.allowStepping }),
              },
              {
                label: 'Balance assist',
                checked: autopose.balanceAssist,
                toggle: () => {
                  updateAutopose({ balanceAssist: !autopose.balanceAssist });
                  syncAfterChange();
                },
              },
              {
                label: 'Look at hand',
                checked: autopose.lookAtDraggedHand,
                toggle: () =>
                  updateAutopose({ lookAtDraggedHand: !autopose.lookAtDraggedHand }),
              },
              {
                label: 'Mirror',
                checked: autopose.mirrorDrag,
                toggle: () => updateAutopose({ mirrorDrag: !autopose.mirrorDrag }),
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.toggle}
                className={`h-7 px-2 rounded-md border text-[11px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                  item.checked
                    ? 'bg-white/12 border-white/18 text-white'
                    : 'bg-black/20 border-white/6 text-[#7d8392] hover:text-[#d4d8e2]'
                }`}
              >
                <span className="truncate">{item.label}</span>
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ml-1 ${
                    item.checked ? '' : 'bg-white/20'
                  }`}
                  style={item.checked ? { backgroundColor: 'var(--ui-accent)' } : undefined}
                />
              </button>
            ))}
          </div>

          <div className="border-t border-white/8 pt-2 flex flex-col gap-1.5">
            {autopose.balanceAssist && (
              <label className="flex items-center gap-2 text-[11px] text-[#aeb4c2]">
                <span className="w-20 shrink-0">Balance str.</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(autopose.balanceStrength)}
                  onChange={(e) => updateAutopose({ balanceStrength: Number(e.target.value) })}
                  className="flex-1 accent-[#FF9500]"
                />
                <span className="w-8 text-right font-mono text-[10.5px] text-[#e6e8ee]">
                  {Math.round(autopose.balanceStrength)}%
                </span>
              </label>
            )}
            <label className="flex items-center gap-2 text-[11px] text-[#aeb4c2]">
              <span className="w-20 shrink-0">Natural bias</span>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.round(autopose.naturalBias)}
                onChange={(e) => updateAutopose({ naturalBias: Number(e.target.value) })}
                className="flex-1 accent-[#FF9500]"
              />
              <span className="w-8 text-right font-mono text-[10.5px] text-[#e6e8ee]">
                {Math.round(autopose.naturalBias)}%
              </span>
            </label>
          </div>
        </div>
      )}

      {popover === 'poses' && (
        <div className="ui-glass-popover absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-[268px] p-3 rounded-xl border text-[11.5px] flex flex-col gap-2 z-30">
          <div className="text-[10.5px] font-semibold text-[#9aa0ac] tracking-wide">
            Starter Poses
          </div>
          <div className="grid grid-cols-2 gap-1">
            {AUTOPOSE_STARTER_POSES.map((pose) => (
              <button
                key={pose.id}
                type="button"
                onClick={() => {
                  studioController.sceneManager?.applyAutoposeStarterPose(activeChar.id, pose.id);
                  setPopover(null);
                }}
                className="h-7 px-2 rounded-md bg-white/6 hover:bg-white/14 border border-white/8 text-[11px] font-medium text-[#e6e8ee] transition-colors cursor-pointer"
              >
                {pose.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => studioController.sceneManager?.applyAutoposeVariation(activeChar.id)}
            className="h-7 rounded-md border border-[#FF9500]/55 bg-[#FF9500]/16 hover:bg-[#FF9500]/26 text-[#FF9500] text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Shuffle className="w-3 h-3" />
            <span>Variation</span>
          </button>
        </div>
      )}

      {popover === 'overlays' && (
        <div className="ui-glass-popover absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-[236px] p-3 rounded-xl border text-[11.5px] flex flex-col gap-1.5 z-30">
          <div className="text-[10.5px] font-semibold text-[#9aa0ac] tracking-wide mb-0.5">
            Autopose Overlays
          </div>
          {[
            {
              label: 'Pin Rings',
              checked: showPinRings,
              toggle: () => {
                updateSettings({ showPinRings: !showPinRings });
                syncAfterChange();
              },
            },
            {
              label: 'CoM Plumb Line',
              checked: showCenterOfMass,
              toggle: () => {
                updateDisplay({ showCenterOfMass: !showCenterOfMass });
                syncAfterChange();
              },
            },
            {
              label: 'Start Pose Ghost',
              checked: autopose.showGhost,
              toggle: () => {
                updateAutopose({ showGhost: !autopose.showGhost });
                syncAfterChange();
              },
            },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.toggle}
              className={`h-7 px-2.5 rounded-md border text-[11px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                item.checked
                  ? 'bg-white/12 border-white/18 text-white'
                  : 'bg-black/20 border-white/6 text-[#7d8392] hover:text-[#d4d8e2]'
              }`}
            >
              <span>{item.label}</span>
              <span
                className={`w-1.5 h-1.5 rounded-full ${item.checked ? '' : 'bg-white/20'}`}
                style={item.checked ? { backgroundColor: 'var(--ui-accent)' } : undefined}
              />
            </button>
          ))}
        </div>
      )}

      {/* Frameless Bottom Bar Controls (exact ViewportTopBar style) */}
      <button
        type="button"
        aria-label="Limb only"
        title="Pose grabbed limb only (or hold Shift while dragging)"
        onClick={() => setAutoposeLimbOnly(!autoposeLimbOnly)}
        className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
          autoposeLimbOnly
            ? 'bg-white/14 hover:bg-white/20'
            : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
        }`}
        style={autoposeLimbOnly ? { color: 'var(--ui-accent)' } : undefined}
      >
        <Hand className="w-3.5 h-3.5 shrink-0" />
      </button>

      <button
        type="button"
        data-testid="autopose-pelvis-rotate-btn"
        aria-label="Rotate Pelvis"
        title="Rotate pelvis (Hips)"
        onClick={() => {
          studioController.sceneManager?.togglePelvisRotate();
          syncAfterChange();
        }}
        className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
          isPelvisRotating
            ? 'bg-white/14 hover:bg-white/20'
            : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
        }`}
        style={isPelvisRotating ? { color: 'var(--ui-accent)' } : undefined}
      >
        <Rotate3d className="w-3.5 h-3.5 shrink-0" />
      </button>

      <button
        type="button"
        aria-label={`Stiffness: ${getAutoposeStiffnessLabel(autopose.stiffnessPreset)}`}
        title="Body follow, stiffness presets & per-region sliders"
        onClick={() => setPopover((p) => (p === 'stiffness' ? null : 'stiffness'))}
        className={`h-7 px-2 rounded-md flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
          popover === 'stiffness'
            ? 'bg-white/14 text-white'
            : 'text-[#e0e3eb] hover:bg-white/10 hover:text-white'
        }`}
      >
        <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
        <span className="font-medium">{getAutoposeStiffnessLabel(autopose.stiffnessPreset)}</span>
      </button>

      <button
        type="button"
        aria-label="Autopose Behavior"
        title="Plant feet, stepping, balance assist, natural bias, look at hand & mirror"
        onClick={() => setPopover((p) => (p === 'constraints' ? null : 'constraints'))}
        className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
          popover === 'constraints'
            ? 'bg-white/14 text-white'
            : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
        }`}
      >
        <Compass className="w-3.5 h-3.5 shrink-0" />
      </button>

      <div className="w-px h-3.5 bg-white/18 mx-0.5 shrink-0" />

      <button
        type="button"
        disabled={!selPinKey}
        aria-label={isSelPinned ? 'Unpin' : 'Pin Selected'}
        title={isSelPinned ? 'Unpin selected joint' : 'Pin selected joint'}
        onClick={() => {
          if (!selPinKey) return;
          toggleAutoposePin(activeChar.id, selPinKey);
          syncAfterChange();
        }}
        className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${FLOAT_TEXT} ${
          !selPinKey
            ? 'text-[#6c7280] cursor-not-allowed'
            : isSelPinned
              ? 'bg-amber-500/18 text-amber-300 hover:bg-amber-500/26 cursor-pointer'
              : 'text-[#d4d8e2] hover:text-white hover:bg-white/10 cursor-pointer'
        }`}
      >
        {isSelPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
      </button>

      <button
        type="button"
        aria-label="Pin Feet"
        title="Pin both feet to the floor"
        onClick={() => {
          pinBothFeet(activeChar.id);
          syncAfterChange();
        }}
        className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
      >
        <Footprints className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ui-accent)' }} />
      </button>

      <button
        type="button"
        disabled={pinnedCount === 0}
        aria-label="Unpin All"
        title={pinnedCount > 0 ? `Unpin all (${pinnedCount})` : 'No pins active'}
        onClick={() => {
          unpinAllAutopose(activeChar.id);
          syncAfterChange();
        }}
        className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${FLOAT_TEXT} ${
          pinnedCount === 0
            ? 'text-[#6c7280] cursor-not-allowed'
            : 'text-[#d4d8e2] hover:text-white hover:bg-white/10 cursor-pointer'
        }`}
      >
        <Anchor className="w-3.5 h-3.5 shrink-0" />
      </button>

      <div className="w-px h-3.5 bg-white/18 mx-0.5 shrink-0" />

      <button
        type="button"
        aria-label="Poses"
        title="Starter poses & organic variation"
        onClick={() => setPopover((p) => (p === 'poses' ? null : 'poses'))}
        className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
          popover === 'poses'
            ? 'bg-white/14 text-white'
            : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
        }`}
      >
        <Sparkles className="w-3.5 h-3.5 shrink-0" />
      </button>

      <button
        type="button"
        aria-label={`Overlays${activeOverlayCount > 0 ? ` (${activeOverlayCount})` : ''}`}
        title="Autopose overlays (Pin Rings, CoM, Ghost)"
        onClick={() => setPopover((p) => (p === 'overlays' ? null : 'overlays'))}
        className={`relative h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
          popover === 'overlays'
            ? 'bg-white/14 text-white'
            : activeOverlayCount > 0
              ? 'text-white hover:bg-white/10'
              : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
        }`}
      >
        <Eye className="w-3.5 h-3.5 shrink-0" />
        {activeOverlayCount > 0 && (
          <span
            className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: 'var(--ui-accent)' }}
          />
        )}
      </button>

      <button
        type="button"
        aria-label="Reset Drag"
        title="Reset current Autopose drag"
        onClick={() => studioController.sceneManager?.resetAutoposeDrag()}
        className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
      >
        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
      </button>

      <div className="w-px h-3.5 bg-white/18 mx-0.5 shrink-0" />

      <div
        title={`Balance status: ${balance.label}`}
        className={`h-7 px-1.5 flex items-center gap-1.5 text-[10.5px] font-medium whitespace-nowrap shrink-0 select-none ${FLOAT_TEXT} ${
          balance.tone === 'balanced'
            ? 'text-emerald-300'
            : balance.tone === 'off_balance'
              ? 'text-rose-300'
              : 'text-[#9aa2b2]'
        }`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            balance.tone === 'balanced'
              ? 'bg-emerald-400'
              : balance.tone === 'off_balance'
                ? 'bg-rose-500'
                : 'bg-white/30'
          }`}
        />
        <span className="hidden sm:inline">{balance.label}</span>
      </div>

      <button
        type="button"
        title="Collapse Autopose bar"
        aria-label="Collapse Autopose bar"
        onClick={() => {
          setPopover(null);
          updateSettings({ autoposeBarCollapsed: true });
        }}
        className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 text-[#b8bfcc] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
      >
        <ChevronDown className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
