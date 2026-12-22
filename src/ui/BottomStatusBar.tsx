import React from 'react';
import { AlertTriangle, CheckCircle2, HelpCircle } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';

export const BottomStatusBar: React.FC = () => {
  const {
    characters,
    props,
    activeCharacterId,
    selection,
    hoveredLabel,
    tool,
    space,
    angleSnap,
    mirrorMode,
    statusMessage,
    zenMode,
    setBoneMappingCharId,
  } = useStudioStore();

  if (zenMode) return null;

  const activeChar = characters.find((c) => c.id === activeCharacterId);

  const selectionLabel = (() => {
    if (!selection) return 'None';
    if (selection.kind === 'bone') return `Bone: ${selection.boneName}`;
    if (selection.kind === 'ik') return `IK: ${selection.targetKey}`;
    if (selection.kind === 'palm') return `Palm: ${selection.side === 'left' ? 'L' : 'R'}`;
    if (selection.kind === 'fingerIK') {
      const cap = selection.finger.charAt(0).toUpperCase() + selection.finger.slice(1);
      return `Finger IK: ${selection.side === 'left' ? 'L' : 'R'} ${cap}`;
    }
    if (selection.kind === 'light') return `Light: ${selection.lightId}`;
    if (selection.kind === 'prop') {
      const p = props.find((item) => item.id === selection.propId);
      return p ? `Object: ${p.name}` : 'Object';
    }
    if (selection.kind === 'renderCamera') return 'Render Camera';
    if (selection.kind === 'referencePlane') return 'Reference Plane';
    return 'Character Root';
  })();

  return (
    <footer className="h-7 bg-[#15181f] border-t border-white/8 px-3 flex items-center justify-between text-[11px] text-slate-400 select-none z-20 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        {activeChar ? (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            {activeChar.rig.status === 'mixamo' ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="text-emerald-300 font-medium">
                  Mixamo rig detected ✓
                </span>
              </>
            ) : activeChar.rig.status === 'partial' ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <button
                  type="button"
                  onClick={() => setBoneMappingCharId(activeChar.id)}
                  className="text-amber-300 hover:underline font-medium max-w-[340px] truncate"
                  title={`Missing required bones: ${(activeChar.rig.missingRequiredBones ?? activeChar.rig.missingBones).join(', ')}`}
                >
                  Partial match (missing:{' '}
                  {(activeChar.rig.missingRequiredBones ?? activeChar.rig.missingBones).join(', ')})
                </button>
              </>
            ) : (
              <>
                <HelpCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <button
                  type="button"
                  onClick={() => setBoneMappingCharId(activeChar.id)}
                  className="text-slate-300 hover:text-amber-300 hover:underline font-medium max-w-[340px] truncate"
                  title={`Missing required bones: ${(activeChar.rig.missingRequiredBones ?? activeChar.rig.missingBones).join(', ')}`}
                >
                  Unknown rig (FK only · missing:{' '}
                  {(activeChar.rig.missingRequiredBones ?? activeChar.rig.missingBones).slice(0, 4).join(', ')}
                  {(activeChar.rig.missingRequiredBones ?? activeChar.rig.missingBones).length > 4 ? '…' : ''})
                </button>
              </>
            )}
          </div>
        ) : (
          <span>No character loaded</span>
        )}

        <span className="text-white/15">·</span>
        <span className="truncate text-slate-300">
          {hoveredLabel ? `Hover: ${hoveredLabel}` : selectionLabel}
        </span>
        {statusMessage && (
          <>
            <span className="text-white/15 hidden md:inline">·</span>
            <span className="hidden md:inline truncate text-amber-300/90">
              {statusMessage}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-3 whitespace-nowrap font-mono-num text-[10.5px] text-slate-400 shrink-0">
        <span>Tool: {tool.toUpperCase()}</span>
        <span className="text-white/15">/</span>
        <span>Space: {space.toUpperCase()}</span>
        <span className="text-white/15">/</span>
        <span>Snap: {angleSnap > 0 ? `${angleSnap}°` : 'Off'}</span>
        <span className="text-white/15 hidden sm:inline">/</span>
        <span className={`hidden sm:inline ${mirrorMode ? 'text-amber-300' : ''}`}>
          Mirror: {mirrorMode ? 'ON' : 'OFF'}
        </span>
        <span className="text-white/15 hidden lg:inline">·</span>
        <span className="hidden lg:inline text-slate-500">
          Drag model (.fbx/.glb) to import · Press ? for shortcuts
        </span>
      </div>
    </footer>
  );
};
