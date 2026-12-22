import React, { useState } from 'react';
import { Aperture, Camera, ChevronDown, Frame, Sliders } from 'lucide-react';
import {
  focalLengthMmToFov,
  fovToFocalLengthMm,
  type CameraViewPreset,
} from '../../core/camera';
import { studioController } from '../../core/studioController';
import type { AspectPreset, FisheyeMode } from '../../core/types';
import { useStudioStore } from '../../store/useStudioStore';
import {
  FilterGroup,
  NumberField,
  Row,
  Section,
  Segmented,
  SelectField,
  SliderRow,
  ToggleCell,
  ToggleRow,
} from './PanelPrimitives';

const PRESET_VIEWS: Array<{ id: CameraViewPreset; label: string }> = [
  { id: 'front', label: 'Front' },
  { id: 'back', label: 'Back' },
  { id: 'left', label: 'Left' },
  { id: 'right', label: 'Right' },
  { id: 'top', label: 'Top' },
  { id: 'bottom', label: 'Bot' },
  { id: 'threeQuarter', label: '3/4' },
];

const ASPECT_PRESETS: AspectPreset[] = ['free', '1:1', '4:5', '16:9', '9:16', '2:3', 'custom'];

export const CameraPanel: React.FC = () => {
  const { camera, updateCamera, updateCameraOverlays, pushHistory } = useStudioStore();
  const [viewsOpen, setViewsOpen] = useState(false);
  const focalMm = fovToFocalLengthMm(camera.fov, camera.sensorWidthMm);

  const toggleDollyZoom = (enabled: boolean) => {
    const sm = studioController.sceneManager;
    if (enabled && sm) {
      const dist = sm.activeCamera.position.distanceTo(sm.orbitControls.target);
      updateCamera({
        dollyZoomEnabled: true,
        dollyReferenceDistance: Math.max(dist, 0.5),
        dollyReferenceFov: camera.fov,
      });
    } else {
      updateCamera({ dollyZoomEnabled: false });
    }
  };

  return (
    <div>
      {/* 1. Lens & Projection */}
      <Section id="cam_lens" title="Lens & Projection" icon={<Aperture className="w-3.5 h-3.5" />}>
        <Row label="Projection">
          <Segmented
            value={camera.orthographic ? 'ortho' : 'persp'}
            options={[
              { value: 'persp', label: 'Perspective' },
              { value: 'ortho', label: 'Orthographic' },
            ]}
            onChange={(v) => {
              updateCamera({ orthographic: v === 'ortho' });
              studioController.sceneManager?.applyCameraSettingsFromStore();
            }}
          />
        </Row>

        <SliderRow
          label="FOV"
          value={camera.fov}
          min={8}
          max={150}
          step={0.5}
          decimals={1}
          unit="°"
          onCommit={() => pushHistory('Camera FOV')}
          onChange={(v) => {
            updateCamera({ fov: v });
            studioController.sceneManager?.applyCameraSettingsFromStore();
          }}
        />

        <SliderRow
          label="Focal Length"
          value={focalMm}
          min={8}
          max={250}
          step={1}
          decimals={0}
          unit="mm"
          onCommit={() => pushHistory('Focal length')}
          onChange={(mm) => {
            const newFov = focalLengthMmToFov(mm, camera.sensorWidthMm);
            updateCamera({ fov: newFov });
            studioController.sceneManager?.applyCameraSettingsFromStore();
          }}
        />

        <Row label="Sensor Width">
          <SelectField
            ariaLabel="Sensor Width"
            value={camera.sensorWidthMm}
            options={[
              { value: 36, label: '36mm Full Frame' },
              { value: 23.5, label: '23.5mm APS-C' },
              { value: 17.3, label: '17.3mm MFT' },
              { value: 43.8, label: '43.8mm Medium Format' },
            ]}
            onChange={(v) => updateCamera({ sensorWidthMm: parseFloat(v) })}
          />
        </Row>

        <SliderRow
          label="Camera Roll"
          hint="Dutch Angle"
          value={camera.roll}
          min={-180}
          max={180}
          step={0.5}
          decimals={1}
          unit="°"
          onCommit={() => pushHistory('Camera roll')}
          onChange={(v) => {
            updateCamera({ roll: v });
            studioController.sceneManager?.requestRender();
          }}
        />

        <ToggleRow
          label="Dolly Zoom"
          hint="Keep subject size constant while adjusting FOV"
          checked={camera.dollyZoomEnabled}
          onChange={toggleDollyZoom}
        />
      </Section>

      {/* 2. Render Camera & Views */}
      <Section id="cam_render" title="Render Camera & Views" icon={<Camera className="w-3.5 h-3.5" />}>
        <ToggleRow
          label="Use Render Cam"
          checked={camera.useRenderCamera}
          onChange={(v) => studioController.sceneManager?.toggleRenderCameraView(v)}
        />
        <Row label="Sync View">
          <button
            type="button"
            onClick={() => {
              studioController.sceneManager?.syncRenderCameraToCurrentView();
              useStudioStore.getState().setStatusMessage('Render camera matched to current view.');
            }}
            className="prop-field w-full px-2 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] cursor-pointer"
          >
            Match Render Cam to View
          </button>
        </Row>
        <Row label="Views">
          <div className="flex items-center gap-1 w-full">
            <button
              type="button"
              onClick={() => setViewsOpen((v) => !v)}
              className="prop-field flex-1 px-2 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#e6e8ee] flex items-center justify-between cursor-pointer"
            >
              <span>Switch Angle</span>
              <ChevronDown
                className={`w-3 h-3 text-[#9b9ba1] transition-transform ${
                  viewsOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            <button
              type="button"
              onClick={() => studioController.sceneManager?.focusOnSelection()}
              className="prop-field px-2.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#FF9500] shrink-0 cursor-pointer"
            >
              Focus
            </button>
          </div>
        </Row>
        {viewsOpen && (
          <div className="p-1.5 rounded-[5px] bg-black/25 border border-white/8 grid grid-cols-4 gap-[2px]">
            {PRESET_VIEWS.map((pv) => (
              <button
                key={pv.id}
                type="button"
                onClick={() => {
                  studioController.setCameraPreset(pv.id);
                  setViewsOpen(false);
                }}
                className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#c7c9d1] cursor-pointer"
              >
                {pv.label}
              </button>
            ))}
          </div>
        )}
        <Row label="Bookmarks" hint="Tap # to recall, S to overwrite">
          <div className="grid grid-cols-5 gap-[2px] w-full">
            {camera.bookmarks.map((bm, i) => (
              <div key={i} className="flex flex-col gap-[2px]">
                <button
                  type="button"
                  disabled={!bm}
                  onClick={() => studioController.recallBookmark(i)}
                  className={`h-[20px] rounded-[4px] border text-[11px] tabular-nums cursor-pointer ${
                    bm
                      ? 'bg-[#2b2b2e] border-[#3a3a3d] text-white hover:bg-[#FF9500] hover:text-[#141416]'
                      : 'bg-[#1b1b1d] border-[#3a3a3d]/40 text-[#555]'
                  }`}
                >
                  {i + 1}
                </button>
                <button
                  type="button"
                  onClick={() => studioController.saveCurrentToBookmark(i)}
                  className="text-[9.5px] text-[#9b9ba1] hover:text-[#FF9500] leading-none cursor-pointer"
                >
                  Save
                </button>
              </div>
            ))}
          </div>
        </Row>
      </Section>

      {/* 3. Composition Overlays */}
      <Section
        id="cam_overlays"
        title="Composition Overlays"
        icon={<Frame className="w-3.5 h-3.5" />}
        defaultOpen={false}
      >
        <Row label="Aspect Ratio">
          <div className="grid grid-cols-4 gap-[2px] w-full">
            {ASPECT_PRESETS.map((ap) => (
              <button
                key={ap}
                type="button"
                onClick={() => updateCameraOverlays({ aspectPreset: ap })}
                className={`prop-field px-1 rounded-[4px] border text-[10.5px] cursor-pointer ${
                  camera.overlays.aspectPreset === ap
                    ? 'bg-[#FF9500] border-[#FF9500] text-[#141416] font-semibold'
                    : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#c7c9d1]'
                }`}
              >
                {ap}
              </button>
            ))}
          </div>
        </Row>

        {camera.overlays.aspectPreset === 'custom' && (
          <Row label="Custom Ratio">
            <NumberField
              ariaLabel="Custom Aspect Width"
              value={camera.overlays.customAspectW}
              min={1}
              max={100}
              step={1}
              decimals={0}
              onChange={(v) => updateCameraOverlays({ customAspectW: Math.max(1, v) })}
            />
            <span className="text-[#8a8a92] text-xs">:</span>
            <NumberField
              ariaLabel="Custom Aspect Height"
              value={camera.overlays.customAspectH}
              min={1}
              max={100}
              step={1}
              decimals={0}
              onChange={(v) => updateCameraOverlays({ customAspectH: Math.max(1, v) })}
            />
          </Row>
        )}

        <FilterGroup keywords="rule of thirds golden ratio center cross safe frame horizon">
          <div className="grid grid-cols-2 gap-[2px]">
            <ToggleCell
              label="Rule of Thirds"
              checked={camera.overlays.ruleOfThirds}
              onChange={(v) => updateCameraOverlays({ ruleOfThirds: v })}
            />
            <ToggleCell
              label="Golden Ratio"
              checked={camera.overlays.goldenRatio}
              onChange={(v) => updateCameraOverlays({ goldenRatio: v })}
            />
            <ToggleCell
              label="Center Cross"
              checked={camera.overlays.centerCross}
              onChange={(v) => updateCameraOverlays({ centerCross: v })}
            />
            <ToggleCell
              label="Safe Frame"
              checked={camera.overlays.safeFrame}
              onChange={(v) => updateCameraOverlays({ safeFrame: v })}
            />
            <ToggleCell
              label="Horizon Line"
              checked={camera.overlays.horizonLine}
              onChange={(v) => updateCameraOverlays({ horizonLine: v })}
            />
          </div>
        </FilterGroup>
      </Section>

      {/* 4. Advanced: Fisheye & Lens Distortion */}
      <Section
        id="cam_advanced"
        title="Advanced"
        icon={<Sliders className="w-3.5 h-3.5" />}
        defaultOpen={false}
      >
        <Row label="Fisheye Mode">
          <SelectField
            ariaLabel="Fisheye & Lens Distortion"
            value={camera.fisheyeMode}
            options={[
              { value: 'rectilinear', label: 'Rectilinear (Off)' },
              { value: 'barrel', label: 'Barrel' },
              { value: 'equidistant', label: 'Equidistant' },
              { value: 'stereographic', label: 'Stereographic' },
            ]}
            onChange={(mode) => {
              updateCamera({ fisheyeMode: mode as FisheyeMode });
              studioController.sceneManager?.applyCameraSettingsFromStore();
            }}
          />
        </Row>

        {camera.fisheyeMode !== 'rectilinear' && (
          <>
            <SliderRow
              label="Distortion"
              value={camera.fisheyeStrength}
              min={0}
              max={1.4}
              step={0.02}
              onChange={(v) => {
                updateCamera({ fisheyeStrength: v });
                studioController.sceneManager?.applyCameraSettingsFromStore();
              }}
            />
            <ToggleRow
              label="Circular Crop"
              checked={camera.fisheyeCircular}
              onChange={(v) => {
                updateCamera({ fisheyeCircular: v });
                studioController.sceneManager?.applyCameraSettingsFromStore();
              }}
            />
          </>
        )}
      </Section>
    </div>
  );
};
