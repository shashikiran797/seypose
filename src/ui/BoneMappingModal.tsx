import React, { useEffect, useRef, useState } from 'react';
import { Download, Upload, Wand2, X } from 'lucide-react';
import { ALL_MIXAMO_SLOTS, MIXAMO_CORE_BONES, suggestBoneMapping } from '../core/rigSchema';
import { studioController } from '../core/studioController';
import { downloadJSON } from '../io/exporters';
import { useStudioStore } from '../store/useStudioStore';

export const BoneMappingModal: React.FC = () => {
  const { characters, boneMappingCharId, setBoneMappingCharId } = useStudioStore();
  const char = characters.find((c) => c.id === boneMappingCharId);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [showFingers, setShowFingers] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (char) {
      setMapping({ ...char.rig.slotToBoneName });
    }
  }, [char]);

  if (!char) return null;

  const slotsToShow = showFingers ? ALL_MIXAMO_SLOTS : MIXAMO_CORE_BONES;
  const available = char.rig.availableBoneNames;

  const handleAutoSuggest = () => {
    const suggested = suggestBoneMapping(available);
    setMapping(suggested);
  };

  const handleSaveJSON = () => {
    downloadJSON(
      { schema: 'figurestudio.bonemap', version: 1, mapping },
      `${char.name.toLowerCase().replace(/\s+/g, '_')}_bonemap.json`
    );
  };

  const handleLoadJSON = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { mapping?: Record<string, string> };
      if (parsed?.mapping) {
        setMapping(parsed.mapping);
      }
    } catch {
      // ignore invalid
    }
    e.target.value = '';
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={() => setBoneMappingCharId(null)}
    >
      <div
        className="w-full max-w-2xl max-h-[85vh] bg-[#181b22] border border-white/10 rounded-lg flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Bone Mapping — {char.name}
            </h2>
            <p className="text-xs text-slate-400">
              Map your rig&apos;s bones to standard Mixamo slots to enable IK, mirroring, and pose presets.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBoneMappingCharId(null)}
            className="text-slate-400 hover:text-white p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-2.5 bg-[#14171d] border-b border-white/8 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleAutoSuggest}
            className="px-3 py-1.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-medium hover:bg-amber-500/25 flex items-center gap-1.5"
          >
            <Wand2 className="w-3.5 h-3.5" />
            Auto-Suggest by Similarity
          </button>
          <button
            type="button"
            onClick={handleSaveJSON}
            className="px-3 py-1.5 rounded bg-[#222630] border border-white/10 text-slate-200 text-xs hover:bg-white/10 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Save Mapping JSON
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 rounded bg-[#222630] border border-white/10 text-slate-200 text-xs hover:bg-white/10 flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            Load Mapping JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={handleLoadJSON}
          />
          <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={showFingers}
              onChange={(e) => setShowFingers(e.target.checked)}
              className="accent-amber-500"
            />
            Show finger bones
          </label>
        </div>

        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {slotsToShow.map((slot) => (
            <div
              key={slot}
              className="flex items-center justify-between gap-2 bg-[#14171d] px-3 py-2 rounded border border-white/6"
            >
              <span className="text-xs text-slate-200 font-medium truncate">{slot}</span>
              <select
                value={mapping[slot] ?? ''}
                onChange={(e) =>
                  setMapping((m) => ({
                    ...m,
                    [slot]: e.target.value,
                  }))
                }
                className="w-40 bg-[#222630] border border-white/10 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-amber-500"
              >
                <option value="">— Unmapped —</option>
                {available.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-white/8 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setBoneMappingCharId(null)}
            className="px-4 py-1.5 rounded bg-[#222630] text-xs text-slate-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              const cleaned: Record<string, string> = {};
              for (const [k, v] of Object.entries(mapping)) {
                if (v) cleaned[k] = v;
              }
              studioController.applyCustomBoneMapping(char.id, cleaned);
              setBoneMappingCharId(null);
            }}
            className="px-4 py-1.5 rounded bg-amber-500 text-slate-950 font-semibold text-xs hover:bg-amber-400"
          >
            Apply Mapping & Enable IK
          </button>
        </div>
      </div>
    </div>
  );
};
