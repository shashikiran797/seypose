import React, { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import {
  ArrowDownToLine,
  Box,
  Camera,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Crosshair,
  Eye,
  EyeOff,
  FolderTree,
  Hand,
  Image as ImageIcon,
  Link2,
  Lock,
  Move3d,
  Palette,
  PersonStanding,
  RotateCcw,
  Sun,
  Trash2,
  Unlink,
  Unlock,
} from 'lucide-react';
import { furnitureController } from '../../core/furnitureController';
import {
  isCharacterLocked,
  isLightLocked,
  isPropLocked,
  isRenderCameraLocked,
} from '../../core/sceneLock';
import { studioController } from '../../core/studioController';
import type { HandSide } from '../../core/types';
import { useStudioStore } from '../../store/useStudioStore';
import {
  ColorField,
  FilterGroup,
  NumberField,
  Row,
  Section,
  Segmented,
  SelectField,
  SliderRow,
  TogglePairRow,
  ToggleRow,
  XYZRow,
} from './PanelPrimitives';

const _euler = new THREE.Euler(0, 0, 0, 'XYZ');
const _quat = new THREE.Quaternion();

function quatToDeg(q: [number, number, number, number]): [number, number, number] {
  _quat.set(q[0], q[1], q[2], q[3]).normalize();
  _euler.setFromQuaternion(_quat, 'XYZ');
  return [
    THREE.MathUtils.radToDeg(_euler.x),
    THREE.MathUtils.radToDeg(_euler.y),
    THREE.MathUtils.radToDeg(_euler.z),
  ];
}

function degToQuat(deg: [number, number, number]): [number, number, number, number] {
  _euler.set(
    THREE.MathUtils.degToRad(deg[0]),
    THREE.MathUtils.degToRad(deg[1]),
    THREE.MathUtils.degToRad(deg[2]),
    'XYZ'
  );
  _quat.setFromEuler(_euler).normalize();
  return [_quat.x, _quat.y, _quat.z, _quat.w];
}

const LinkedPill: React.FC<{ count: number }> = ({ count }) =>
  count > 1 ? (
    <span
      title={`Linked across ${count} instances`}
      className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-[3px] bg-[#FF9500]/18 border border-[#FF9500]/45 text-[#FF9500] text-[10px] font-medium tabular-nums"
    >
      <Link2 className="w-2.5 h-2.5" />
      Linked ×{count}
    </span>
  ) : null;

export const SceneTreePanel: React.FC = () => {
  const {
    characters,
    activeCharacterId,
    lights,
    props,
    propDataMap,
    copiedPropId,
    selection,
    camera,
    display,
    referenceImage,
    setSelection,
    setActiveCharacter,
    updateCharacter,
    updateCamera,
    updateLight,
    updateProp,
    updateDisplay,
    updateReferenceImage,
    pushHistory,
  } = useStudioStore();

  const selectedProp = useMemo(
    () => (selection?.kind === 'prop' ? props.find((p) => p.id === selection.propId) ?? null : null),
    [selection, props]
  );

  const selectedSharedData = selectedProp ? propDataMap[selectedProp.dataId] ?? null : null;

  const linkCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of props) {
      map[p.dataId] = (map[p.dataId] ?? 0) + 1;
    }
    return map;
  }, [props]);

  const [nameDraft, setNameDraft] = useState('');
  const [activeMatKey, setActiveMatKey] = useState<string>('');

  useEffect(() => {
    if (selectedProp) {
      setNameDraft(selectedProp.name);
    }
  }, [selectedProp?.id, selectedProp?.name]);

  useEffect(() => {
    if (!selectedSharedData) {
      setActiveMatKey('');
      return;
    }
    const keys = Object.keys(selectedSharedData.materials);
    if (keys.length > 0 && !keys.includes(activeMatKey)) {
      setActiveMatKey(keys[0]);
    }
  }, [selectedSharedData, activeMatKey]);

  const worldProps = useMemo(() => props.filter((p) => !p.attachment), [props]);

  const commitRename = () => {
    if (!selectedProp) return;
    const clean = nameDraft.trim();
    if (clean && clean !== selectedProp.name) {
      pushHistory(`Rename ${selectedProp.name}`);
      furnitureController.renameProp(selectedProp.id, clean);
    } else {
      setNameDraft(selectedProp.name);
    }
  };

  const selectedLinkedCount = selectedProp ? linkCounts[selectedProp.dataId] ?? 1 : 0;
  const matKeys = selectedSharedData ? Object.keys(selectedSharedData.materials) : [];
  const activeMat =
    selectedSharedData && activeMatKey ? selectedSharedData.materials[activeMatKey] ?? null : null;

  const rotDeg: [number, number, number] = selectedProp
    ? quatToDeg(selectedProp.rotation)
    : [0, 0, 0];

  const renderPropRow = (
    prop: (typeof props)[number],
    nestedHand?: HandSide,
    isLastChild = false
  ) => {
    const isSel = selection?.kind === 'prop' && selection.propId === prop.id;
    const links = linkCounts[prop.dataId] ?? 1;
    const parentLocked = prop.attachment
      ? isCharacterLocked(prop.attachment.characterId, characters)
      : false;
    const locked = isPropLocked(prop, characters);
    return (
      <div
        key={prop.id}
        className={`relative flex items-center ${nestedHand ? 'pl-5' : ''}`}
      >
        {nestedHand && (
          <>
            {/* Vertical trunk connector (full height except stops at center on last child) */}
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute left-[9px] top-0 w-px bg-white/18 ${
                isLastChild ? 'h-1/2' : 'bottom-0'
              }`}
            />
            {/* Horizontal branch tick into child node */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-[9px] top-1/2 -translate-y-1/2 w-2.5 h-px bg-white/18"
            />
          </>
        )}
        <div
          onClick={() => {
            setSelection({ kind: 'prop', propId: prop.id });
            studioController.sceneManager?.syncSelectionGizmo();
          }}
          className={`group flex-1 min-w-0 h-[23px] flex items-center justify-between gap-1 px-1.5 rounded-[4px] cursor-pointer transition-colors ${
            locked ? 'opacity-60' : ''
          } ${
            isSel
              ? 'bg-[#FF9500]/18 text-white ring-1 ring-inset ring-[#FF9500]/75'
              : 'hover:bg-white/6 text-[#c7c9d1]'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {nestedHand ? (
              <span
                title={`Parented to ${nestedHand === 'left' ? 'Left' : 'Right'} Hand`}
                className={`px-1 rounded-[3px] text-[9px] font-bold shrink-0 leading-[14px] ${
                  nestedHand === 'left'
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {nestedHand === 'left' ? 'L' : 'R'}
              </span>
            ) : (
              <Box className="w-3.5 h-3.5 text-[#FF9500] shrink-0" />
            )}
            <span className="text-[11.5px] truncate">{prop.name}</span>
            {links > 1 && (
              <span className="text-[10px] text-[#FF9500] tabular-nums shrink-0">
                ×{links}
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              title="Duplicate (Linked)"
              onClick={() => furnitureController.duplicateProp(prop.id)}
              className="p-0.5 text-[#9b9ba1] hover:text-[#FF9500] opacity-0 group-hover:opacity-100 cursor-pointer"
            >
              <CopyPlus className="w-3 h-3" />
            </button>
            <button
              type="button"
              title={
                parentLocked
                  ? 'Locked by parent character'
                  : prop.locked
                    ? 'Unlock object'
                    : 'Lock object'
              }
              onClick={() => {
                updateProp(prop.id, { locked: !prop.locked });
                studioController.sceneManager?.syncSelectionGizmo();
              }}
              className={`p-0.5 cursor-pointer ${
                locked
                  ? 'text-amber-400 hover:text-amber-300'
                  : 'text-[#8a8a92] hover:text-white opacity-0 group-hover:opacity-100'
              }`}
            >
              {locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            </button>
            <button
              type="button"
              title={prop.visible ? 'Hide object' : 'Show object'}
              onClick={() => furnitureController.setPropVisibility(prop.id, !prop.visible)}
              className="p-0.5 text-[#8a8a92] hover:text-white cursor-pointer"
            >
              {prop.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-[#555]" />}
            </button>
            <button
              type="button"
              title="Delete object"
              onClick={() => {
                if (!locked) furnitureController.deleteProp(prop.id);
              }}
              className={`p-0.5 opacity-0 group-hover:opacity-100 ${
                locked
                  ? 'text-[#555] cursor-not-allowed'
                  : 'text-[#8a8a92] hover:text-red-400 cursor-pointer'
              }`}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  const parentingMode = selectedProp?.attachment ? selectedProp.attachment.hand : 'scene';

  return (
    <div>
      {/* Scene Outliner */}
      <Section
        id="outliner"
        title="Scene Outliner"
        icon={<FolderTree className="w-3.5 h-3.5" />}
        headerRight={
          copiedPropId ? (
            <button
              type="button"
              title="Paste Linked Object (Ctrl+V)"
              onClick={() => furnitureController.pasteProp()}
              className="h-[18px] px-1.5 rounded-[3px] bg-[#FF9500]/20 border border-[#FF9500]/50 text-[10px] text-[#FF9500] hover:bg-[#FF9500]/30 flex items-center gap-1 cursor-pointer"
            >
              <ClipboardPaste className="w-2.5 h-2.5" />
              Paste
            </button>
          ) : undefined
        }
      >
        <FilterGroup keywords="render camera reference plane character objects lights">
          <div className="max-h-56 overflow-y-auto py-0.5">
            {/* Render Camera */}
            {(() => {
              const camLocked = isRenderCameraLocked(camera);
              return (
                <div
                  onClick={() => {
                    setSelection({ kind: 'renderCamera' });
                    studioController.sceneManager?.syncSelectionGizmo();
                  }}
                  className={`group h-[23px] flex items-center justify-between gap-1.5 px-1.5 rounded-[4px] cursor-pointer transition-colors ${
                    camLocked ? 'opacity-60' : ''
                  } ${
                    selection?.kind === 'renderCamera'
                      ? 'bg-[#FF9500]/18 text-white ring-1 ring-inset ring-[#FF9500]/75'
                      : 'hover:bg-white/6 text-[#c7c9d1]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Camera className="w-3.5 h-3.5 text-[#9b9ba1] shrink-0" />
                    <span className="text-[11.5px] truncate">Render Camera</span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      title={camLocked ? 'Unlock render camera' : 'Lock render camera'}
                      onClick={() => {
                        updateCamera({ renderCameraLocked: !camLocked });
                        studioController.sceneManager?.syncSelectionGizmo();
                        studioController.sceneManager?.syncRenderCameraHelper();
                      }}
                      className={`p-0.5 cursor-pointer ${
                        camLocked
                          ? 'text-amber-400 hover:text-amber-300'
                          : 'text-[#8a8a92] hover:text-white opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      {camLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      title={display.showCameras ? 'Hide camera helper' : 'Show camera helper'}
                      onClick={() => {
                        updateDisplay({ showCameras: !display.showCameras });
                        studioController.sceneManager?.syncAllCharacterHandles();
                      }}
                      className="p-0.5 text-[#8a8a92] hover:text-white cursor-pointer"
                    >
                      {display.showCameras ? (
                        <Eye className="w-3 h-3" />
                      ) : (
                        <EyeOff className="w-3 h-3 text-[#555]" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* 3D Reference Plane (when active in plane mode) */}
            {referenceImage.dataUrl && referenceImage.mode === 'plane' && (
              <div
                onClick={() => {
                  setSelection({ kind: 'referencePlane' });
                  studioController.sceneManager?.syncSelectionGizmo();
                }}
                className={`group h-[23px] flex items-center justify-between gap-1.5 px-1.5 rounded-[4px] cursor-pointer transition-colors ${
                  referenceImage.locked ? 'opacity-60' : ''
                } ${
                  selection?.kind === 'referencePlane'
                    ? 'bg-[#FF9500]/18 text-white ring-1 ring-inset ring-[#FF9500]/75'
                    : 'hover:bg-white/6 text-[#c7c9d1]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <ImageIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="text-[11.5px] truncate">
                    {referenceImage.fileName || 'Reference Plane'}
                  </span>
                </div>
                <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    title="Focus plane"
                    onClick={() => {
                      setSelection({ kind: 'referencePlane' });
                      studioController.sceneManager?.focusOnSelection();
                    }}
                    className="p-0.5 text-[#8a8a92] hover:text-[#FF9500] opacity-0 group-hover:opacity-100 cursor-pointer"
                  >
                    <Crosshair className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={referenceImage.locked ? 'Unlock plane' : 'Lock plane'}
                    onClick={() => {
                      updateReferenceImage({ locked: !referenceImage.locked });
                      studioController.sceneManager?.syncReferencePlaneFromStore();
                      studioController.sceneManager?.syncSelectionGizmo();
                    }}
                    className={`p-0.5 cursor-pointer ${
                      referenceImage.locked
                        ? 'text-amber-400 hover:text-amber-300'
                        : 'text-[#8a8a92] hover:text-white opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {referenceImage.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  </button>
                  <button
                    type="button"
                    title={referenceImage.visible ? 'Hide plane' : 'Show plane'}
                    onClick={() => {
                      updateReferenceImage({ visible: !referenceImage.visible });
                      studioController.sceneManager?.syncReferencePlaneFromStore();
                      studioController.sceneManager?.syncSelectionGizmo();
                    }}
                    className="p-0.5 text-[#8a8a92] hover:text-white cursor-pointer"
                  >
                    {referenceImage.visible ? (
                      <Eye className="w-3 h-3" />
                    ) : (
                      <EyeOff className="w-3 h-3 text-[#555]" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Characters + Hand-Attached Props (with low-opacity parenting lines) */}
            {characters.map((c) => {
              const isSel =
                (selection?.kind === 'characterRoot' && selection.characterId === c.id) ||
                (activeCharacterId === c.id &&
                  selection?.kind !== 'prop' &&
                  selection?.kind !== 'light' &&
                  selection?.kind !== 'renderCamera' &&
                  selection?.kind !== 'referencePlane');
              const attached = props.filter((p) => p.attachment?.characterId === c.id);
              const charLocked = Boolean(c.locked);
              return (
                <div key={c.id}>
                  <div
                    onClick={() => {
                      setActiveCharacter(c.id);
                      setSelection({ kind: 'characterRoot', characterId: c.id });
                      studioController.sceneManager?.syncSelectionGizmo();
                    }}
                    className={`group relative h-[23px] flex items-center justify-between gap-1.5 px-1.5 rounded-[4px] cursor-pointer transition-colors ${
                      charLocked ? 'opacity-60' : ''
                    } ${
                      isSel
                        ? 'bg-[#FF9500]/18 text-white ring-1 ring-inset ring-[#FF9500]/75'
                        : 'hover:bg-white/6 text-[#c7c9d1]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <PersonStanding className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="text-[11.5px] font-medium truncate">{c.name}</span>
                      {attached.length > 0 && (
                        <span className="text-[10px] tabular-nums text-[#8a8a92]">
                          {attached.length}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        title="Focus camera"
                        onClick={() => {
                          setActiveCharacter(c.id);
                          setSelection({ kind: 'characterRoot', characterId: c.id });
                          studioController.sceneManager?.focusOnSelection();
                        }}
                        className="p-0.5 text-[#8a8a92] hover:text-[#FF9500] opacity-0 group-hover:opacity-100 cursor-pointer"
                      >
                        <Crosshair className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title={
                          charLocked
                            ? 'Unlock character & attached props'
                            : 'Lock character & attached props'
                        }
                        onClick={() => {
                          updateCharacter(c.id, { locked: !charLocked });
                          studioController.sceneManager?.syncAllCharacterHandles();
                          studioController.sceneManager?.syncSelectionGizmo();
                        }}
                        className={`p-0.5 cursor-pointer ${
                          charLocked
                            ? 'text-amber-400 hover:text-amber-300'
                            : 'text-[#8a8a92] hover:text-white opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {charLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        title={c.visible ? 'Hide character' : 'Show character'}
                        onClick={() => {
                          updateCharacter(c.id, { visible: !c.visible });
                          studioController.sceneManager?.syncAllCharacterHandles();
                        }}
                        className="p-0.5 text-[#8a8a92] hover:text-white cursor-pointer"
                      >
                        {c.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-[#555]" />}
                      </button>
                    </div>
                  </div>
                  {attached.length > 0 && (
                    <div className="relative">
                      {attached.map((p, idx) =>
                        renderPropRow(p, p.attachment!.hand, idx === attached.length - 1)
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Subtle group separator before world props if characters exist */}
            {characters.length > 0 && worldProps.length > 0 && (
              <div className="my-1 mx-1.5 h-px bg-white/8" />
            )}

            {/* World Objects / Furniture */}
            {worldProps.map((p) => renderPropRow(p))}

            {/* Subtle group separator before lights */}
            {lights.length > 0 && (characters.length > 0 || worldProps.length > 0) && (
              <div className="my-1 mx-1.5 h-px bg-white/8" />
            )}

            {/* Lights */}
            {lights.map((l) => {
              const isSel = selection?.kind === 'light' && selection.lightId === l.id;
              const lightLocked = isLightLocked(l);
              return (
                <div
                  key={l.id}
                  onClick={() => {
                    setSelection({ kind: 'light', lightId: l.id });
                    studioController.sceneManager?.syncSelectionGizmo();
                  }}
                  className={`group h-[23px] flex items-center justify-between gap-1.5 px-1.5 rounded-[4px] cursor-pointer transition-colors ${
                    lightLocked ? 'opacity-60' : ''
                  } ${
                    isSel
                      ? 'bg-[#FF9500]/18 text-white ring-1 ring-inset ring-[#FF9500]/75'
                      : 'hover:bg-white/6 text-[#c7c9d1]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sun className="w-3.5 h-3.5 text-[#FF9500]/80 shrink-0" />
                    <span className="text-[11.5px] truncate">{l.name}</span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      title={lightLocked ? 'Unlock light' : 'Lock light'}
                      onClick={() => {
                        updateLight(l.id, { locked: !lightLocked });
                        studioController.sceneManager?.syncSelectionGizmo();
                        studioController.sceneManager?.syncLightsFromStore();
                      }}
                      className={`p-0.5 cursor-pointer ${
                        lightLocked
                          ? 'text-amber-400 hover:text-amber-300'
                          : 'text-[#8a8a92] hover:text-white opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      {lightLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      title={l.enabled ? 'Disable light' : 'Enable light'}
                      onClick={() => {
                        updateLight(l.id, { enabled: !l.enabled });
                        studioController.sceneManager?.syncLightsFromStore();
                      }}
                      className="p-0.5 text-[#8a8a92] hover:text-white cursor-pointer"
                    >
                      {l.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-[#555]" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </FilterGroup>
      </Section>

      {/* Selected Object Inspector */}
      {selectedProp && selectedSharedData ? (
        <>
          {/* 1. Parenting & Space */}
          <Section
            id="object_parenting"
            title="Parenting & Space"
            icon={<Hand className="w-3.5 h-3.5" />}
            badge={<LinkedPill count={selectedLinkedCount} />}
            headerRight={
              selectedLinkedCount > 1 ? (
                <button
                  type="button"
                  title="Make unique (unlink shared datablock)"
                  onClick={() => void furnitureController.unlinkPropData(selectedProp.id)}
                  className="h-[18px] px-1.5 rounded-[3px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[10px] text-[#c7c9d1] flex items-center gap-1 cursor-pointer"
                >
                  <Unlink className="w-2.5 h-2.5" />
                  Unlink
                </button>
              ) : undefined
            }
          >
            <Row label="Object Name">
              <input
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') e.currentTarget.blur();
                  else if (e.key === 'Escape') setNameDraft(selectedProp.name);
                }}
                className="prop-field flex-1 min-w-0 bg-[#2b2b2e] border border-[#3a3a3d] rounded-[4px] px-1.5 text-[12px] text-[#e6e8ee] outline-none focus:border-[#FF9500]"
              />
              <button
                type="button"
                title="Focus camera (F)"
                onClick={() => studioController.sceneManager?.focusOnSelection()}
                className="prop-field w-[24px] rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[#c7c9d1] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5" />
              </button>
            </Row>

            <Row label="Parenting">
              <Segmented
                value={parentingMode}
                options={[
                  { value: 'scene', label: 'Scene' },
                  { value: 'left', label: 'L Hand', disabled: characters.length === 0 },
                  { value: 'right', label: 'R Hand', disabled: characters.length === 0 },
                ]}
                onChange={(val) => {
                  if (val === 'scene') {
                    furnitureController.attachPropToHand(selectedProp.id, null);
                    return;
                  }
                  const charId =
                    selectedProp.attachment?.characterId ??
                    activeCharacterId ??
                    characters[0]?.id;
                  if (charId) {
                    const hand = val as HandSide;
                    furnitureController.attachPropToHand(
                      selectedProp.id,
                      charId,
                      hand,
                      !selectedProp.attachment || selectedProp.attachment.hand !== hand
                    );
                  }
                }}
              />
            </Row>

            {selectedProp.attachment && characters.length > 1 && (
              <Row label="Character">
                <SelectField
                  ariaLabel="Target Character"
                  value={selectedProp.attachment.characterId}
                  options={characters.map((c) => ({ value: c.id, label: c.name }))}
                  onChange={(charId) =>
                    furnitureController.attachPropToHand(
                      selectedProp.id,
                      charId,
                      selectedProp.attachment!.hand,
                      true
                    )
                  }
                />
              </Row>
            )}

            <Row label="Actions">
              <div className="grid grid-cols-4 gap-[2px] w-full">
                <button
                  type="button"
                  title="Copy object (Ctrl+C)"
                  onClick={() => furnitureController.copyProp(selectedProp.id)}
                  className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#e6e8ee] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  title="Duplicate linked (Shift+D)"
                  onClick={() => furnitureController.duplicateProp(selectedProp.id)}
                  className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#FF9500] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <CopyPlus className="w-3 h-3" />
                  <span>Dup</span>
                </button>
                {selectedProp.attachment ? (
                  <button
                    type="button"
                    title="Snap prop into palm center"
                    onClick={() =>
                      furnitureController.attachPropToHand(
                        selectedProp.id,
                        selectedProp.attachment!.characterId,
                        selectedProp.attachment!.hand,
                        true
                      )
                    }
                    className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#e6e8ee] flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Hand className="w-3 h-3" />
                    <span>Palm</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    title="Snap base to ground (y = 0)"
                    onClick={() => furnitureController.snapPropToGround(selectedProp.id)}
                    className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#e6e8ee] flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ArrowDownToLine className="w-3 h-3" />
                    <span>Floor</span>
                  </button>
                )}
                <button
                  type="button"
                  title="Delete object (Del)"
                  onClick={() => furnitureController.deleteProp(selectedProp.id)}
                  className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-red-500/20 border border-[#3a3a3d] text-[11px] text-red-400 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Del</span>
                </button>
              </div>
            </Row>
          </Section>

          {/* 2. Transform */}
          <Section
            id="object_transform"
            title="Transform"
            icon={<Move3d className="w-3.5 h-3.5" />}
            headerRight={
              <button
                type="button"
                title="Reset rotation to 0°"
                onClick={() => {
                  pushHistory(`Reset rotation ${selectedProp.name}`);
                  furnitureController.setPropTransform(
                    selectedProp.id,
                    selectedProp.position,
                    [0, 0, 0, 1]
                  );
                }}
                className="p-0.5 text-[#9b9ba1] hover:text-[#FF9500] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            }
          >
            <XYZRow
              label={selectedProp.attachment ? 'Offset' : 'Position'}
              values={selectedProp.position}
              step={selectedProp.attachment ? 0.005 : 0.02}
              decimals={selectedProp.attachment ? 3 : 2}
              unit="m"
              onCommit={() => pushHistory(`Move ${selectedProp.name}`)}
              onChange={(pos) => furnitureController.setPropTransform(selectedProp.id, pos)}
            />
            <XYZRow
              label="Rotation"
              values={rotDeg}
              step={1}
              decimals={1}
              unit="°"
              onCommit={() => pushHistory(`Rotate ${selectedProp.name}`)}
              onChange={(deg) =>
                furnitureController.setPropTransform(
                  selectedProp.id,
                  selectedProp.position,
                  degToQuat(deg)
                )
              }
            />
            <SliderRow
              label="Uniform Scale"
              value={selectedSharedData.scale[0]}
              min={0.1}
              max={3}
              step={0.05}
              decimals={2}
              unit="×"
              onCommit={() => pushHistory(`Scale ${selectedProp.name}`)}
              onChange={(v) =>
                furnitureController.updateSharedProps(selectedSharedData.dataId, {
                  scale: [v, v, v],
                })
              }
            />
          </Section>

          {/* 3. Material (Linked) */}
          <Section
            id="object_material"
            title="Material"
            icon={<Palette className="w-3.5 h-3.5" />}
            badge={<LinkedPill count={selectedLinkedCount} />}
          >
            {matKeys.length > 1 && (
              <Row label="Material Slot">
                <SelectField
                  ariaLabel="Material Slot"
                  value={activeMatKey}
                  options={matKeys.map((k) => ({
                    value: k,
                    label: selectedSharedData.materials[k]?.name || k,
                  }))}
                  onChange={setActiveMatKey}
                />
              </Row>
            )}

            {activeMat ? (
              <>
                <Row label="Color">
                  <ColorField
                    ariaLabel="Base Color"
                    value={activeMat.color}
                    onFocus={() => pushHistory('Edit material color')}
                    onChange={(hex) =>
                      furnitureController.updateSharedMaterial(
                        selectedSharedData.dataId,
                        activeMatKey,
                        { color: hex }
                      )
                    }
                  />
                </Row>

                <SliderRow
                  label="Roughness"
                  value={activeMat.roughness}
                  min={0}
                  max={1}
                  step={0.01}
                  onCommit={() => pushHistory('Edit roughness')}
                  onChange={(v) =>
                    furnitureController.updateSharedMaterial(
                      selectedSharedData.dataId,
                      activeMatKey,
                      { roughness: v }
                    )
                  }
                />

                <SliderRow
                  label="Metalness"
                  value={activeMat.metalness}
                  min={0}
                  max={1}
                  step={0.01}
                  onCommit={() => pushHistory('Edit metalness')}
                  onChange={(v) =>
                    furnitureController.updateSharedMaterial(
                      selectedSharedData.dataId,
                      activeMatKey,
                      { metalness: v }
                    )
                  }
                />

                <SliderRow
                  label="Opacity"
                  value={activeMat.opacity}
                  min={0.05}
                  max={1}
                  step={0.01}
                  onCommit={() => pushHistory('Edit opacity')}
                  onChange={(v) =>
                    furnitureController.updateSharedMaterial(
                      selectedSharedData.dataId,
                      activeMatKey,
                      { opacity: v }
                    )
                  }
                />

                <Row label="Emissive">
                  <ColorField
                    ariaLabel="Emissive Color"
                    value={activeMat.emissive}
                    onFocus={() => pushHistory('Edit emissive color')}
                    onChange={(hex) =>
                      furnitureController.updateSharedMaterial(
                        selectedSharedData.dataId,
                        activeMatKey,
                        { emissive: hex }
                      )
                    }
                  />
                  <div className="w-[78px] shrink-0">
                    <NumberField
                      ariaLabel="Emissive Intensity"
                      value={activeMat.emissiveIntensity}
                      min={0}
                      max={3}
                      step={0.05}
                      decimals={2}
                      onCommit={() => pushHistory('Edit emissive intensity')}
                      onChange={(v) =>
                        furnitureController.updateSharedMaterial(
                          selectedSharedData.dataId,
                          activeMatKey,
                          { emissiveIntensity: v }
                        )
                      }
                    />
                  </div>
                </Row>
              </>
            ) : (
              <div className="text-[11px] text-[#8a8a92] py-1">No editable materials found.</div>
            )}
          </Section>

          {/* 4. Shadows & Visibility */}
          <Section
            id="object_shadows_vis"
            title="Shadows & Visibility"
            icon={<Eye className="w-3.5 h-3.5" />}
            badge={<LinkedPill count={selectedLinkedCount} />}
          >
            <TogglePairRow
              labelLeft="Cast Shadows"
              checkedLeft={selectedSharedData.castShadow}
              onChangeLeft={(v) => {
                pushHistory('Toggle cast shadow');
                furnitureController.updateSharedProps(selectedSharedData.dataId, { castShadow: v });
              }}
              labelRight="Receive"
              checkedRight={selectedSharedData.receiveShadow}
              onChangeRight={(v) => {
                pushHistory('Toggle receive shadow');
                furnitureController.updateSharedProps(selectedSharedData.dataId, {
                  receiveShadow: v,
                });
              }}
            />
            {activeMat && (
              <TogglePairRow
                labelLeft="Wireframe"
                checkedLeft={activeMat.wireframe}
                onChangeLeft={(v) => {
                  pushHistory('Toggle wireframe');
                  furnitureController.updateSharedMaterial(
                    selectedSharedData.dataId,
                    activeMatKey,
                    { wireframe: v }
                  );
                }}
                labelRight="Double-Sided"
                checkedRight={activeMat.doubleSided}
                onChangeRight={(v) => {
                  pushHistory('Toggle double-sided');
                  furnitureController.updateSharedMaterial(
                    selectedSharedData.dataId,
                    activeMatKey,
                    { doubleSided: v }
                  );
                }}
              />
            )}
            <ToggleRow
              label="Object Visible"
              checked={selectedProp.visible}
              onChange={(v) => furnitureController.setPropVisibility(selectedProp.id, v)}
            />
          </Section>
        </>
      ) : (
        <div className="px-3 py-5 text-center text-[11px] text-[#8a8a92] space-y-1">
          <Box className="w-4 h-4 mx-auto text-[#666]" />
          <p className="text-[#c7c9d1]">Select an object in the Scene or Outliner</p>
          <p>Drag assets from the Furniture dock onto the floor or character hands.</p>
        </div>
      )}
    </div>
  );
};
