import React from 'react';
import {
  Anchor,
  Compass,
  Eye,
  Footprints,
  Pin,
  PinOff,
  RotateCcw,
  Shuffle,
  Sliders,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { studioController } from '../../core/studioController';
import type {
  AutoposeRegionStiffness,
  AutoposeStayCloseTarget,
  AutoposeStiffnessPreset,
} from '../../core/types';
import { AUTOPOSE_STARTER_POSES } from '../../engine/autopose/autoposePresets';
import {
  countActiveAutoposeOverlays,
  countAutoposePins,
  getAutoposeBalanceBadge,
  getAutoposePanelDefaultOpen,
} from '../../engine/autopose/autoposeUiHelpers';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useStudioStore } from '../../store/useStudioStore';
import { FilterGroup, Section, SliderRow } from './PanelPrimitives';

const PRESET_OPTIONS: Array<{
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
  hint: string;
}> = [
  { key: 'hips', label: 'Hips', hint: 'Resistance of pelvis translation & lean' },
  { key: 'spine', label: 'Spine', hint: 'Resistance of lumbar & thoracic spine' },
  { key: 'shoulders', label: 'Shoulders', hint: 'Clavicle shrug & reach stiffness' },
  { key: 'neckHead', label: 'Neck / Head', hint: 'Cervical spine & head resistance' },
  { key: 'arms', label: 'Arms', hint: 'Upper & forearm bend resistance' },
  { key: 'legs', label: 'Legs', hint: 'Thigh & knee bend resistance' },
];

const STAY_CLOSE_OPTIONS: Array<{ id: AutoposeStayCloseTarget; label: string }> = [
  { id: 'start', label: 'Start Drag' },
  { id: 'original', label: 'Original' },
  { id: 'rest', label: 'Rest' },
];

const TouchToggleButton: React.FC<{
  label: string;
  checked: boolean;
  hint?: string;
  onChange: (next: boolean) => void;
}> = ({ label, checked, hint, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    title={hint ?? label}
    onClick={() => onChange(!checked)}
    className={`min-h-[40px] px-2.5 rounded-[4px] border text-[11.5px] font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
      checked
        ? 'bg-[#FF9500]/16 border-[#FF9500]/80 text-[#f4f5f8]'
        : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#c7c9d1]'
    }`}
  >
    <span className="truncate text-left">{label}</span>
    <span
      className={`w-[28px] h-[16px] rounded-[4px] border relative shrink-0 ${
        checked ? 'bg-[#FF9500] border-[#FF9500]' : 'bg-[#1b1b1d] border-[#3a3a3d]'
      }`}
    >
      <span
        className={`absolute top-[1px] w-[12px] h-[12px] rounded-[2px] ${
          checked ? 'left-[13px] bg-[#141416]' : 'left-[1px] bg-[#9b9ba1]'
        }`}
      />
    </span>
  </button>
);

export const AutoposePanel: React.FC = () => {
  const {
    characters,
    activeCharacterId,
    autopose,
    autoposeLimbOnly,
    autoposeBalanced,
    display,
    updateDisplay,
    updateAutopose,
    setAutoposePreset,
    setAutoposeRegionStiffness,
    setAutoposeLimbOnly,
    toggleAutoposePin,
    pinBothFeet,
    unpinAllAutopose,
  } = useStudioStore();
  const showPinRings = useSettingsStore((s) => s.showPinRings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const activeChar = characters.find((c) => c.id === activeCharacterId);
  if (!activeChar) {
    return (
      <div className="p-3 text-[12px] text-[#9b9ba1]">
        Select or add a character to use Autopose.
      </div>
    );
  }

  const defaults = getAutoposePanelDefaultOpen();
  const sm = studioController.sceneManager;
  const selPinKey = sm?.getAutoposePinKeyForSelection() ?? null;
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
  const overlayCount = countActiveAutoposeOverlays({
    balanceAssist: display.showCenterOfMass,
    showGhost: autopose.showGhost,
    showPinRings,
  });
  const balance = getAutoposeBalanceBadge(autoposeBalanced);

  const syncAll = () => {
    studioController.sceneManager?.syncAllCharactersState({ syncHandsFromSliders: false });
    studioController.sceneManager?.syncAutoposeOverlays();
    studioController.sceneManager?.requestRender();
  };

  return (
    <div>
      {/* 1. Primary Solver Controls (Open) */}
      <Section
        id="autopose_solver"
        title="Autopose Solver"
        icon={<Sliders className="w-3.5 h-3.5" />}
        defaultOpen={defaults.autopose_solver}
        badge={
          <span
            className={`px-1.5 py-0.5 rounded-[3px] text-[10px] font-medium ${
              balance.tone === 'balanced'
                ? 'bg-emerald-500/20 text-emerald-300'
                : balance.tone === 'off_balance'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-white/10 text-[#9aa2b2]'
            }`}
          >
            {balance.label}
          </span>
        }
      >
        <SliderRow
          label="Body follow"
          value={Math.round(autopose.bodyFollow)}
          min={0}
          max={100}
          step={1}
          decimals={0}
          unit="%"
          hint="0% poses only the grabbed limb; 100% engages the whole body"
          onChange={(v) => updateAutopose({ bodyFollow: v })}
        />

        <FilterGroup keywords="preset loose natural stiff stiffness">
          <div className="pt-1 pb-0.5 text-[11px] font-medium text-[#9b9ba1]">
            Stiffness Preset
          </div>
          <div className="grid grid-cols-3 gap-1">
            {PRESET_OPTIONS.map((opt) => {
              const active = autopose.stiffnessPreset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAutoposePreset(opt.id)}
                  className={`min-h-[40px] px-2 rounded-[4px] border text-[11.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#FF9500] border-[#FF9500] text-[#141416] font-semibold'
                      : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#c7c9d1]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </FilterGroup>
      </Section>

      {/* 2. Starter Poses & Organic Variation (Open) */}
      <Section
        id="autopose_starters"
        title="Starter Poses & Variation"
        icon={<Sparkles className="w-3.5 h-3.5" />}
        defaultOpen={defaults.autopose_starters}
      >
        <FilterGroup keywords="stand contrapposto walk run sit crouch reach lunge variation">
          <div className="grid grid-cols-2 gap-1 py-0.5">
            {AUTOPOSE_STARTER_POSES.map((pose) => (
              <button
                key={pose.id}
                type="button"
                title={`Apply ${pose.label} starter pose`}
                onClick={() =>
                  studioController.sceneManager?.applyAutoposeStarterPose(activeChar.id, pose.id)
                }
                className="min-h-[40px] px-2.5 rounded-[4px] border border-[#3a3a3d] bg-[#2b2b2e] hover:bg-[#343437] hover:border-[#FF9500]/60 text-[#e6e8ee] text-[11.5px] font-medium flex items-center justify-center transition-colors cursor-pointer"
              >
                {pose.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            title="Apply subtle organic pose variation respecting floor & pins"
            onClick={() => studioController.sceneManager?.applyAutoposeVariation(activeChar.id)}
            className="mt-1 w-full min-h-[40px] px-3 rounded-[4px] border border-[#FF9500]/70 bg-[#FF9500]/15 hover:bg-[#FF9500]/25 text-[#FF9500] text-[12px] font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>Variation</span>
          </button>
        </FilterGroup>
      </Section>

      {/* 3. Balance & Physical Constraints (Open) */}
      <Section
        id="autopose_constraints"
        title="Balance & Constraints"
        icon={<Compass className="w-3.5 h-3.5" />}
        defaultOpen={defaults.autopose_constraints}
      >
        <FilterGroup keywords="plant feet stepping floor balance self collision gaze mirror">
          <div className="grid grid-cols-2 gap-1 py-0.5">
            <TouchToggleButton
              label="Plant feet"
              checked={autopose.plantFeet}
              hint="Pin both feet to the floor automatically while dragging upper body"
              onChange={(v) => {
                updateAutopose({ plantFeet: v });
                syncAll();
              }}
            />
            <TouchToggleButton
              label="Allow stepping"
              checked={autopose.allowStepping}
              hint="Release and step a foot if pulled far beyond reach"
              onChange={(v) => updateAutopose({ allowStepping: v })}
            />
            <TouchToggleButton
              label="Floor contact"
              checked={autopose.floorContact}
              hint="Keep feet and body above Y = 0"
              onChange={(v) => updateAutopose({ floorContact: v })}
            />
            <TouchToggleButton
              label="Balance assist"
              checked={autopose.balanceAssist}
              hint="Shift hips to keep center of mass over grounded feet"
              onChange={(v) => {
                updateAutopose({ balanceAssist: v });
                studioController.sceneManager?.syncAutoposeOverlays();
              }}
            />
            <TouchToggleButton
              label="Self-collision"
              checked={autopose.selfCollision}
              hint="Push arms/legs away from torso & opposite limb capsules"
              onChange={(v) => updateAutopose({ selfCollision: v })}
            />
            <TouchToggleButton
              label="Look at hand"
              checked={autopose.lookAtDraggedHand}
              hint="Subtly turn head & eyes toward dragged hand"
              onChange={(v) => updateAutopose({ lookAtDraggedHand: v })}
            />
            <TouchToggleButton
              label="Mirror drag"
              checked={autopose.mirrorDrag}
              hint="Symmetrically drag left/right limb pairs"
              onChange={(v) => updateAutopose({ mirrorDrag: v })}
            />
            <TouchToggleButton
              label="Limb only"
              checked={autoposeLimbOnly}
              hint="Drag single limb in isolation (or hold Shift)"
              onChange={(v) => setAutoposeLimbOnly(v)}
            />
          </div>
        </FilterGroup>
      </Section>

      {/* 4. Visual Overlays & Pin Actions (Collapsed by default) */}
      <Section
        id="autopose_overlays"
        title="Overlays & Pins"
        icon={<Eye className="w-3.5 h-3.5" />}
        defaultOpen={defaults.autopose_overlays}
        badge={
          pinnedCount > 0 || overlayCount > 0 ? (
            <span className="px-1.5 py-0.5 rounded-[3px] text-[10px] bg-white/10 text-[#d4d8e2]">
              {pinnedCount > 0 ? `${pinnedCount} pinned` : `${overlayCount} on`}
            </span>
          ) : undefined
        }
      >
        <FilterGroup keywords="ghost com plumb line pin feet unpin reset">
          <div className="grid grid-cols-2 gap-1 py-0.5">
            <TouchToggleButton
              label="Show ghost"
              checked={autopose.showGhost}
              hint="Show translucent silhouette of start-of-drag pose"
              onChange={(v) => {
                updateAutopose({ showGhost: v });
                studioController.sceneManager?.syncAutoposeOverlays();
              }}
            />
            <TouchToggleButton
              label="CoM plumb"
              checked={display.showCenterOfMass}
              hint="Show Center of Mass plumb line and floor support polygon"
              onChange={(v) => {
                updateDisplay({ showCenterOfMass: v });
                syncAll();
              }}
            />
            <TouchToggleButton
              label="Pin rings"
              checked={showPinRings}
              hint="Show clickable orange rings around pinned joints"
              onChange={(v) => {
                updateSettings({ showPinRings: v });
                studioController.sceneManager?.syncGoldPinHalos();
                studioController.sceneManager?.requestRender();
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-1 pt-1">
            <button
              type="button"
              disabled={!selPinKey}
              onClick={() => {
                if (!selPinKey) return;
                toggleAutoposePin(activeChar.id, selPinKey);
                syncAll();
              }}
              className={`min-h-[40px] px-2 rounded-[4px] border text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
                !selPinKey
                  ? 'bg-[#232326] border-[#323236] text-[#666974] cursor-not-allowed'
                  : isSelPinned
                    ? 'bg-amber-500/20 border-amber-400/70 text-amber-200 hover:bg-amber-500/30 cursor-pointer'
                    : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#e6e8ee] cursor-pointer'
              }`}
            >
              {isSelPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
              <span className="truncate">{isSelPinned ? 'Unpin Selected' : 'Pin Selected'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                pinBothFeet(activeChar.id);
                syncAll();
              }}
              className="min-h-[40px] px-2 rounded-[4px] border border-[#3a3a3d] bg-[#2b2b2e] hover:bg-[#343437] text-[#e6e8ee] text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Footprints className="w-3.5 h-3.5 text-[#FF9500]" />
              <span>Pin Both Feet</span>
            </button>

            <button
              type="button"
              disabled={pinnedCount === 0}
              onClick={() => {
                unpinAllAutopose(activeChar.id);
                syncAll();
              }}
              className={`min-h-[40px] px-2 rounded-[4px] border text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
                pinnedCount === 0
                  ? 'bg-[#232326] border-[#323236] text-[#666974] cursor-not-allowed'
                  : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#e6e8ee] cursor-pointer'
              }`}
            >
              <Anchor className="w-3.5 h-3.5" />
              <span>Unpin All</span>
            </button>

            <button
              type="button"
              onClick={() => studioController.sceneManager?.resetAutoposeDrag()}
              className="min-h-[40px] px-2 rounded-[4px] border border-[#3a3a3d] bg-[#2b2b2e] hover:bg-[#343437] text-[#e6e8ee] text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Drag</span>
            </button>
          </div>
        </FilterGroup>
      </Section>

      {/* 5. Region Stiffness & Tuning (Collapsed by default) */}
      <Section
        id="autopose_tuning"
        title="Region Stiffness & Tuning"
        icon={<SlidersHorizontal className="w-3.5 h-3.5" />}
        defaultOpen={defaults.autopose_tuning}
      >
        <div className="pt-0.5">
          {REGION_SLIDERS.map((r) => (
            <SliderRow
              key={r.key}
              label={r.label}
              value={Math.round(autopose.regionStiffness[r.key] * 100)}
              min={0}
              max={100}
              step={1}
              decimals={0}
              unit="%"
              hint={r.hint}
              onChange={(v) => setAutoposeRegionStiffness(r.key, v / 100)}
            />
          ))}
        </div>

        {autopose.balanceAssist && (
          <SliderRow
            label="Balance str."
            value={Math.round(autopose.balanceStrength)}
            min={0}
            max={100}
            step={1}
            decimals={0}
            unit="%"
            hint="How strongly center of mass stays centered over feet"
            onChange={(v) => updateAutopose({ balanceStrength: v })}
          />
        )}

        <SliderRow
          label="Natural bias"
          value={Math.round(autopose.naturalBias)}
          min={0}
          max={100}
          step={1}
          decimals={0}
          unit="%"
          hint="Subtle spine S-curve and counter-twist weight transfer"
          onChange={(v) => updateAutopose({ naturalBias: v })}
        />

        <FilterGroup keywords="stay close start drag original rest pose">
          <div className="pt-1 pb-0.5 text-[11px] font-medium text-[#9b9ba1]">
            Stay Close To
          </div>
          <div className="grid grid-cols-3 gap-1">
            {STAY_CLOSE_OPTIONS.map((opt) => {
              const active = autopose.stayCloseTo === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateAutopose({ stayCloseTo: opt.id })}
                  className={`min-h-[40px] px-1.5 rounded-[4px] border text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#FF9500] border-[#FF9500] text-[#141416] font-semibold'
                      : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#c7c9d1]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </FilterGroup>
      </Section>
    </div>
  );
};
