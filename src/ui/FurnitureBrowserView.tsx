import React, { useEffect, useMemo, useState } from 'react';
import { Armchair, Hand, Plus, Search, X } from 'lucide-react';
import { furnitureController } from '../core/furnitureController';
import {
  FURNITURE_CATALOG,
  FURNITURE_CATEGORIES,
  type FurnitureAssetMeta,
} from '../io/furnitureCatalog';
import { useLibraryStore, type LibraryCardSize } from '../store/useLibraryStore';
import { useStudioStore } from '../store/useStudioStore';

function furnitureCardWidth(size: LibraryCardSize, isLeft: boolean): number {
  if (isLeft) {
    if (size === 'small') return 74;
    if (size === 'large') return 118;
    return 90;
  }
  if (size === 'small') return 82;
  if (size === 'large') return 132;
  return 104;
}

interface FurnitureCardProps {
  asset: FurnitureAssetMeta;
  thumbUrl?: string;
  widthPx: number;
  hasActiveCharacter: boolean;
}

const FurnitureCard: React.FC<FurnitureCardProps> = React.memo(
  ({ asset, thumbUrl, widthPx, hasActiveCharacter }) => {
    return (
      <div
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-figurestudio-furniture', asset.id);
          e.dataTransfer.effectAllowed = 'copy';
          furnitureController.setDraggingAssetId(asset.id);
        }}
        onDragEnd={() => {
          furnitureController.setDraggingAssetId(null);
        }}
        onClick={() => {
          void furnitureController.spawnProp(asset);
        }}
        style={{ width: `${widthPx}px` }}
        title={`${asset.name} — Click to add, drag into viewport to place`}
        className="group relative flex flex-col rounded-md border border-white/8 hover:border-amber-400/50 bg-[#1a1e27] transition-transform duration-[120ms] ease-out hover:scale-[1.03] cursor-grab active:cursor-grabbing select-none shrink-0"
      >
        <div className="relative w-full aspect-square overflow-hidden rounded-[5px] thumb-checkerboard flex items-center justify-center">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={asset.name}
              draggable={false}
              loading="lazy"
              className="w-full h-full object-contain pointer-events-none"
            />
          ) : (
            <div className="w-full h-full thumb-skeleton flex items-center justify-center text-slate-500">
              {asset.holdable ? (
                <Hand className="w-4 h-4 opacity-40" />
              ) : (
                <Armchair className="w-4 h-4 opacity-40" />
              )}
            </div>
          )}

          {asset.holdable && (
            <span
              title="Holdable in character hands"
              className="absolute top-1 left-1 px-1 py-px text-[8.5px] font-semibold leading-tight rounded border border-sky-400/35 bg-sky-500/20 text-sky-200 pointer-events-none flex items-center gap-0.5"
            >
              <Hand className="w-2.5 h-2.5" />
            </span>
          )}

          {/* Bottom overlaid name label */}
          <div className="absolute inset-x-0 bottom-0 px-1.5 pt-4 pb-1 bg-gradient-to-t from-black/85 via-black/45 to-transparent pointer-events-none transition-opacity group-hover:opacity-0">
            <div className="text-[10px] leading-tight text-slate-100 truncate font-medium drop-shadow-[0_1px_1px_rgba(0,0,0,0.85)]">
              {asset.name}
            </div>
          </div>

          {/* Hover quick actions */}
          <div
            className="absolute inset-x-1 bottom-1 flex items-center justify-center gap-0.5 rounded bg-[#111318]/92 border border-white/10 px-0.5 py-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              title="Place in scene"
              onClick={() => void furnitureController.spawnProp(asset)}
              className="h-4 px-1 rounded hover:bg-white/10 text-[9px] text-slate-200 hover:text-amber-300 flex items-center gap-0.5"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>Add</span>
            </button>
            {asset.holdable && hasActiveCharacter && (
              <>
                <button
                  type="button"
                  title="Attach to Left Hand"
                  onClick={() => void furnitureController.spawnProp(asset, { attachToHand: 'left' })}
                  className="h-4 px-1 rounded hover:bg-sky-500/25 text-[9px] font-semibold text-sky-300"
                >
                  L
                </button>
                <button
                  type="button"
                  title="Attach to Right Hand"
                  onClick={() => void furnitureController.spawnProp(asset, { attachToHand: 'right' })}
                  className="h-4 px-1 rounded hover:bg-sky-500/25 text-[9px] font-semibold text-sky-300"
                >
                  R
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
);
FurnitureCard.displayName = 'FurnitureCard';

export const FurnitureBrowserView: React.FC = () => {
  const { dockSide, cardSize } = useLibraryStore();
  const hasActiveCharacter = useStudioStore((s) => Boolean(s.activeCharacterId));
  const [category, setCategory] = useState<string>('All');
  const [query, setQuery] = useState('');
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    return furnitureController.subscribeThumbs(setThumbUrls);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FURNITURE_CATALOG.filter((item) => {
      if (category === 'Holdable' && !item.holdable) return false;
      if (category !== 'All' && category !== 'Holdable' && item.category !== category) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [category, query]);

  // Lazily request offscreen thumbnails for visible items (cached in IndexedDB)
  useEffect(() => {
    furnitureController.requestThumbnailsForList(filtered);
  }, [filtered]);

  const isLeft = dockSide === 'left';
  const widthPx = furnitureCardWidth(cardSize, isLeft);

  const holdableItems = useMemo(() => filtered.filter((i) => i.holdable), [filtered]);
  const sceneItems = useMemo(() => filtered.filter((i) => !i.holdable), [filtered]);

  const pills = useMemo(
    () => ['All', 'Holdable', ...FURNITURE_CATEGORIES],
    []
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Search + Category filter strip */}
      <div className="px-2 py-1.5 border-b border-white/6 flex flex-col gap-1.5 shrink-0 bg-[#15181f]">
        <div className="flex items-center gap-2 flex-wrap">
          <div className={`relative flex items-center ${isLeft ? 'w-full' : 'w-44'}`}>
            <Search className="w-3 h-3 text-slate-500 absolute left-2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search furniture & props..."
              className="w-full h-6 pl-6 pr-5 rounded bg-[#0f1217] border border-white/10 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-amber-400/60"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-1.5 text-slate-500 hover:text-slate-300"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <span className="text-[10px] text-slate-500">
            {filtered.length} items · Drag into scene to snap to floor/surfaces
          </span>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {pills.map((cat) => {
            const active = category === cat;
            const isHold = cat === 'Holdable';
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`h-5 px-2 rounded text-[10px] font-medium whitespace-nowrap transition-colors flex items-center gap-1 border ${
                  active
                    ? isHold
                      ? 'bg-sky-500/25 text-sky-200 border-sky-400/40'
                      : 'bg-amber-500/20 text-amber-300 border-amber-400/35'
                    : isHold
                      ? 'bg-[#1a1e27] text-sky-300/80 border-sky-400/20 hover:text-sky-200 hover:border-sky-400/40'
                      : 'bg-[#1a1e27] text-slate-400 border-white/8 hover:text-white'
                }`}
              >
                {isHold && <Hand className="w-2.5 h-2.5" />}
                <span>{isHold ? 'Hand Props' : cat}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Categorized grid */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-3">
        {filtered.length === 0 ? (
          <div className="h-24 flex items-center justify-center text-xs text-slate-500">
            No matching furniture or props.
          </div>
        ) : category === 'All' ? (
          <>
            {holdableItems.length > 0 && (
              <div>
                <div className="flex items-center gap-1.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-sky-300/90">
                  <Hand className="w-3 h-3" />
                  <span>Holdable (Hand Props)</span>
                  <span className="font-mono-num text-[10px] text-slate-500">
                    ({holdableItems.length})
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 items-start">
                  {holdableItems.map((asset) => (
                    <FurnitureCard
                      key={asset.id}
                      asset={asset}
                      thumbUrl={thumbUrls[asset.id]}
                      widthPx={widthPx}
                      hasActiveCharacter={hasActiveCharacter}
                    />
                  ))}
                </div>
              </div>
            )}

            {sceneItems.length > 0 && (
              <div>
                <div className="flex items-center gap-1.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                  <Armchair className="w-3 h-3" />
                  <span>Furniture &amp; Scene Props</span>
                  <span className="font-mono-num text-[10px] text-slate-500">
                    ({sceneItems.length})
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 items-start">
                  {sceneItems.map((asset) => (
                    <FurnitureCard
                      key={asset.id}
                      asset={asset}
                      thumbUrl={thumbUrls[asset.id]}
                      widthPx={widthPx}
                      hasActiveCharacter={hasActiveCharacter}
                    />
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-wrap gap-2 items-start">
            {filtered.map((asset) => (
              <FurnitureCard
                key={asset.id}
                asset={asset}
                thumbUrl={thumbUrls[asset.id]}
                widthPx={widthPx}
                hasActiveCharacter={hasActiveCharacter}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
