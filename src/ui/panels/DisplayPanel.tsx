import React, { useRef } from 'react';
import * as THREE from 'three';
import {
  Camera,
  Eye,
  Image,
  Monitor,
  Move3d,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { studioController } from '../../core/studioController';
import type { RenderMode } from '../../core/types';
import { useInspectorPrefsStore } from '../../store/useInspectorPrefsStore';
import { DEFAULT_VIEW_PARAMS, useStudioStore } from '../../store/useStudioStore';
import {
  ColorField,
  FilterGroup,
  NumberField,
  Row,
  Section,
  Segmented,
  SliderRow,
  ToggleCell,
  TogglePairRow,
  ToggleRow,
  XYZRow,
} from './PanelPrimitives';

const _refEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _refQuat = new THREE.Quaternion();

function refQuatToDeg(q: [number, number, number, number]): [number, number, number] {
  _refQuat.set(q[0], q[1], q[2], q[3]).normalize();
  _refEuler.setFromQuaternion(_refQuat, 'XYZ');
  return [
    THREE.MathUtils.radToDeg(_refEuler.x),
    THREE.MathUtils.radToDeg(_refEuler.y),
    THREE.MathUtils.radToDeg(_refEuler.z),
  ];
}

function refDegToQuat(deg: [number, number, number]): [number, number, number, number] {
  _refEuler.set(
    THREE.MathUtils.degToRad(deg[0]),
    THREE.MathUtils.degToRad(deg[1]),
    THREE.MathUtils.degToRad(deg[2]),
    'XYZ'
  );
  _refQuat.setFromEuler(_refEuler).normalize();
  return [_refQuat.x, _refQuat.y, _refQuat.z, _refQuat.w];
}

const RENDER_MODES: Array<{ id: RenderMode; label: string }> = [
  { id: 'shaded', label: 'Shaded' },
  { id: 'clay', label: 'Clay' },
  { id: 'unlit', label: 'Flat' },
  { id: 'wireframe', label: 'Wire' },
  { id: 'xray', label: 'X-Ray' },
  { id: 'skeleton', label: 'Skeleton' },
  { id: 'silhouette', label: 'Silh.' },
  { id: 'depth', label: 'Depth' },
  { id: 'normal', label: 'Normal' },
  { id: 'lineart', label: 'Line-Art' },
];

export const DisplayPanel: React.FC = () => {
  const refImgInput = useRef<HTMLInputElement>(null);
  const {
    display,
    environment,
    referenceImage,
    selection,
    setSelection,
    updateDisplay,
    updateViewParams,
    updateEnvironment,
    updateReferenceImage,
  } = useStudioStore();
  const { density, setDensity } = useInspectorPrefsStore();

  const patchRef = (patch: Partial<typeof referenceImage>) => {
    updateReferenceImage(patch);
    studioController.sceneManager?.syncReferencePlaneFromStore();
  };

  const handleLoadRefImg = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new window.Image();
      img.onload = () => {
        const aspect = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1;
        patchRef({
          dataUrl,
          fileName: file.name,
          visible: true,
          offsetX: 0,
          offsetY: 0,
          scale: 1,
          aspect,
        });
        if (referenceImage.mode === 'plane') {
          setSelection({ kind: 'referencePlane' });
          studioController.sceneManager?.syncSelectionGizmo();
        }
      };
      img.onerror = () => {
        patchRef({
          dataUrl,
          fileName: file.name,
          visible: true,
          offsetX: 0,
          offsetY: 0,
          scale: 1,
          aspect: 1,
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div>
      {/* 1. Render Mode (3-column chip grid + Toon Outline) */}
      <Section id="render_mode" title="Render Mode" icon={<Monitor className="w-3.5 h-3.5" />}>
        <FilterGroup keywords="shaded clay flat wireframe xray skeleton silhouette depth normal line-art">
          <div className="grid grid-cols-3 gap-[2px]">
            {RENDER_MODES.map((m) => {
              const active = display.renderMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    updateDisplay({ renderMode: m.id });
                    studioController.sceneManager?.applyRenderMode();
                  }}
                  className={`prop-field px-1.5 rounded-[4px] border text-[11.5px] truncate cursor-pointer ${
                    active
                      ? 'bg-[#FF9500] border-[#FF9500] text-[#141416] font-semibold'
                      : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#c7c9d1]'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </FilterGroup>

        <ToggleRow
          label="Ambient Occlusion"
          checked={display.aoEnabled}
          onChange={(v) => {
            updateDisplay({ aoEnabled: v });
            studioController.sceneManager?.syncViewModeParams();
            studioController.sceneManager?.requestRender();
          }}
        />
        {display.aoEnabled && (
          <>
            <SliderRow
              label="AO Intensity"
              value={display.aoIntensity}
              min={0.05}
              max={1.0}
              step={0.02}
              decimals={2}
              onChange={(v) => {
                updateDisplay({ aoIntensity: v });
                studioController.sceneManager?.syncViewModeParams();
                studioController.sceneManager?.requestRender();
              }}
            />
            <SliderRow
              label="AO Radius"
              value={display.aoRadius}
              min={0.5}
              max={4.0}
              step={0.1}
              decimals={1}
              onChange={(v) => {
                updateDisplay({ aoRadius: v });
                studioController.sceneManager?.syncViewModeParams();
                studioController.sceneManager?.requestRender();
              }}
            />
          </>
        )}

        {/* Active Render Mode Parameters */}
        <div className="pt-1 mt-1 border-t border-[#3a3a3d]/70 space-y-[2px]">
          <div className="flex items-center justify-between px-0.5 pb-0.5">
            <span className="text-[10.5px] font-semibold text-[#9b9ba1]">
              {RENDER_MODES.find((m) => m.id === display.renderMode)?.label ?? 'Mode'} Parameters
            </span>
            <button
              type="button"
              title="Reset current render mode parameters"
              onClick={() => {
                const mode = display.renderMode;
                updateViewParams(mode, DEFAULT_VIEW_PARAMS[mode]);
                if (mode === 'shaded' || mode === 'clay' || mode === 'lineart') {
                  updateDisplay({ aoEnabled: false, aoIntensity: 0.48, aoRadius: 1.6 });
                }
                studioController.sceneManager?.applyRenderMode();
              }}
              className="h-[18px] px-1.5 rounded-[3px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[10px] text-[#c7c9d1] flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              Reset
            </button>
          </div>

          {display.renderMode === 'shaded' && (
            <>
              <SliderRow
                label="Exposure"
                value={display.viewParams.shaded.exposure}
                min={0.4}
                max={2.0}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('shaded', { exposure: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Contrast"
                value={display.viewParams.shaded.contrast}
                min={0.5}
                max={1.8}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('shaded', { contrast: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Saturation"
                value={display.viewParams.shaded.saturation}
                min={0}
                max={2.0}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('shaded', { saturation: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
            </>
          )}

          {display.renderMode === 'clay' && (
            <>
              <Row label="Clay Color">
                <ColorField
                  ariaLabel="Clay Color"
                  value={display.viewParams.clay.color}
                  onChange={(v) => {
                    updateViewParams('clay', { color: v });
                    studioController.sceneManager?.applyRenderMode();
                  }}
                />
              </Row>
              <SliderRow
                label="Roughness"
                value={display.viewParams.clay.roughness}
                min={0.05}
                max={1.0}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('clay', { roughness: v });
                  studioController.sceneManager?.applyRenderMode();
                }}
              />
              <SliderRow
                label="Metalness"
                value={display.viewParams.clay.metalness}
                min={0}
                max={1.0}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('clay', { metalness: v });
                  studioController.sceneManager?.applyRenderMode();
                }}
              />
            </>
          )}

          {display.renderMode === 'unlit' && (
            <>
              <SliderRow
                label="Brightness"
                value={display.viewParams.unlit.brightness}
                min={0.3}
                max={2.0}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('unlit', { brightness: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Saturation"
                value={display.viewParams.unlit.saturation}
                min={0}
                max={2.0}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('unlit', { saturation: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
            </>
          )}

          {display.renderMode === 'wireframe' && (
            <>
              <Row label="Wire Color">
                <ColorField
                  ariaLabel="Wire Color"
                  value={display.viewParams.wireframe.color}
                  onChange={(v) => {
                    updateViewParams('wireframe', { color: v });
                    studioController.sceneManager?.applyRenderMode();
                  }}
                />
              </Row>
              <SliderRow
                label="Opacity"
                value={display.viewParams.wireframe.opacity}
                min={0.1}
                max={1.0}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('wireframe', { opacity: v });
                  studioController.sceneManager?.applyRenderMode();
                }}
              />
            </>
          )}

          {display.renderMode === 'xray' && (
            <>
              <Row label="Tint Color">
                <ColorField
                  ariaLabel="X-Ray Tint Color"
                  value={display.viewParams.xray.color}
                  onChange={(v) => {
                    updateViewParams('xray', { color: v });
                    studioController.sceneManager?.applyRenderMode();
                  }}
                />
              </Row>
              <SliderRow
                label="Opacity"
                value={display.viewParams.xray.opacity}
                min={0.08}
                max={0.85}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('xray', { opacity: v });
                  studioController.sceneManager?.applyRenderMode();
                }}
              />
            </>
          )}

          {display.renderMode === 'skeleton' && (
            <>
              <SliderRow
                label="Bone Scale"
                value={display.viewParams.skeleton.boneScale}
                min={0.2}
                max={2.0}
                step={0.05}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('skeleton', { boneScale: v });
                  studioController.sceneManager?.applyRenderMode();
                }}
              />
              <SliderRow
                label="Ghost Mesh"
                value={display.viewParams.skeleton.ghostOpacity}
                min={0}
                max={0.5}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('skeleton', { ghostOpacity: v });
                  studioController.sceneManager?.applyRenderMode();
                }}
              />
            </>
          )}

          {display.renderMode === 'silhouette' && (
            <>
              <Row label="Figure Color">
                <ColorField
                  ariaLabel="Silhouette Figure Color"
                  value={display.viewParams.silhouette.figureColor}
                  onChange={(v) => {
                    updateViewParams('silhouette', { figureColor: v });
                    studioController.sceneManager?.syncViewModeParams();
                    studioController.sceneManager?.syncEnvironmentFromStore();
                    studioController.sceneManager?.requestRender();
                  }}
                />
              </Row>
              <Row label="Background">
                <ColorField
                  ariaLabel="Silhouette Background Color"
                  value={display.viewParams.silhouette.bgColor}
                  onChange={(v) => {
                    updateViewParams('silhouette', { bgColor: v });
                    studioController.sceneManager?.syncViewModeParams();
                    studioController.sceneManager?.syncEnvironmentFromStore();
                    studioController.sceneManager?.requestRender();
                  }}
                />
              </Row>
            </>
          )}

          {display.renderMode === 'depth' && (
            <>
              <SliderRow
                label="Near"
                value={display.viewParams.depth.near}
                min={0.1}
                max={6.0}
                step={0.1}
                decimals={1}
                unit="m"
                onChange={(v) => {
                  updateViewParams('depth', { near: v, autoRange: false });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Far"
                value={display.viewParams.depth.far}
                min={1.0}
                max={20.0}
                step={0.2}
                decimals={1}
                unit="m"
                onChange={(v) => {
                  updateViewParams('depth', { far: v, autoRange: false });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Gamma"
                value={display.viewParams.depth.gamma}
                min={0.3}
                max={2.5}
                step={0.05}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('depth', { gamma: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <TogglePairRow
                labelLeft="Invert"
                checkedLeft={display.viewParams.depth.invert}
                onChangeLeft={(v) => {
                  updateViewParams('depth', { invert: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
                labelRight="Auto Range"
                checkedRight={display.viewParams.depth.autoRange}
                onChangeRight={(v) => {
                  updateViewParams('depth', { autoRange: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
            </>
          )}

          {display.renderMode === 'normal' && (
            <SliderRow
              label="Contrast"
              value={display.viewParams.normal.contrast}
              min={0.5}
              max={2.0}
              step={0.02}
              decimals={2}
              onChange={(v) => {
                updateViewParams('normal', { contrast: v });
                studioController.sceneManager?.syncViewModeParams();
                studioController.sceneManager?.requestRender();
              }}
            />
          )}

          {display.renderMode === 'lineart' && (
            <>
              <Row label="Ink Color">
                <ColorField
                  ariaLabel="Line-Art Ink Color"
                  value={display.viewParams.lineart.inkColor}
                  onChange={(v) => {
                    updateViewParams('lineart', { inkColor: v });
                    studioController.sceneManager?.syncViewModeParams();
                    studioController.sceneManager?.syncEnvironmentFromStore();
                    studioController.sceneManager?.requestRender();
                  }}
                />
              </Row>
              <Row label="Paper Color">
                <ColorField
                  ariaLabel="Line-Art Paper Color"
                  value={display.viewParams.lineart.paperColor}
                  onChange={(v) => {
                    updateViewParams('lineart', { paperColor: v });
                    studioController.sceneManager?.syncViewModeParams();
                    studioController.sceneManager?.syncEnvironmentFromStore();
                    studioController.sceneManager?.requestRender();
                  }}
                />
              </Row>
              <SliderRow
                label="Thickness"
                value={display.viewParams.lineart.thickness}
                min={0.6}
                max={2.8}
                step={0.05}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('lineart', { thickness: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Edge Thresh"
                value={display.viewParams.lineart.threshold}
                min={0.06}
                max={0.6}
                step={0.01}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('lineart', { threshold: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Hatch Str."
                value={display.viewParams.lineart.hatchStrength}
                min={0}
                max={1.0}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('lineart', { hatchStrength: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Hatch Density"
                value={display.viewParams.lineart.hatchDensity}
                min={0.4}
                max={2.2}
                step={0.05}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('lineart', { hatchDensity: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Shadow Cut"
                value={display.viewParams.lineart.shadowThreshold}
                min={0.25}
                max={0.85}
                step={0.01}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('lineart', { shadowThreshold: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Hatch Angle"
                value={display.viewParams.lineart.hatchAngle}
                min={-90}
                max={90}
                step={1}
                decimals={0}
                unit="°"
                onChange={(v) => {
                  updateViewParams('lineart', { hatchAngle: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
              <SliderRow
                label="Paper Grain"
                value={display.viewParams.lineart.paperGrain}
                min={0}
                max={1.0}
                step={0.02}
                decimals={2}
                onChange={(v) => {
                  updateViewParams('lineart', { paperGrain: v });
                  studioController.sceneManager?.syncViewModeParams();
                  studioController.sceneManager?.requestRender();
                }}
              />
            </>
          )}
        </div>

        <ToggleRow
          label="Toon / Edge Outline"
          checked={display.outlineEnabled}
          onChange={(v) => {
            updateDisplay({ outlineEnabled: v });
            studioController.sceneManager?.applyRenderMode();
          }}
        />
        {(display.outlineEnabled || display.renderMode === 'lineart') && (
          <>
            <SliderRow
              label="Line Thickness"
              value={display.outlineThickness}
              min={0.5}
              max={3.5}
              step={0.1}
              decimals={1}
              onChange={(v) => {
                updateDisplay({ outlineThickness: v });
                studioController.sceneManager?.applyRenderMode();
              }}
            />
            <Row label="Outline Color">
              <ColorField
                ariaLabel="Ink / Outline Color"
                value={display.outlineColor}
                onChange={(hex) => {
                  updateDisplay({ outlineColor: hex });
                  studioController.sceneManager?.applyRenderMode();
                }}
              />
            </Row>
          </>
        )}
      </Section>

      {/* 2. Viewport Visibility (2-column grid of compact toggles) */}
      <Section id="viewport_visibility" title="Viewport Visibility" icon={<Eye className="w-3.5 h-3.5" />}>
        <div className="grid grid-cols-2 gap-[2px]">
          <ToggleCell
            label="Joint Dots"
            hint="Show Joints (FK Dots)"
            checked={display.showJointHandles}
            onChange={(v) => {
              updateDisplay({ showJointHandles: v });
              studioController.sceneManager?.syncAllCharacterHandles();
              studioController.sceneManager?.syncSelectionGizmo();
              studioController.sceneManager?.requestRender();
            }}
          />
          <ToggleCell
            label="IK Handles"
            hint="Show IK Handles"
            checked={display.showIKHandles}
            onChange={(v) => {
              updateDisplay({ showIKHandles: v });
              studioController.sceneManager?.syncAllCharacterHandles();
              studioController.sceneManager?.syncGoldPinHalos();
              studioController.sceneManager?.syncSelectionGizmo();
              studioController.sceneManager?.requestRender();
            }}
          />
          <ToggleCell
            label="Center of Mass"
            hint="Show Center of Mass & Support"
            checked={display.showCenterOfMass}
            onChange={(v) => {
              updateDisplay({ showCenterOfMass: v });
              studioController.sceneManager?.syncAllCharacterHandles();
            }}
          />
          <ToggleCell
            label="Always On Top"
            hint="Handles Always On Top (X-Ray)"
            checked={display.handlesAlwaysOnTop}
            onChange={(v) => {
              updateDisplay({ handlesAlwaysOnTop: v });
              studioController.sceneManager?.syncAllCharacterHandles();
            }}
          />
          <ToggleCell
            label="Skeleton Bones"
            hint="Show Skeleton Bones"
            checked={display.showBones}
            onChange={(v) => {
              updateDisplay({ showBones: v });
              studioController.sceneManager?.syncAllCharacterHandles();
            }}
          />
          <ToggleCell
            label="Floor Grid"
            hint="Show Floor Grid"
            checked={environment.showGrid}
            onChange={(v) => {
              updateEnvironment({ showGrid: v });
              studioController.sceneManager?.syncEnvironmentFromStore();
            }}
          />
          <ToggleCell
            label="Floor Plane"
            hint="Show Floor Plane"
            checked={environment.showGround}
            onChange={(v) => {
              updateEnvironment({ showGround: v });
              studioController.sceneManager?.syncEnvironmentFromStore();
            }}
          />
          <ToggleCell
            label="Light Helpers"
            hint="Show Light Helpers"
            checked={display.showLightHelpers}
            onChange={(v) => {
              updateDisplay({ showLightHelpers: v });
              studioController.sceneManager?.syncLightsFromStore();
            }}
          />
          <ToggleCell
            label="Cameras"
            hint="Show Cameras"
            checked={display.showCameras}
            onChange={(v) => {
              updateDisplay({ showCameras: v });
              studioController.sceneManager?.syncRenderCameraHelper();
            }}
          />
        </div>
      </Section>

      {/* 3. Gizmos & UI Density */}
      <Section id="gizmos" title="Gizmos & Panel" icon={<SlidersHorizontal className="w-3.5 h-3.5" />}>
        <SliderRow
          label="Gizmo Size"
          value={display.gizmoSize}
          min={0.4}
          max={2.0}
          step={0.05}
          decimals={2}
          unit="×"
          onChange={(v) => {
            updateDisplay({ gizmoSize: v });
            studioController.sceneManager?.syncGizmoSettings();
          }}
        />
        <Row label="Density" hint="Switch panel row density between Compact and Comfortable">
          <Segmented
            value={density}
            options={[
              { value: 'compact', label: 'Compact' },
              { value: 'comfortable', label: 'Comfortable' },
            ]}
            onChange={(v) => setDensity(v as 'compact' | 'comfortable')}
          />
        </Row>
      </Section>

      {/* 4. Reference Image */}
      <Section id="reference_image" title="Reference Image" icon={<Image className="w-3.5 h-3.5" />}>
        <Row label="Photo">
          <button
            type="button"
            onClick={() => refImgInput.current?.click()}
            className="prop-field flex-1 px-2 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] flex items-center justify-center gap-1.5 truncate cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#FF9500] shrink-0" />
            <span className="truncate">
              {referenceImage.dataUrl ? 'Replace Image' : 'Import Photo'}
            </span>
          </button>
          {referenceImage.dataUrl && (
            <button
              type="button"
              title="Remove reference image"
              onClick={() => {
                if (selection?.kind === 'referencePlane') setSelection(null);
                patchRef({ dataUrl: null, fileName: null });
                studioController.sceneManager?.syncSelectionGizmo();
              }}
              className="prop-field w-[26px] rounded-[4px] bg-[#2b2b2e] hover:bg-red-500/20 border border-[#3a3a3d] text-[#9b9ba1] hover:text-red-400 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <input
            ref={refImgInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleLoadRefImg}
          />
        </Row>

        {referenceImage.dataUrl && (
          <>
            <Row label="Mode" hint="On-Screen overlay or 3D plane you can move & rotate in the viewport">
              <Segmented
                value={referenceImage.mode}
                options={[
                  { value: 'screen', label: 'On Screen' },
                  { value: 'plane', label: '3D Plane' },
                ]}
                onChange={(v) => {
                  const nextMode = v as 'screen' | 'plane';
                  patchRef({ mode: nextMode, visible: true });
                  if (nextMode === 'plane') {
                    setSelection({ kind: 'referencePlane' });
                  } else if (selection?.kind === 'referencePlane') {
                    setSelection(null);
                  }
                  studioController.sceneManager?.syncSelectionGizmo();
                }}
              />
            </Row>

            <TogglePairRow
              labelLeft="Visible"
              checkedLeft={referenceImage.visible}
              onChangeLeft={(v) => {
                patchRef({ visible: v });
                studioController.sceneManager?.syncSelectionGizmo();
              }}
              labelRight={referenceImage.mode === 'plane' ? 'Lock Plane' : 'Lock Pos'}
              checkedRight={referenceImage.locked}
              onChangeRight={(v) => {
                patchRef({ locked: v });
                studioController.sceneManager?.syncSelectionGizmo();
              }}
            />

            <SliderRow
              label="Opacity"
              value={referenceImage.opacity}
              min={0.05}
              max={1}
              step={0.05}
              onChange={(v) => patchRef({ opacity: v })}
            />
            <SliderRow
              label="Scale"
              value={referenceImage.scale}
              min={0.2}
              max={4}
              step={0.05}
              unit="×"
              onChange={(v) => patchRef({ scale: v })}
            />

            {referenceImage.mode === 'screen' ? (
              <>
                <Row label="Layer">
                  <Segmented
                    value={referenceImage.layer}
                    options={[
                      { value: 'behind', label: 'Behind Model' },
                      { value: 'front', label: 'In Front' },
                    ]}
                    onChange={(v) => patchRef({ layer: v as 'behind' | 'front' })}
                  />
                </Row>
                <Row label="Offset">
                  <div className="grid grid-cols-2 gap-[2px] w-full">
                    <NumberField
                      ariaLabel="Reference Offset X"
                      value={referenceImage.offsetX}
                      min={-600}
                      max={600}
                      step={5}
                      decimals={0}
                      unit="px"
                      accentColor="#ef4444"
                      onChange={(v) => patchRef({ offsetX: v })}
                    />
                    <NumberField
                      ariaLabel="Reference Offset Y"
                      value={referenceImage.offsetY}
                      min={-600}
                      max={600}
                      step={5}
                      decimals={0}
                      unit="px"
                      accentColor="#22c55e"
                      onChange={(v) => patchRef({ offsetY: v })}
                    />
                  </div>
                </Row>
              </>
            ) : (
              <>
                <Row label="Plane">
                  <div className="grid grid-cols-3 gap-[2px] w-full">
                    <button
                      type="button"
                      title="Select plane to move & rotate with gizmo"
                      onClick={() => {
                        setSelection({ kind: 'referencePlane' });
                        studioController.sceneManager?.syncSelectionGizmo();
                      }}
                      className={`prop-field px-1 rounded-[4px] border text-[11px] flex items-center justify-center gap-1 cursor-pointer ${
                        selection?.kind === 'referencePlane'
                          ? 'bg-[#FF9500]/20 border-[#FF9500] text-[#FF9500] font-semibold'
                          : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#e6e8ee]'
                      }`}
                    >
                      <Move3d className="w-3 h-3" />
                      <span>Gizmo</span>
                    </button>
                    <button
                      type="button"
                      title="Place plane facing current camera"
                      onClick={() => {
                        setSelection({ kind: 'referencePlane' });
                        studioController.sceneManager?.faceReferencePlaneToCamera();
                      }}
                      className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#e6e8ee] flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Camera className="w-3 h-3" />
                      <span>To Cam</span>
                    </button>
                    <button
                      type="button"
                      title="Reset 3D plane transform"
                      onClick={() => {
                        patchRef({
                          planePosition: [0, 1.0, -1.2],
                          planeRotation: [0, 0, 0, 1],
                          scale: 1,
                        });
                        studioController.sceneManager?.syncSelectionGizmo();
                      }}
                      className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#c7c9d1] flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  </div>
                </Row>
                <XYZRow
                  label="Position"
                  values={referenceImage.planePosition}
                  step={0.05}
                  decimals={2}
                  unit="m"
                  onChange={(pos) => {
                    patchRef({ planePosition: pos });
                    studioController.sceneManager?.syncSelectionGizmo();
                  }}
                />
                <XYZRow
                  label="Rotation"
                  values={refQuatToDeg(referenceImage.planeRotation)}
                  step={1}
                  decimals={1}
                  unit="°"
                  onChange={(deg) => {
                    patchRef({ planeRotation: refDegToQuat(deg) });
                    studioController.sceneManager?.syncSelectionGizmo();
                  }}
                />
                <ToggleRow
                  label="Double-Sided"
                  checked={referenceImage.planeDoubleSided}
                  onChange={(v) => patchRef({ planeDoubleSided: v })}
                />
              </>
            )}
          </>
        )}
      </Section>
    </div>
  );
};
