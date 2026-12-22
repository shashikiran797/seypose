import React, { useRef, useState } from 'react';
import {
  Clipboard,
  Download,
  FileDown,
  FileUp,
  FolderOpen,
  ImageDown,
  PersonStanding,
  Save,
} from 'lucide-react';
import { studioController } from '../../core/studioController';
import { useStudioStore } from '../../store/useStudioStore';
import {
  FilterGroup,
  NumberField,
  Row,
  Section,
  Segmented,
  ToggleRow,
} from './PanelPrimitives';

type ExportPass = 'shaded' | 'depth' | 'normal' | 'lineart' | 'openpose';

export const ExportPanel: React.FC = () => {
  const { activeCharacterId } = useStudioStore();
  const [format, setFormat] = useState<'png' | 'jpg'>('png');
  const [resScale, setResScale] = useState<'1x' | '2x' | '4x' | 'custom'>('1x');
  const [customW, setCustomW] = useState(1920);
  const [customH, setCustomH] = useState(1080);
  const [transparentBg, setTransparentBg] = useState(false);
  const [pass, setPass] = useState<ExportPass>('shaded');

  const poseFileRef = useRef<HTMLInputElement>(null);
  const sceneFileRef = useRef<HTMLInputElement>(null);

  const getExportSize = (): { width: number; height: number } => {
    if (resScale === 'custom') {
      return {
        width: Math.max(64, Math.min(customW, 8192)),
        height: Math.max(64, Math.min(customH, 8192)),
      };
    }
    const mult = resScale === '4x' ? 4 : resScale === '2x' ? 2 : 1;
    const dom = studioController.sceneManager?.renderer.domElement;
    const baseW = dom?.clientWidth || 1280;
    const baseH = dom?.clientHeight || 720;
    return {
      width: Math.min(baseW * mult, 6144),
      height: Math.min(baseH * mult, 6144),
    };
  };

  const runExport = async (copyToClipboard = false) => {
    const { width, height } = getExportSize();
    await studioController.exportImage({
      format: copyToClipboard ? 'png' : format,
      width,
      height,
      pass,
      transparentBackground: transparentBg,
      copyToClipboard,
    });
  };

  return (
    <div>
      {/* 1. Image & Reference Pass Export */}
      <Section id="export_image" title="Render & Reference Pass" icon={<ImageDown className="w-3.5 h-3.5" />}>
        <Row label="Output Pass">
          <div className="grid grid-cols-3 gap-[2px] w-full">
            {(
              [
                ['shaded', 'Render'],
                ['openpose', 'OpenPose'],
                ['depth', 'Depth'],
                ['normal', 'Normal'],
                ['lineart', 'Line-Art'],
              ] as Array<[ExportPass, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPass(id)}
                className={`prop-field px-1 rounded-[4px] border text-[11px] truncate cursor-pointer ${
                  pass === id
                    ? 'bg-[#FF9500] border-[#FF9500] text-[#141416] font-semibold'
                    : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#c7c9d1]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>

        <Row label="Resolution">
          <Segmented
            value={resScale}
            options={[
              { value: '1x', label: '1×' },
              { value: '2x', label: '2×' },
              { value: '4x', label: '4×' },
              { value: 'custom', label: 'Custom' },
            ]}
            onChange={(r) => setResScale(r as '1x' | '2x' | '4x' | 'custom')}
          />
        </Row>

        {resScale === 'custom' && (
          <Row label="Size (px)">
            <NumberField
              ariaLabel="Custom Export Width"
              value={customW}
              min={64}
              max={8192}
              step={16}
              decimals={0}
              onChange={(v) => setCustomW(Math.round(v))}
            />
            <span className="text-[#8a8a92] text-xs">×</span>
            <NumberField
              ariaLabel="Custom Export Height"
              value={customH}
              min={64}
              max={8192}
              step={16}
              decimals={0}
              onChange={(v) => setCustomH(Math.round(v))}
            />
          </Row>
        )}

        <Row label="Format">
          <Segmented
            value={format}
            options={[
              { value: 'png', label: 'PNG' },
              { value: 'jpg', label: 'JPG' },
            ]}
            onChange={(f) => setFormat(f as 'png' | 'jpg')}
          />
        </Row>

        {format === 'png' && pass === 'shaded' && (
          <ToggleRow
            label="Transparent BG"
            checked={transparentBg}
            onChange={(v) => setTransparentBg(v)}
          />
        )}

        <FilterGroup keywords="export image copy clipboard">
          <div className="flex gap-[2px] pt-0.5">
            <button
              type="button"
              onClick={() => runExport(false)}
              className="prop-field flex-1 px-2 rounded-[4px] bg-[#FF9500] hover:bg-[#ffa726] border border-[#FF9500] text-[#141416] font-semibold text-[11.5px] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Image</span>
            </button>
            <button
              type="button"
              title="Copy rendered frame to clipboard"
              onClick={() => runExport(true)}
              className="prop-field px-2.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[#e6e8ee] flex items-center gap-1 text-[11.5px] cursor-pointer"
            >
              <Clipboard className="w-3.5 h-3.5" />
              <span>Copy</span>
            </button>
          </div>
        </FilterGroup>
      </Section>

      {/* 2. Pose & Character Files */}
      <Section
        id="export_char"
        title="Pose & Character"
        icon={<PersonStanding className="w-3.5 h-3.5" />}
      >
        <Row label="Pose JSON">
          <div className="grid grid-cols-2 gap-[2px] w-full">
            <button
              type="button"
              disabled={!activeCharacterId}
              onClick={() => activeCharacterId && studioController.exportPoseJSON(activeCharacterId)}
              className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] flex items-center justify-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5 text-[#FF9500]" />
              <span>Save</span>
            </button>
            <button
              type="button"
              disabled={!activeCharacterId}
              onClick={() => poseFileRef.current?.click()}
              className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] flex items-center justify-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5 text-[#FF9500]" />
              <span>Load</span>
            </button>
            <input
              ref={poseFileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file && activeCharacterId) {
                  studioController.importPoseJSONFile(file, activeCharacterId);
                }
                e.target.value = '';
              }}
            />
          </div>
        </Row>

        <Row label="3D Mesh">
          <button
            type="button"
            disabled={!activeCharacterId}
            onClick={() =>
              activeCharacterId && studioController.exportActiveCharacterGLB(activeCharacterId)
            }
            className="prop-field w-full px-2 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-sky-400" />
            <span>Export Posed GLB</span>
          </button>
        </Row>
      </Section>

      {/* 3. Full Scene Project */}
      <Section id="export_scene" title="Scene Project" icon={<Save className="w-3.5 h-3.5" />}>
        <Row label="Project File">
          <div className="grid grid-cols-2 gap-[2px] w-full">
            <button
              type="button"
              onClick={() => studioController.exportSceneProjectJSON()}
              className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] flex items-center justify-center gap-1 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 text-emerald-400" />
              <span>Save</span>
            </button>
            <button
              type="button"
              onClick={() => sceneFileRef.current?.click()}
              className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] flex items-center justify-center gap-1 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-emerald-400" />
              <span>Load</span>
            </button>
            <input
              ref={sceneFileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) studioController.importSceneProjectJSONFile(file);
                e.target.value = '';
              }}
            />
          </div>
        </Row>
        <p className="text-[11px] text-[#8a8a92] px-0.5 pt-0.5">
          Session autosaves automatically to browser storage.
        </p>
      </Section>
    </div>
  );
};
