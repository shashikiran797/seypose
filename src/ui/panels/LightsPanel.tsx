import React from 'react';
import { Copy, Globe, Plus, Sparkles, Sun, Trash2 } from 'lucide-react';
import { studioController } from '../../core/studioController';
import type { LightPresetId, LightType, SceneLightData } from '../../core/types';
import { useStudioStore } from '../../store/useStudioStore';
import {
  ColorField,
  FilterGroup,
  Row,
  Section,
  Segmented,
  SelectField,
  SliderRow,
  TogglePairRow,
  ToggleRow,
  XYZRow,
} from './PanelPrimitives';

const LIGHT_PRESETS: Array<{ id: LightPresetId; label: string }> = [
  { id: 'studio3', label: 'Studio 3-Pt' },
  { id: 'rembrandt', label: 'Rembrandt' },
  { id: 'rim', label: 'Rim / Back' },
  { id: 'top', label: 'Top Light' },
  { id: 'dramaticSide', label: 'Dramatic' },
  { id: 'flat', label: 'Flat / Soft' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'moonlight', label: 'Moonlight' },
  { id: 'neon', label: 'Neon Dual' },
];

export const LightsPanel: React.FC = () => {
  const {
    lights,
    activeLightPreset,
    environment,
    selection,
    display,
    applyLightPreset,
    addLight,
    updateLight,
    removeLight,
    updateEnvironment,
    updateDisplay,
    setSelection,
    pushHistory,
  } = useStudioStore();

  const selectedLightId = selection?.kind === 'light' ? selection.lightId : lights[0]?.id ?? null;
  const selectedLight = lights.find((l) => l.id === selectedLightId);

  const handleAddLight = (type: LightType) => {
    pushHistory(`Add ${type} light`);
    const id = `light_${Date.now().toString(36)}`;
    const newLight: SceneLightData = {
      id,
      name: `${type.charAt(0).toUpperCase() + type.slice(1)} Light`,
      type,
      enabled: true,
      color: '#ffffff',
      kelvin: 5500,
      useKelvin: false,
      intensity: type === 'spot' ? 16 : type === 'rect' ? 5 : 1.5,
      position: [2.0, 2.5, 2.0],
      target: [0, 1.0, 0],
      castShadow: type !== 'rect',
      shadowRadius: 3,
      angle: 42,
      penumbra: 0.5,
      width: 2,
      height: 2,
    };
    addLight(newLight);
    setSelection({ kind: 'light', lightId: id });
    studioController.sceneManager?.syncLightsFromStore();
    studioController.sceneManager?.syncSelectionGizmo();
  };

  const handleDuplicate = (light: SceneLightData) => {
    pushHistory('Duplicate light');
    const id = `light_${Date.now().toString(36)}`;
    addLight({
      ...light,
      id,
      name: `${light.name} Copy`,
      position: [light.position[0] + 0.4, light.position[1], light.position[2]],
    });
    setSelection({ kind: 'light', lightId: id });
    studioController.sceneManager?.syncLightsFromStore();
  };

  return (
    <div>
      {/* 1. Lighting Presets */}
      <Section id="light_presets" title="Lighting Presets" icon={<Sparkles className="w-3.5 h-3.5" />}>
        <FilterGroup keywords="studio rembrandt rim top dramatic flat sunset moonlight neon">
          <div className="grid grid-cols-3 gap-[2px]">
            {LIGHT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  pushHistory(`Light preset: ${p.label}`);
                  applyLightPreset(p.id);
                  studioController.sceneManager?.syncLightsFromStore();
                }}
                className={`prop-field px-1.5 rounded-[4px] border text-[11px] truncate cursor-pointer ${
                  activeLightPreset === p.id
                    ? 'bg-[#FF9500] border-[#FF9500] text-[#141416] font-semibold'
                    : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#c7c9d1]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </FilterGroup>
      </Section>

      {/* 2. Scene Lights & Selected Light */}
      <Section id="light_scene" title="Scene Lights" icon={<Sun className="w-3.5 h-3.5" />}>
        <ToggleRow
          label="Light Gizmos"
          checked={display.showLightHelpers}
          onChange={(v) => {
            updateDisplay({ showLightHelpers: v });
            studioController.sceneManager?.syncLightsFromStore();
          }}
        />

        <Row label="Add Light">
          <div className="grid grid-cols-4 gap-[2px] w-full">
            {(['directional', 'point', 'spot', 'rect'] as LightType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => handleAddLight(t)}
                className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[10.5px] text-[#e6e8ee] flex items-center justify-center gap-0.5 capitalize cursor-pointer"
              >
                <Plus className="w-2.5 h-2.5 text-[#FF9500]" />
                <span>{t === 'directional' ? 'Dir' : t}</span>
              </button>
            ))}
          </div>
        </Row>

        <FilterGroup keywords="light list">
          <div className="space-y-[2px] max-h-28 overflow-y-auto pt-0.5">
            {lights.map((l) => {
              const isSel = l.id === selectedLightId;
              return (
                <div
                  key={l.id}
                  onClick={() => {
                    setSelection({ kind: 'light', lightId: l.id });
                    studioController.sceneManager?.syncSelectionGizmo();
                  }}
                  className={`prop-field px-1.5 rounded-[4px] border flex items-center justify-between gap-1.5 cursor-pointer ${
                    isSel
                      ? 'bg-[#FF9500]/16 border-[#FF9500] text-white'
                      : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d]/70 text-[#c7c9d1]'
                  }`}
                >
                  <span className="text-[12px] truncate flex-1">{l.name}</span>
                  <span className="text-[10px] text-[#8a8a92] capitalize">{l.type}</span>
                  <button
                    type="button"
                    title="Duplicate light"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDuplicate(l);
                    }}
                    className="text-[#9b9ba1] hover:text-white p-0.5 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="Delete light"
                    onClick={(e) => {
                      e.stopPropagation();
                      pushHistory('Delete light');
                      removeLight(l.id);
                      studioController.sceneManager?.syncLightsFromStore();
                      studioController.sceneManager?.syncSelectionGizmo();
                    }}
                    className="text-[#9b9ba1] hover:text-red-400 p-0.5 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </FilterGroup>

        {selectedLight && (
          <div className="pt-1 mt-0.5 border-t border-[#3a3a3d] flex flex-col gap-[2px]">
            <TogglePairRow
              labelLeft="Enabled"
              checkedLeft={selectedLight.enabled}
              onChangeLeft={(v) => {
                updateLight(selectedLight.id, { enabled: v });
                studioController.sceneManager?.syncLightsFromStore();
              }}
              labelRight="Kelvin"
              checkedRight={selectedLight.useKelvin}
              onChangeRight={(v) => {
                updateLight(selectedLight.id, { useKelvin: v });
                studioController.sceneManager?.syncLightsFromStore();
              }}
            />

            {selectedLight.useKelvin ? (
              <SliderRow
                label="Temp"
                value={selectedLight.kelvin}
                min={1800}
                max={11000}
                step={100}
                decimals={0}
                unit="K"
                onChange={(v) => {
                  updateLight(selectedLight.id, { kelvin: v });
                  studioController.sceneManager?.syncLightsFromStore();
                }}
              />
            ) : (
              <Row label="Color">
                <ColorField
                  ariaLabel="Light Color"
                  value={selectedLight.color}
                  onChange={(hex) => {
                    updateLight(selectedLight.id, { color: hex });
                    studioController.sceneManager?.syncLightsFromStore();
                  }}
                />
              </Row>
            )}

            <SliderRow
              label="Intensity"
              value={selectedLight.intensity}
              min={0}
              max={selectedLight.type === 'spot' || selectedLight.type === 'point' ? 40 : 10}
              step={0.1}
              decimals={1}
              onCommit={() => pushHistory('Light intensity')}
              onChange={(v) => {
                updateLight(selectedLight.id, { intensity: v });
                studioController.sceneManager?.syncLightsFromStore();
              }}
            />

            {selectedLight.type !== 'rect' && (
              <>
                <ToggleRow
                  label="Cast Shadows"
                  checked={selectedLight.castShadow}
                  onChange={(v) => {
                    updateLight(selectedLight.id, { castShadow: v });
                    studioController.sceneManager?.syncLightsFromStore();
                  }}
                />
                {selectedLight.castShadow && (
                  <SliderRow
                    label="Shadow Blur"
                    value={selectedLight.shadowRadius}
                    min={0.5}
                    max={8}
                    step={0.5}
                    decimals={1}
                    onChange={(v) => {
                      updateLight(selectedLight.id, { shadowRadius: v });
                      studioController.sceneManager?.syncLightsFromStore();
                    }}
                  />
                )}
              </>
            )}

            {selectedLight.type === 'spot' && (
              <>
                <SliderRow
                  label="Cone Angle"
                  value={selectedLight.angle}
                  min={10}
                  max={85}
                  step={1}
                  decimals={0}
                  unit="°"
                  onChange={(v) => {
                    updateLight(selectedLight.id, { angle: v });
                    studioController.sceneManager?.syncLightsFromStore();
                  }}
                />
                <SliderRow
                  label="Penumbra"
                  value={selectedLight.penumbra}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => {
                    updateLight(selectedLight.id, { penumbra: v });
                    studioController.sceneManager?.syncLightsFromStore();
                  }}
                />
              </>
            )}

            {selectedLight.type === 'rect' && (
              <>
                <SliderRow
                  label="Rect Width"
                  value={selectedLight.width}
                  min={0.4}
                  max={6}
                  step={0.2}
                  decimals={1}
                  unit="m"
                  onChange={(v) => {
                    updateLight(selectedLight.id, { width: v });
                    studioController.sceneManager?.syncLightsFromStore();
                  }}
                />
                <SliderRow
                  label="Rect Height"
                  value={selectedLight.height}
                  min={0.4}
                  max={6}
                  step={0.2}
                  decimals={1}
                  unit="m"
                  onChange={(v) => {
                    updateLight(selectedLight.id, { height: v });
                    studioController.sceneManager?.syncLightsFromStore();
                  }}
                />
              </>
            )}

            <XYZRow
              label="Position"
              values={selectedLight.position}
              step={0.1}
              decimals={2}
              unit="m"
              onChange={(next) => {
                updateLight(selectedLight.id, { position: next });
                studioController.sceneManager?.syncLightsFromStore();
              }}
            />
          </div>
        )}
      </Section>

      {/* 3. Environment & Ground (Advanced closed by default) */}
      <Section
        id="light_env"
        title="Environment & Ground"
        icon={<Globe className="w-3.5 h-3.5" />}
        defaultOpen={false}
      >
        <SliderRow
          label="Env Intensity"
          value={environment.envIntensity}
          min={0}
          max={2}
          step={0.05}
          onChange={(v) => {
            updateEnvironment({ envIntensity: v });
            studioController.sceneManager?.syncEnvironmentFromStore();
          }}
        />
        <SliderRow
          label="Env Rotation"
          value={environment.envRotation}
          min={0}
          max={360}
          step={5}
          decimals={0}
          unit="°"
          onChange={(v) => {
            updateEnvironment({ envRotation: v });
            studioController.sceneManager?.syncEnvironmentFromStore();
          }}
        />
        <Row label="Background">
          <Segmented
            value={environment.backgroundMode}
            options={[
              { value: 'solid', label: 'Solid' },
              { value: 'gradient', label: 'Gradient' },
              { value: 'transparent', label: 'Transp' },
            ]}
            onChange={(m) => {
              updateEnvironment({ backgroundMode: m as 'solid' | 'gradient' | 'transparent' });
              studioController.sceneManager?.syncEnvironmentFromStore();
            }}
          />
        </Row>

        {environment.backgroundMode === 'solid' && (
          <Row label="Bg Color">
            <ColorField
              ariaLabel="Background Color"
              value={environment.bgColor}
              onChange={(hex) => {
                updateEnvironment({ bgColor: hex });
                studioController.sceneManager?.syncEnvironmentFromStore();
              }}
            />
          </Row>
        )}

        {environment.backgroundMode === 'gradient' && (
          <Row label="Gradient">
            <ColorField
              ariaLabel="Gradient Top"
              value={environment.bgGradientTop}
              onChange={(hex) => {
                updateEnvironment({ bgGradientTop: hex });
                studioController.sceneManager?.syncEnvironmentFromStore();
              }}
            />
            <ColorField
              ariaLabel="Gradient Bottom"
              value={environment.bgGradientBottom}
              onChange={(hex) => {
                updateEnvironment({ bgGradientBottom: hex });
                studioController.sceneManager?.syncEnvironmentFromStore();
              }}
            />
          </Row>
        )}

        <TogglePairRow
          labelLeft="Ground Plane"
          checkedLeft={environment.showGround}
          onChangeLeft={(v) => {
            updateEnvironment({ showGround: v });
            studioController.sceneManager?.syncEnvironmentFromStore();
          }}
          labelRight="Floor Grid"
          checkedRight={environment.showGrid}
          onChangeRight={(v) => {
            updateEnvironment({ showGrid: v });
            studioController.sceneManager?.syncEnvironmentFromStore();
          }}
        />

        {environment.showGround && (
          <>
            <ToggleRow
              label="Shadow-Catcher"
              checked={environment.groundShadowCatcher}
              onChange={(v) => {
                updateEnvironment({ groundShadowCatcher: v });
                studioController.sceneManager?.syncEnvironmentFromStore();
              }}
            />
            {!environment.groundShadowCatcher && (
              <Row label="Ground Color">
                <ColorField
                  ariaLabel="Ground Color"
                  value={environment.groundColor}
                  onChange={(hex) => {
                    updateEnvironment({ groundColor: hex });
                    studioController.sceneManager?.syncEnvironmentFromStore();
                  }}
                />
              </Row>
            )}
          </>
        )}

        <Row label="Shadow Quality">
          <SelectField
            ariaLabel="Shadow Quality"
            value={environment.shadowQuality}
            options={[
              { value: 'low', label: 'Low (512)' },
              { value: 'medium', label: 'Medium (1024)' },
              { value: 'high', label: 'High (2048)' },
            ]}
            onChange={(q) => {
              updateEnvironment({ shadowQuality: q as 'low' | 'medium' | 'high' });
              studioController.sceneManager?.syncLightsFromStore();
            }}
          />
        </Row>
      </Section>
    </div>
  );
};
