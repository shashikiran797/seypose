import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bookmark,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Link2,
  PersonStanding,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  XCircle,
} from 'lucide-react';
import { applyCharacterProportions } from '../../core/ik';
import {
  ALL_MIXAMO_SLOTS,
  DEFAULT_PROPORTIONS,
  MIXAMO_REQUIRED_BONES,
} from '../../core/rigSchema';
import { studioController } from '../../core/studioController';
import type { CharacterProportions } from '../../core/types';
import {
  deleteCharacterPreset,
  listCharacterPresets,
  saveCharacterPreset,
  type CharacterParamPreset,
} from '../../io/characterPresetsDB';
import { useStudioStore } from '../../store/useStudioStore';
import {
  ColorField,
  FilterGroup,
  Row,
  Section,
  SliderRow,
  ToggleRow,
} from './PanelPrimitives';

export const CharacterPanel: React.FC = () => {
  const fileRef = useRef<HTMLInputElement>(null);
  const {
    characters,
    activeCharacterId,
    rigDebugByCharId,
    selfTestByCharId,
    liveFKTestByCharId,
    setActiveCharacter,
    updateCharacter,
    updateCharacterProportions,
    setBoneMappingCharId,
  } = useStudioStore();

  const activeChar = characters.find((c) => c.id === activeCharacterId);
  const debugInfo = activeChar ? rigDebugByCharId[activeChar.id] : undefined;
  const selfTest = activeChar ? selfTestByCharId[activeChar.id] : undefined;
  const liveFKTest = activeChar ? liveFKTestByCharId[activeChar.id] : undefined;

  const [shapeKeysList, setShapeKeysList] = useState<Array<{ name: string; value: number }>>([]);
  const [presets, setPresets] = useState<CharacterParamPreset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [presetStatus, setPresetStatus] = useState<string | null>(null);

  const refreshShapeKeys = useCallback(() => {
    if (!activeChar) {
      setShapeKeysList([]);
      return;
    }
    const sm = studioController.sceneManager;
    const found = sm ? sm.getCharacterShapeKeys(activeChar.id) : [];
    const saved = activeChar.shapeKeys ?? {};
    setShapeKeysList(
      found.map((item) => ({
        name: item.name,
        value: saved[item.name] !== undefined ? saved[item.name] : item.value,
      }))
    );
  }, [activeChar]);

  const loadPresets = useCallback(async () => {
    try {
      const rows = await listCharacterPresets();
      setPresets(rows);
    } catch {
      setPresets([]);
    }
  }, []);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  useEffect(() => {
    refreshShapeKeys();
  }, [activeChar?.id, activeChar?.name, activeChar?.rig.availableBoneNames.length, refreshShapeKeys]);

  const applyPropPatch = (patch: Partial<CharacterProportions>) => {
    if (!activeChar) return;
    const next: CharacterProportions = {
      ...DEFAULT_PROPORTIONS,
      ...activeChar.proportions,
      ...patch,
    };
    updateCharacterProportions(activeChar.id, patch);
    const sm = studioController.sceneManager;
    const rt = sm?.getRuntime(activeChar.id);
    if (sm && rt) {
      applyCharacterProportions(rt, next);
      sm.syncHandlesForRuntime(rt);
      sm.markShadowDirty();
      sm.requestRender();
    }
  };

  const resetProportions = () => {
    applyPropPatch({ ...DEFAULT_PROPORTIONS });
  };

  const setShapeKeyWeight = (name: string, value: number) => {
    if (!activeChar) return;
    const nextMap: Record<string, number> = {
      ...(activeChar.shapeKeys ?? {}),
      [name]: value,
    };
    updateCharacter(activeChar.id, { shapeKeys: nextMap });
    studioController.sceneManager?.applyCharacterShapeKeys(activeChar.id, { [name]: value });
    setShapeKeysList((prev) => prev.map((k) => (k.name === name ? { ...k, value } : k)));
  };

  const resetAllShapeKeys = () => {
    if (!activeChar || shapeKeysList.length === 0) return;
    const zeroMap: Record<string, number> = {};
    for (const sk of shapeKeysList) zeroMap[sk.name] = 0;
    updateCharacter(activeChar.id, { shapeKeys: zeroMap });
    studioController.sceneManager?.applyCharacterShapeKeys(activeChar.id, zeroMap);
    setShapeKeysList((prev) => prev.map((k) => ({ ...k, value: 0 })));
  };

  const handleSavePreset = async () => {
    if (!activeChar) return;
    const trimmed = presetName.trim() || `${activeChar.name} Preset`;
    const shapeKeySnapshot: Record<string, number> = {};
    for (const sk of shapeKeysList) {
      if (Math.abs(sk.value) > 0.0001) {
        shapeKeySnapshot[sk.name] = sk.value;
      }
    }
    const preset: CharacterParamPreset = {
      id: `char_preset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: trimmed,
      createdAt: Date.now(),
      sourceName: activeChar.name,
      proportions: {
        ...DEFAULT_PROPORTIONS,
        ...activeChar.proportions,
      },
      shapeKeys: shapeKeySnapshot,
      clayOverride: activeChar.clayOverride,
      clayColor: activeChar.clayColor,
      clayRoughness: activeChar.clayRoughness,
    };
    try {
      await saveCharacterPreset(preset);
      setPresetName('');
      setPresetStatus('Saved parameters only.');
      await loadPresets();
      window.setTimeout(() => setPresetStatus(null), 2000);
    } catch {
      setPresetStatus('Could not save preset.');
    }
  };

  const handleApplyPreset = (preset: CharacterParamPreset) => {
    if (!activeChar) return;
    const nextProps: CharacterProportions = {
      ...DEFAULT_PROPORTIONS,
      ...preset.proportions,
    };
    updateCharacterProportions(activeChar.id, nextProps);
    updateCharacter(activeChar.id, {
      clayOverride: preset.clayOverride,
      clayColor: preset.clayColor,
      clayRoughness: preset.clayRoughness,
      shapeKeys: { ...preset.shapeKeys },
    });
    const sm = studioController.sceneManager;
    const rt = sm?.getRuntime(activeChar.id);
    if (sm && rt) {
      applyCharacterProportions(rt, nextProps);
      // Reset existing morph targets first so switching presets is clean
      const curKeys = sm.getCharacterShapeKeys(activeChar.id);
      if (curKeys.length > 0) {
        const merged: Record<string, number> = {};
        for (const k of curKeys) {
          merged[k.name] = preset.shapeKeys[k.name] ?? 0;
        }
        sm.applyCharacterShapeKeys(activeChar.id, merged);
        setShapeKeysList(curKeys.map((k) => ({ name: k.name, value: merged[k.name] ?? 0 })));
      }
      sm.syncHandlesForRuntime(rt);
      sm.applyRenderMode();
      sm.markShadowDirty();
      sm.requestRender();
    }
    setPresetStatus(`Applied "${preset.name}"`);
    window.setTimeout(() => setPresetStatus(null), 1800);
  };

  const handleDeletePreset = async (id: string) => {
    try {
      await deleteCharacterPreset(id);
      setPresets((prev) => prev.filter((p) => p.id !== id));
    } catch {
      setPresetStatus('Could not delete preset.');
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await studioController.importModelFile(file);
    }
    e.target.value = '';
  };

  return (
    <div>
      {/* 1. Scene Characters */}
      <Section
        id="char_scene"
        title="Scene Characters"
        icon={<PersonStanding className="w-3.5 h-3.5" />}
      >
        <FilterGroup keywords="add xbot import model character">
          <div className="grid grid-cols-2 gap-[2px]">
            <button
              type="button"
              onClick={() => studioController.addDefaultCharacter()}
              className="prop-field px-2 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#FF9500]" />
              <span>Add X Bot</span>
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="prop-field px-2 rounded-[4px] bg-[#FF9500] hover:bg-[#ffa726] border border-[#FF9500] text-[#141416] font-semibold text-[11.5px] flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Model</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".glb,.gltf,.fbx,.vrm"
              className="hidden"
              onChange={handleImport}
            />
          </div>

          <div className="space-y-[2px] max-h-36 overflow-y-auto pt-0.5">
            {characters.map((c) => {
              const isActive = c.id === activeCharacterId;
              const missing = c.rig.missingRequiredBones ?? c.rig.missingBones;
              return (
                <div
                  key={c.id}
                  onClick={() => setActiveCharacter(c.id)}
                  className={`prop-field px-1.5 rounded-[4px] border flex items-center justify-between gap-1.5 cursor-pointer ${
                    isActive
                      ? 'bg-[#FF9500]/16 border-[#FF9500] text-white'
                      : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d]/70 text-[#c7c9d1]'
                  }`}
                >
                  <span className="text-[12px] font-medium truncate flex-1">{c.name}</span>
                  <span className="text-[10px] text-[#8a8a92] shrink-0">
                    {c.rig.status === 'mixamo'
                      ? 'Mixamo ✓'
                      : c.rig.status === 'partial'
                        ? `Partial (${missing.length})`
                        : `Unknown (${missing.length})`}
                  </span>
                  <button
                    type="button"
                    title={c.visible ? 'Hide character' : 'Show character'}
                    onClick={(e) => {
                      e.stopPropagation();
                      updateCharacter(c.id, { visible: !c.visible });
                      studioController.sceneManager?.syncAllCharacterHandles();
                    }}
                    className="p-0.5 text-[#9b9ba1] hover:text-white cursor-pointer"
                  >
                    {c.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-[#666]" />}
                  </button>
                  {characters.length > 1 && (
                    <button
                      type="button"
                      title="Remove character"
                      onClick={(e) => {
                        e.stopPropagation();
                        studioController.removeCharacter(c.id);
                      }}
                      className="p-0.5 text-[#9b9ba1] hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </FilterGroup>
      </Section>

      {activeChar && (
        <>
          {/* 2. Rig & Material */}
          <Section id="char_rig" title="Rig & Material" icon={<Link2 className="w-3.5 h-3.5" />}>
            <Row label="Rig Status">
              <div className="prop-field flex-1 px-2 rounded-[4px] bg-[#2b2b2e] border border-[#3a3a3d] flex items-center justify-between text-[11.5px]">
                <span
                  className={
                    activeChar.rig.status === 'mixamo'
                      ? 'text-emerald-400 font-medium'
                      : activeChar.rig.status === 'partial'
                        ? 'text-[#FF9500] font-medium'
                        : 'text-[#c7c9d1]'
                  }
                >
                  {activeChar.rig.status === 'mixamo'
                    ? 'Mixamo ✓ (IK)'
                    : activeChar.rig.status === 'partial'
                      ? `Partial (${(activeChar.rig.missingRequiredBones ?? activeChar.rig.missingBones).length} missing)`
                      : 'Unknown (FK Only)'}
                </span>
                <span className="text-[10.5px] text-[#8a8a92] tabular-nums">
                  {activeChar.rig.availableBoneNames.length} bones
                </span>
              </div>
            </Row>

            {activeChar.rig.status !== 'mixamo' && (
              <Row label="Missing IK">
                <div
                  title={(activeChar.rig.missingRequiredBones ?? activeChar.rig.missingBones).join(', ')}
                  className="prop-field flex-1 px-2 rounded-[4px] bg-[#242426] border border-[#FF9500]/40 flex items-center text-[11px] text-[#FF9500] truncate"
                >
                  {(activeChar.rig.missingRequiredBones ?? activeChar.rig.missingBones).join(', ')}
                </div>
              </Row>
            )}

            <Row label="Bone Map">
              <button
                type="button"
                onClick={() => setBoneMappingCharId(activeChar.id)}
                className="prop-field w-full px-2 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5 text-[#FF9500]" />
                <span>Edit Bone Mapping</span>
              </button>
            </Row>

            <ToggleRow
              label="Clay Override"
              hint="Clay / Mannequin material override"
              checked={activeChar.clayOverride}
              onChange={(v) => {
                updateCharacter(activeChar.id, { clayOverride: v });
                studioController.sceneManager?.applyRenderMode();
              }}
            />

            {activeChar.clayOverride && (
              <>
                <Row label="Clay Color">
                  <ColorField
                    ariaLabel="Clay Color"
                    value={activeChar.clayColor}
                    onChange={(hex) => {
                      updateCharacter(activeChar.id, { clayColor: hex });
                      studioController.sceneManager?.applyRenderMode();
                    }}
                  />
                </Row>
                <SliderRow
                  label="Clay Roughness"
                  value={activeChar.clayRoughness}
                  min={0.1}
                  max={1}
                  step={0.02}
                  onChange={(v) => {
                    updateCharacter(activeChar.id, { clayRoughness: v });
                    studioController.sceneManager?.applyRenderMode();
                  }}
                />
              </>
            )}
          </Section>

          {/* 3. Proportions */}
          <Section
            id="char_proportions"
            title="Proportions"
            icon={<Sliders className="w-3.5 h-3.5" />}
          >
            <FilterGroup keywords="proportions adult child head size limb thickness height shoulder arm leg torso">
              <div className="flex items-center justify-end pb-0.5">
                <button
                  type="button"
                  title="Reset all proportions to default"
                  onClick={resetProportions}
                  className="h-[18px] px-1.5 rounded-[3px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[10px] text-[#c7c9d1] flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  Reset
                </button>
              </div>
              <SliderRow
                label="Adult ↔ Child"
                value={activeChar.proportions.adultChild ?? 0}
                min={0}
                max={1}
                step={0.02}
                decimals={2}
                onChange={(v) => applyPropPatch({ adultChild: v })}
              />
              <SliderRow
                label="Head Size"
                value={activeChar.proportions.headSize}
                min={0.65}
                max={1.7}
                step={0.02}
                decimals={2}
                unit="×"
                onChange={(v) => applyPropPatch({ headSize: v })}
              />
              <SliderRow
                label="Height"
                value={activeChar.proportions.height}
                min={0.65}
                max={1.45}
                step={0.02}
                decimals={2}
                unit="×"
                onChange={(v) => applyPropPatch({ height: v })}
              />
              <SliderRow
                label="Shoulders"
                value={activeChar.proportions.shoulderWidth}
                min={0.75}
                max={1.35}
                step={0.02}
                decimals={2}
                unit="×"
                onChange={(v) => applyPropPatch({ shoulderWidth: v })}
              />
              <SliderRow
                label="Arm Length"
                value={activeChar.proportions.armLength}
                min={0.75}
                max={1.35}
                step={0.02}
                decimals={2}
                unit="×"
                onChange={(v) => applyPropPatch({ armLength: v })}
              />
              <SliderRow
                label="Leg Length"
                value={activeChar.proportions.legLength}
                min={0.75}
                max={1.35}
                step={0.02}
                decimals={2}
                unit="×"
                onChange={(v) => applyPropPatch({ legLength: v })}
              />
              <SliderRow
                label="Torso Length"
                value={activeChar.proportions.torsoLength}
                min={0.75}
                max={1.35}
                step={0.02}
                decimals={2}
                unit="×"
                onChange={(v) => applyPropPatch({ torsoLength: v })}
              />
              <div className="pt-1 mt-1 border-t border-[#3a3a3d]/70 space-y-[2px]">
                <div className="px-0.5 text-[10px] font-semibold text-[#9b9ba1]">
                  Per-Limb Thickness &amp; Hands
                </div>
                <SliderRow
                  label="Upper Arms"
                  value={activeChar.proportions.upperArmThickness ?? activeChar.proportions.limbThickness ?? 1.0}
                  min={0.6}
                  max={1.6}
                  step={0.02}
                  decimals={2}
                  unit="×"
                  onChange={(v) => applyPropPatch({ upperArmThickness: v })}
                />
                <SliderRow
                  label="Lower Arms"
                  value={activeChar.proportions.lowerArmThickness ?? activeChar.proportions.limbThickness ?? 1.0}
                  min={0.6}
                  max={1.6}
                  step={0.02}
                  decimals={2}
                  unit="×"
                  onChange={(v) => applyPropPatch({ lowerArmThickness: v })}
                />
                <SliderRow
                  label="Hand Scale"
                  value={activeChar.proportions.handScale ?? 1.0}
                  min={0.65}
                  max={1.5}
                  step={0.02}
                  decimals={2}
                  unit="×"
                  onChange={(v) => applyPropPatch({ handScale: v })}
                />
                <SliderRow
                  label="Thighs"
                  value={activeChar.proportions.thighThickness ?? activeChar.proportions.limbThickness ?? 1.0}
                  min={0.6}
                  max={1.6}
                  step={0.02}
                  decimals={2}
                  unit="×"
                  onChange={(v) => applyPropPatch({ thighThickness: v })}
                />
                <SliderRow
                  label="Lower Legs"
                  value={activeChar.proportions.lowerLegThickness ?? activeChar.proportions.limbThickness ?? 1.0}
                  min={0.6}
                  max={1.6}
                  step={0.02}
                  decimals={2}
                  unit="×"
                  onChange={(v) => applyPropPatch({ lowerLegThickness: v })}
                />
              </div>
            </FilterGroup>
          </Section>

          {/* 4. Shape Keys */}
          <Section
            id="char_shapekeys"
            title="Shape Keys"
            icon={<Sparkles className="w-3.5 h-3.5" />}
          >
            <FilterGroup keywords="shape keys morph target blendshape face expression">
              {shapeKeysList.length === 0 ? (
                <div className="px-2 py-2 rounded-[4px] bg-[#242426] border border-[#3a3a3d]/70 text-[11px] text-[#9b9ba1] text-center">
                  No shape keys found on this character.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between px-0.5 pb-0.5">
                    <span className="text-[10.5px] text-[#9b9ba1] tabular-nums">
                      {shapeKeysList.length} found
                    </span>
                    <button
                      type="button"
                      onClick={resetAllShapeKeys}
                      className="h-[18px] px-1.5 rounded-[3px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[10px] text-[#c7c9d1] flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      Reset All
                    </button>
                  </div>
                  <div className="space-y-[2px] max-h-56 overflow-y-auto pr-0.5">
                    {shapeKeysList.map((sk) => (
                      <SliderRow
                        key={sk.name}
                        label={sk.name}
                        value={sk.value}
                        min={0}
                        max={1}
                        step={0.01}
                        decimals={2}
                        onChange={(v) => setShapeKeyWeight(sk.name, v)}
                      />
                    ))}
                  </div>
                </>
              )}
            </FilterGroup>
          </Section>

          {/* 5. Saved Character Parameter Presets (parameters only — no model data) */}
          <Section
            id="char_presets"
            title="Saved Presets"
            icon={<Bookmark className="w-3.5 h-3.5" />}
          >
            <FilterGroup keywords="save preset parameters character library">
              <div className="flex items-center gap-[3px]">
                <input
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSavePreset();
                  }}
                  placeholder="Preset name…"
                  className="prop-field flex-1 min-w-0 px-2 rounded-[4px] bg-[#242426] border border-[#3a3a3d] focus:border-[#FF9500] focus:outline-none text-[11.5px] text-[#e6e8ee] placeholder:text-[#76767e]"
                />
                <button
                  type="button"
                  title="Save proportions, shape keys & clay settings only (no model data)"
                  onClick={() => void handleSavePreset()}
                  className="prop-field px-2 rounded-[4px] bg-[#FF9500] hover:bg-[#ffa726] border border-[#FF9500] text-[#141416] font-semibold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Save className="w-3 h-3" />
                  Save
                </button>
              </div>
              <p className="text-[10px] text-[#8a8a92] px-0.5 leading-snug">
                Stores parameters only (proportions, shape keys &amp; clay) to save space.
              </p>
              {presetStatus && (
                <div className="text-[10.5px] text-emerald-400 px-0.5">{presetStatus}</div>
              )}
              {presets.length > 0 && (
                <div className="space-y-[2px] max-h-40 overflow-y-auto pt-0.5">
                  {presets.map((p) => (
                    <div
                      key={p.id}
                      className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d]/80 flex items-center justify-between gap-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => handleApplyPreset(p)}
                        title="Apply saved parameters to active character"
                        className="flex-1 min-w-0 text-left text-[11.5px] text-[#e6e8ee] hover:text-[#FF9500] truncate cursor-pointer"
                      >
                        {p.name}
                      </button>
                      <span className="text-[9.5px] text-[#8a8a92] shrink-0">
                        {Object.keys(p.shapeKeys ?? {}).length > 0
                          ? `${Object.keys(p.shapeKeys).length} SK`
                          : 'Props'}
                      </span>
                      <button
                        type="button"
                        title="Delete preset"
                        onClick={() => void handleDeletePreset(p.id)}
                        className="p-0.5 text-[#9b9ba1] hover:text-red-400 shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </FilterGroup>
          </Section>

          {/* 6. Advanced: Rig Debug & Diagnostics (Closed by default) */}
          <Section
            id="char_advanced"
            title="Advanced"
            icon={<Wrench className="w-3.5 h-3.5" />}
            defaultOpen={false}
          >
            <FilterGroup keywords="debug ik bones skinned mesh armature scale hips fingers export fk test self-test">
              <div className="space-y-[2px] text-[11px] bg-[#242426] p-1.5 rounded-[4px] border border-[#3a3a3d] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#9b9ba1]">Required IK Bones</span>
                  <span className="text-[#e6e8ee]">
                    {activeChar.rig.requiredMatched ?? MIXAMO_REQUIRED_BONES.length}/
                    {activeChar.rig.requiredTotal ?? MIXAMO_REQUIRED_BONES.length}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9b9ba1]">Meshes / Skeletons</span>
                  <span className="text-[#e6e8ee]">
                    {debugInfo ? `${debugInfo.skinnedMeshCount} / ${debugInfo.skeletonCount}` : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9b9ba1]">Armature Scale</span>
                  <span className="text-[#e6e8ee]">
                    {debugInfo
                      ? `[${debugInfo.armatureScale.map((n) => n.toFixed(3)).join(', ')}]`
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9b9ba1]">Root Scale</span>
                  <span className="text-[#e6e8ee]">
                    {debugInfo ? `${debugInfo.characterRootScale.toFixed(4)}×` : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9b9ba1]">Hips World Pos</span>
                  <span className="text-[#e6e8ee]">
                    {debugInfo
                      ? `[${debugInfo.hipsWorldPos.map((n) => n.toFixed(2)).join(', ')}]`
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9b9ba1]">Fingers</span>
                  <span className="text-[#e6e8ee]">
                    {activeChar.rig.hasFingers ? 'Yes' : 'No'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-[2px]">
                <button
                  type="button"
                  onClick={() => studioController.exportRigDebugReport(activeChar.id)}
                  className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-sky-300 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  Report
                </button>
                <button
                  type="button"
                  onClick={() => studioController.runCharacterLiveFKTest(activeChar.id)}
                  className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-emerald-300 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  FK Test
                </button>
                <button
                  type="button"
                  onClick={() => studioController.runCharacterIKSelfTest(activeChar.id)}
                  className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#FF9500] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Activity className="w-3 h-3" />
                  IK Test
                </button>
              </div>

              {liveFKTest && (
                <div
                  className={`p-1.5 rounded-[4px] border text-[11px] space-y-0.5 ${
                    liveFKTest.passed
                      ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-200'
                      : 'bg-red-950/35 border-red-500/35 text-red-200'
                  }`}
                >
                  <div className="flex items-center justify-between font-medium">
                    <span className="flex items-center gap-1">
                      {liveFKTest.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-400" />
                      )}
                      Live FK: {liveFKTest.passed ? 'PASS' : 'FAIL'}
                    </span>
                    <span className="tabular-nums text-[10px] opacity-80">
                      {liveFKTest.timestamp}
                    </span>
                  </div>
                  <div className="text-[10.5px] tabular-nums text-[#e6e8ee]">
                    <div>
                      HumanoidRig: {liveFKTest.humanoidRigResult.passed ? 'PASS' : 'FAIL'} ·{' '}
                      {liveFKTest.humanoidRigResult.maxDisplacementCm.toFixed(2)} cm
                    </div>
                    <div>
                      skeletonLookup: {liveFKTest.skeletonLookupResult.passed ? 'PASS' : 'FAIL'} ·{' '}
                      {liveFKTest.skeletonLookupResult.maxDisplacementCm.toFixed(2)} cm
                    </div>
                    {!liveFKTest.passed && (
                      <div className="text-red-300 text-[10px]">
                        {!liveFKTest.humanoidRigResult.passed
                          ? liveFKTest.humanoidRigResult.reason
                          : liveFKTest.skeletonLookupResult.reason}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {debugInfo?.handleAssertions && debugInfo.handleAssertions.length > 0 && (
                <div className="p-1.5 rounded-[4px] bg-[#242426] border border-[#3a3a3d] text-[10.5px] tabular-nums space-y-0.5">
                  <div className="text-[#9b9ba1] font-medium">
                    Handle Assertions (&lt; 1.0 mm)
                  </div>
                  {debugInfo.handleAssertions.map((ha) => (
                    <div key={ha.slot} className="flex items-center justify-between">
                      <span className="text-[#c7c9d1]">{ha.slot}</span>
                      <span className={ha.passed ? 'text-emerald-400' : 'text-red-400'}>
                        {ha.distanceMm.toFixed(3)} mm · {ha.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {selfTest && (
                <div
                  className={`p-1.5 rounded-[4px] border text-[11px] space-y-1 ${
                    selfTest.passed
                      ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-200'
                      : 'bg-red-950/35 border-red-500/35 text-red-200'
                  }`}
                >
                  <div className="flex items-center justify-between font-medium">
                    <span className="flex items-center gap-1">
                      {selfTest.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-400" />
                      )}
                      {selfTest.passed ? 'Self-test PASSED' : 'Self-test FAILED'}
                    </span>
                    <span className="tabular-nums text-[10px]">
                      {selfTest.passedChecks}/{selfTest.totalChecks}
                    </span>
                  </div>
                  <div className="text-[10.5px] tabular-nums text-[#c7c9d1] space-y-0.5">
                    <div>Max reach err: {selfTest.maxReachErrorCm.toFixed(2)} cm</div>
                    <div>Max drift: {selfTest.maxLengthDriftPct.toFixed(4)}%</div>
                    <div>NaN: {selfTest.hasNaN ? 'DETECTED' : '0'}</div>
                  </div>

                  {selfTest.verification && (
                    <div className="border-t border-[#3a3a3d] pt-1 space-y-0.5 tabular-nums text-[10px]">
                      <div className="flex justify-between">
                        <span className="text-[#9b9ba1]">(a) Handles (&lt;1mm)</span>
                        <span
                          className={
                            selfTest.verification.handlePlacement.every((h) => h.passed)
                              ? 'text-emerald-400'
                              : 'text-red-400'
                          }
                        >
                          {selfTest.verification.handlePlacement.every((h) => h.passed) ? 'PASS' : 'FAIL'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#9b9ba1]">(b) Poles</span>
                        <span
                          className={
                            selfTest.verification.polePlacement.every((p) => p.passed)
                              ? 'text-emerald-400'
                              : 'text-red-400'
                          }
                        >
                          {selfTest.verification.polePlacement.every((p) => p.passed) ? 'PASS' : 'FAIL'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#9b9ba1]">
                          (c) Hips -0.3m (L:{selfTest.verification.hipsLowerPinnedFeet.leftKneeAngleChangeDeg.toFixed(0)}°/R:{selfTest.verification.hipsLowerPinnedFeet.rightKneeAngleChangeDeg.toFixed(0)}°)
                        </span>
                        <span
                          className={
                            selfTest.verification.hipsLowerPinnedFeet.passed
                              ? 'text-emerald-400'
                              : 'text-red-400'
                          }
                        >
                          {selfTest.verification.hipsLowerPinnedFeet.passed ? 'PASS' : 'FAIL'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#9b9ba1]">
                          (d) ForeArm ({selfTest.verification.weightSelectionForeArms.leftSlotReturned ?? '—'}/{selfTest.verification.weightSelectionForeArms.rightSlotReturned ?? '—'})
                        </span>
                        <span
                          className={
                            selfTest.verification.weightSelectionForeArms.passed
                              ? 'text-emerald-400'
                              : 'text-red-400'
                          }
                        >
                          {selfTest.verification.weightSelectionForeArms.passed ? 'PASS' : 'FAIL'}
                        </span>
                      </div>
                    </div>
                  )}

                  {selfTest.holdVerification && (
                    <div className="border-t border-[#3a3a3d] pt-1 space-y-1 tabular-nums text-[10px]">
                      <div className="flex items-center justify-between font-medium">
                        <span>5s Hold Stability</span>
                        <span
                          className={
                            selfTest.holdVerification.xbotMatchesMannequin
                              ? 'text-emerald-400'
                              : 'text-red-400'
                          }
                        >
                          {selfTest.holdVerification.xbotMatchesMannequin ? 'X Bot ≡ Mannequin' : 'MISMATCH'}
                        </span>
                      </div>
                      {[
                        selfTest.holdVerification.mannequin,
                        selfTest.holdVerification.xbot,
                        ...(selfTest.holdVerification.loadedRig
                          ? [selfTest.holdVerification.loadedRig]
                          : []),
                      ].map((rigRes) => (
                        <div
                          key={rigRes.rigLabel}
                          className="p-1 rounded-[3px] bg-[#1b1b1d] border border-[#3a3a3d] space-y-0.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[#e6e8ee] truncate pr-1">{rigRes.rigLabel}</span>
                            <span
                              className={
                                rigRes.allHoldPassed && rigRes.allLayersPassed
                                  ? 'text-emerald-400'
                                  : 'text-red-400'
                              }
                            >
                              {rigRes.allHoldPassed && rigRes.allLayersPassed ? 'PASS' : 'FAIL'}
                            </span>
                          </div>
                          <div className="text-[#9b9ba1] flex flex-wrap gap-x-2">
                            <span>Δrot:{rigRes.maxPerFrameRotDeltaDeg.toFixed(3)}°</span>
                            <span>err:{rigRes.maxReachErrorCm.toFixed(2)}cm</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="max-h-28 overflow-y-auto border-t border-[#3a3a3d] pt-1 space-y-0.5 tabular-nums text-[10px]">
                    {selfTest.items.map((item, idx) => (
                      <div
                        key={`${item.limb}_${item.direction}_${idx}`}
                        className="flex items-center justify-between text-[#c7c9d1]"
                      >
                        <span>
                          {item.limb} {item.direction}
                        </span>
                        <span className={item.passed ? 'text-emerald-400' : 'text-red-400'}>
                          {(item.reachErrorMeters * 100).toFixed(2)}cm {item.passed ? '✓' : '✗'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {debugInfo?.boneOrientation && (
                <div className="rounded-[4px] border border-[#3a3a3d] bg-[#242426] overflow-hidden">
                  <div className="px-2 py-1 border-b border-[#3a3a3d] flex items-center justify-between text-[10.5px]">
                    <span className="text-[#e6e8ee] font-medium">Bone Axes</span>
                    <span
                      className={`tabular-nums ${
                        debugInfo.boneOrientation.differingSlotCount > 0
                          ? 'text-[#FF9500]'
                          : 'text-emerald-400'
                      }`}
                    >
                      {debugInfo.boneOrientation.differingSlotCount}/
                      {debugInfo.boneOrientation.totalComparedSlots} differ
                    </span>
                  </div>
                  <div className="max-h-40 overflow-y-auto">
                    <table className="w-full text-left text-[10px] tabular-nums">
                      <thead className="sticky top-0 bg-[#242426] text-[#9b9ba1] border-b border-[#3a3a3d]">
                        <tr>
                          <th className="px-1.5 py-0.5 font-medium">Slot</th>
                          <th className="px-1.5 py-0.5 font-medium">Mann</th>
                          <th className="px-1.5 py-0.5 font-medium">Load</th>
                          <th className="px-1.5 py-0.5 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#3a3a3d]/50">
                        {debugInfo.boneOrientation.sideBySide.map((row) => {
                          const hasScaleAnomaly =
                            row.loaded.hasNonUniformScale || row.loaded.hasNegativeScale;
                          return (
                            <tr key={row.slot}>
                              <td className="px-1.5 py-0.5 text-[#c7c9d1] truncate max-w-[78px]">
                                {row.slot}
                              </td>
                              <td className="px-1.5 py-0.5 text-[#9b9ba1]">
                                {row.mannequin.angleLocalYToChildDeg !== null
                                  ? `${row.mannequin.angleLocalYToChildDeg.toFixed(0)}°`
                                  : '—'}
                              </td>
                              <td className="px-1.5 py-0.5 text-[#e6e8ee]">
                                {row.loaded.angleLocalYToChildDeg !== null
                                  ? `${row.loaded.angleLocalYToChildDeg.toFixed(0)}°`
                                  : '—'}
                              </td>
                              <td className="px-1.5 py-0.5">
                                {hasScaleAnomaly ? (
                                  <span className="text-red-400">SCALE</span>
                                ) : row.differsFromMannequin ? (
                                  <span className="text-[#FF9500]">
                                    DIFF {row.maxAxisAngleDiffDeg.toFixed(0)}°
                                  </span>
                                ) : (
                                  <span className="text-emerald-400">OK</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="max-h-40 overflow-y-auto rounded-[4px] border border-[#3a3a3d] bg-[#242426]">
                <table className="w-full text-left text-[10.5px] tabular-nums">
                  <thead className="sticky top-0 bg-[#242426] text-[#9b9ba1] border-b border-[#3a3a3d]">
                    <tr>
                      <th className="px-1.5 py-0.5 font-medium">Slot</th>
                      <th className="px-1.5 py-0.5 font-medium">Matched Bone</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#3a3a3d]/50">
                    {ALL_MIXAMO_SLOTS.map((slot) => {
                      const matched = activeChar.rig.slotToBoneName[slot];
                      const isReq = (MIXAMO_REQUIRED_BONES as readonly string[]).includes(slot);
                      return (
                        <tr key={slot}>
                          <td className="px-1.5 py-0.5 text-[#c7c9d1]">
                            {slot}
                            {isReq ? '' : ' *'}
                          </td>
                          <td
                            className={`px-1.5 py-0.5 truncate max-w-[140px] ${
                              matched
                                ? 'text-emerald-300'
                                : isReq
                                  ? 'text-red-400'
                                  : 'text-[#666]'
                            }`}
                          >
                            {matched || (isReq ? 'MISSING' : '—')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </FilterGroup>
          </Section>
        </>
      )}
    </div>
  );
};
