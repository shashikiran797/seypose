import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Armchair,
  ArrowDownUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FlipHorizontal2,
  Folder,
  FolderPlus,
  Hand,
  Loader2,
  MoreHorizontal,
  PanelBottom,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Star,
  Trash2,
  Undo2,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import { libraryController } from '../core/libraryController';
import type {
  BodyPoseRecord,
  CharacterLibraryMeta,
  HandPoseRecord,
  LibraryFolderRecord,
  LibraryKind,
} from '../io/libraryDB';
import {
  useLibraryStore,
  type LibraryCardSize,
  type LibraryDockSide,
  type LibraryTab,
} from '../store/useLibraryStore';
import { useStudioStore } from '../store/useStudioStore';
import { FurnitureBrowserView } from './FurnitureBrowserView';

type LibraryItem = CharacterLibraryMeta | BodyPoseRecord | HandPoseRecord;

const TAB_CONFIG: Array<{
  key: LibraryTab;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { key: 'characters', label: 'Characters', shortLabel: 'Chars', icon: Users },
  { key: 'bodyPoses', label: 'Body Poses', shortLabel: 'Poses', icon: User },
  { key: 'handPoses', label: 'Hand Poses', shortLabel: 'Hands', icon: Hand },
  { key: 'furniture', label: 'Furniture', shortLabel: 'Props', icon: Armchair },
];

const CARD_SIZE_ORDER: LibraryCardSize[] = ['small', 'medium', 'large'];

function isCharacterMeta(item: LibraryItem): item is CharacterLibraryMeta {
  return 'fileHash' in item;
}

function isHandPose(item: LibraryItem): item is HandPoseRecord {
  return 'handState' in item;
}

function isBodyPose(item: LibraryItem): item is BodyPoseRecord {
  return 'pose' in item;
}

function cardWidthPx(size: LibraryCardSize, tab: LibraryTab, dockSide: LibraryDockSide): number {
  const isHand = tab === 'handPoses';
  if (dockSide === 'left') {
    if (size === 'small') return 74;
    if (size === 'large') return 124;
    return 94;
  }
  if (isHand) {
    if (size === 'small') return 82;
    if (size === 'large') return 132;
    return 104;
  }
  if (size === 'small') return 92;
  if (size === 'large') return 148;
  return 116;
}

function sortItems<T extends LibraryItem>(items: T[], sortBy: 'recent' | 'name'): T[] {
  return [...items].sort((a, b) => {
    // Favorites always surface first within any group
    const fa = a.favorite ? 1 : 0;
    const fb = b.favorite ? 1 : 0;
    if (fa !== fb) return fb - fa;

    // Respect explicit order if both items carry it within folders/custom ordering
    const oa = typeof a.order === 'number' ? a.order : null;
    const ob = typeof b.order === 'number' ? b.order : null;
    if (sortBy === 'recent') {
      if (oa !== null && ob !== null && oa !== ob && !a.folderId && !b.folderId) {
        // Keep createdAt ordering for unfoldered items unless explicitly sorted
      } else if (a.folderId && b.folderId && a.folderId === b.folderId && oa !== null && ob !== null && oa !== ob) {
        return oa - ob;
      }
      return b.createdAt - a.createdAt;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

function rigBadgeInfo(status: CharacterLibraryMeta['rigStatus']): {
  label: string;
  className: string;
} {
  if (status === 'mixamo') {
    return {
      label: 'Mixamo ✓',
      className: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
    };
  }
  if (status === 'partial') {
    return {
      label: 'Partial',
      className: 'bg-amber-500/20 text-amber-300 border-amber-400/30',
    };
  }
  return {
    label: 'Unknown',
    className: 'bg-slate-600/40 text-slate-300 border-white/15',
  };
}

interface AssetCardProps {
  item: LibraryItem;
  kind: LibraryKind;
  thumbUrl?: string;
  widthPx: number;
  selected: boolean;
  focused: boolean;
  renaming: boolean;
  onSelectClick: (e: React.MouseEvent, id: string) => void;
  onActivate: (id: string) => void;
  onStartRename: (id: string) => void;
  onCommitRename: (id: string, name: string) => void;
  onCancelRename: () => void;
  onDragStartItem: (e: React.DragEvent, id: string) => void;
  onDropOnItem: (e: React.DragEvent, targetId: string, folderId: string | null) => void;
}

const AssetCard: React.FC<AssetCardProps> = React.memo(
  ({
    item,
    kind,
    thumbUrl,
    widthPx,
    selected,
    focused,
    renaming,
    onSelectClick,
    onActivate,
    onStartRename,
    onCommitRename,
    onCancelRename,
    onDragStartItem,
    onDropOnItem,
  }) => {
    const [draftName, setDraftName] = useState(item.name);
    const [dragOver, setDragOver] = useState(false);
    const inputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
      if (renaming) {
        setDraftName(item.name);
        requestAnimationFrame(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        });
      }
    }, [renaming, item.name]);

    const aspectClass = kind === 'handPoses' ? 'aspect-square' : 'aspect-[4/5]';
    const isProtected =
      (isCharacterMeta(item) && Boolean(item.isDefault)) ||
      (isHandPose(item) && Boolean(item.isPreset));

    const rigBadge = isCharacterMeta(item) ? rigBadgeInfo(item.rigStatus) : null;
    const sideBadge = isHandPose(item)
      ? item.side === 'left'
        ? 'L'
        : item.side === 'right'
          ? 'R'
          : 'L/R'
      : null;

    return (
      <div
        role="gridcell"
        aria-selected={selected}
        data-library-card-id={item.id}
        draggable={!renaming}
        onDragStart={(e) => onDragStartItem(e, item.id)}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!dragOver) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
          onDropOnItem(e, item.id, item.folderId ?? null);
        }}
        onClick={(e) => {
          if (renaming) return;
          onSelectClick(e, item.id);
          if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
            onActivate(item.id);
          }
        }}
        onDoubleClick={(e) => {
          if (renaming) return;
          e.stopPropagation();
          onStartRename(item.id);
        }}
        style={{ width: `${widthPx}px` }}
        className={`group relative flex flex-col rounded-md border bg-[#1a1e27] transition-transform duration-[120ms] ease-out hover:scale-[1.03] cursor-pointer select-none shrink-0 ${
          selected
            ? 'border-amber-400 ring-1 ring-amber-400/50'
            : focused
              ? 'border-sky-400/70 ring-1 ring-sky-400/30'
              : dragOver
                ? 'border-amber-400/80 border-dashed'
                : 'border-white/8 hover:border-white/25'
        }`}
        title={item.name}
      >
        {/* Thumbnail surface */}
        <div
          className={`relative w-full ${aspectClass} overflow-hidden rounded-[5px] thumb-checkerboard flex items-center justify-center`}
        >
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={item.name}
              draggable={false}
              loading="lazy"
              className="w-full h-full object-contain pointer-events-none"
            />
          ) : (
            <div className="w-full h-full thumb-skeleton flex items-center justify-center text-slate-500">
              {kind === 'characters' ? (
                <Users className="w-5 h-5 opacity-40" />
              ) : kind === 'handPoses' ? (
                <Hand className="w-5 h-5 opacity-40" />
              ) : (
                <User className="w-5 h-5 opacity-40" />
              )}
            </div>
          )}

          {/* Top-left badges */}
          <div className="absolute top-1 left-1 flex items-center gap-1 pointer-events-none">
            {rigBadge && (
              <span
                className={`px-1 py-px text-[9px] font-medium leading-tight rounded border ${rigBadge.className}`}
              >
                {rigBadge.label}
              </span>
            )}
            {sideBadge && (
              <span className="px-1 py-px text-[9px] font-semibold leading-tight rounded border border-white/15 bg-[#111318]/80 text-slate-200">
                {sideBadge}
              </span>
            )}
            {isCharacterMeta(item) && item.isDefault && (
              <span className="px-1 py-px text-[9px] font-medium leading-tight rounded border border-amber-400/30 bg-amber-500/20 text-amber-300">
                Default
              </span>
            )}
            {isHandPose(item) && item.isPreset && (
              <span className="px-1 py-px text-[9px] font-medium leading-tight rounded border border-sky-400/30 bg-sky-500/20 text-sky-300">
                Preset
              </span>
            )}
          </div>

          {/* Persistent favorite star */}
          {item.favorite && (
            <Star className="absolute top-1 right-1 w-3 h-3 text-amber-400 fill-amber-400 drop-shadow pointer-events-none group-hover:opacity-0 transition-opacity" />
          )}

          {/* Bottom overlaid name label or inline rename input */}
          {renaming ? (
            <div className="absolute inset-x-1 bottom-1 z-20" onClick={(e) => e.stopPropagation()}>
              <input
                ref={inputRef}
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    onCommitRename(item.id, draftName);
                  } else if (e.key === 'Escape') {
                    onCancelRename();
                  }
                }}
                onBlur={() => onCommitRename(item.id, draftName)}
                className="w-full bg-[#0f1116]/95 text-[10.5px] text-white border border-amber-400/70 rounded px-1 py-px outline-none"
              />
            </div>
          ) : (
            <div className="absolute inset-x-0 bottom-0 px-1.5 pt-4 pb-1 bg-gradient-to-t from-black/85 via-black/45 to-transparent pointer-events-none transition-opacity group-hover:opacity-0">
              <div className="text-[10.5px] leading-tight text-slate-100 truncate font-medium drop-shadow-[0_1px_1px_rgba(0,0,0,0.85)]">
                {item.name}
              </div>
            </div>
          )}

          {/* Hover quick action bar */}
          <div
            className={`absolute inset-x-1 bottom-1 flex items-center justify-center gap-0.5 rounded bg-[#111318]/90 border border-white/10 px-0.5 py-0.5 opacity-0 transition-opacity ${
              renaming ? 'hidden' : 'group-hover:opacity-100'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              title={item.favorite ? 'Unfavorite' : 'Favorite'}
              onClick={() => void libraryController.toggleFavorite(kind, item.id)}
              className="p-0.5 rounded hover:bg-white/10 text-slate-300 hover:text-amber-300"
            >
              <Star
                className={`w-3 h-3 ${item.favorite ? 'text-amber-400 fill-amber-400' : ''}`}
              />
            </button>
            <button
              type="button"
              title="Rename (F2)"
              onClick={() => onStartRename(item.id)}
              className="p-0.5 rounded hover:bg-white/10 text-slate-300 hover:text-white"
            >
              <Pencil className="w-3 h-3" />
            </button>
            {isBodyPose(item) && (
              <button
                type="button"
                title="Overwrite with current pose"
                onClick={() => void libraryController.overwriteBodyPose(item.id)}
                className="p-0.5 rounded hover:bg-white/10 text-slate-300 hover:text-amber-300"
              >
                <Save className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              title="Duplicate"
              onClick={() => void libraryController.duplicateItem(kind, item.id)}
              className="p-0.5 rounded hover:bg-white/10 text-slate-300 hover:text-white"
            >
              <Copy className="w-3 h-3" />
            </button>
            <button
              type="button"
              title="Re-generate thumbnail"
              onClick={() => void libraryController.regenerateThumbnail(kind, item.id)}
              className="p-0.5 rounded hover:bg-white/10 text-slate-300 hover:text-sky-300"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
            {!isProtected && (
              <button
                type="button"
                title="Delete"
                onClick={() => void libraryController.deleteItems(kind, [item.id])}
                className="p-0.5 rounded hover:bg-red-500/20 text-slate-300 hover:text-red-300"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
);
AssetCard.displayName = 'AssetCard';

export const AssetBrowser: React.FC<{ slot?: LibraryDockSide }> = ({ slot = 'bottom' }) => {
  const zenMode = useStudioStore((s) => s.zenMode);
  const {
    dockOpen,
    dockSide,
    activeTab,
    bottomHeight,
    leftWidth,
    cardSize,
    addMode,
    includeHands,
    applyMirrored,
    poseStrength,
    applyToBothHands,
    handMirrorOnApply,
    collapsedSections,
    characters,
    bodyPoses,
    handPoses,
    folders,
    thumbUrls,
    searchQuery,
    sortBy,
    selectedIds,
    focusedId,
    renamingId,
    savePromptMode,
    saveHandSide,
    updatingThumbnails,
    pendingThumbnails,
    undoToast,
    setPrefs,
    toggleSectionCollapsed,
    setSearchQuery,
    setSortBy,
    setSelectedIds,
    setFocusedId,
    setRenamingId,
    openSavePrompt,
    closeSavePrompt,
    setSaveHandSide,
    clearUndoToast,
  } = useLibraryStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [saveDraftName, setSaveDraftName] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [dropFolderId, setDropFolderId] = useState<string | null | 'root'>(null);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const saveInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const lastClickedIdRef = useRef<string | null>(null);

  // Reset progressive render window when switching tabs or searching
  useEffect(() => {
    setVisibleLimit(60);
    setSelectedIds([]);
  }, [activeTab, searchQuery, setSelectedIds]);

  // Auto-focus inline save prompt with suggested name
  useEffect(() => {
    if (savePromptMode) {
      setSaveDraftName(libraryController.suggestNextPoseName(savePromptMode));
      requestAnimationFrame(() => {
        saveInputRef.current?.focus();
        saveInputRef.current?.select();
      });
    }
  }, [savePromptMode]);

  useEffect(() => {
    if (newFolderOpen) {
      setNewFolderName('');
      requestAnimationFrame(() => {
        folderInputRef.current?.focus();
      });
    }
  }, [newFolderOpen]);

  // Close overflow menu on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  // Progressive rendering via IntersectionObserver for snappy 200+ item grids
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || !dockOpen) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleLimit((prev) => prev + 60);
        }
      },
      { root, rootMargin: '180px' }
    );
    obs.observe(sentinel);
    return () => obs.disconnect();
  }, [dockOpen, activeTab, searchQuery]);

  // Filter & group active tab items
  const allTabItems = useMemo<LibraryItem[]>(() => {
    if (activeTab === 'characters') return characters;
    if (activeTab === 'bodyPoses') return bodyPoses;
    return handPoses;
  }, [activeTab, characters, bodyPoses, handPoses]);

  const tabFolders = useMemo<LibraryFolderRecord[]>(
    () => folders.filter((f) => f.library === activeTab).sort((a, b) => a.order - b.order),
    [folders, activeTab]
  );

  const filteredItems = useMemo<LibraryItem[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? allTabItems.filter((item) => {
          if (item.name.toLowerCase().includes(q)) return true;
          if (isBodyPose(item) && item.tags?.some((t) => t.toLowerCase().includes(q))) return true;
          if (isCharacterMeta(item) && item.fileName.toLowerCase().includes(q)) return true;
          return false;
        })
      : allTabItems;
    return sortItems(list, sortBy);
  }, [allTabItems, searchQuery, sortBy]);

  const sections = useMemo(() => {
    const result: Array<{
      key: string;
      title: string;
      items: LibraryItem[];
      folderId?: string | null;
      isFolder?: boolean;
    }> = [];

    const favorites = filteredItems.filter((it) => it.favorite);
    if (favorites.length > 0) {
      result.push({ key: `${activeTab}_favorites`, title: 'Favorites', items: favorites });
    }

    if (activeTab === 'handPoses') {
      const presets = filteredItems.filter((it) => isHandPose(it) && it.isPreset);
      if (presets.length > 0) {
        result.push({ key: 'handPoses_presets', title: 'Presets', items: presets });
      }
    }

    for (const f of tabFolders) {
      const inFolder = filteredItems.filter((it) => it.folderId === f.id);
      result.push({
        key: `folder_${f.id}`,
        title: f.name,
        items: inFolder,
        folderId: f.id,
        isFolder: true,
      });
    }

    const folderIdSet = new Set(tabFolders.map((f) => f.id));
    const mainItems = filteredItems.filter((it) => {
      if (it.folderId && folderIdSet.has(it.folderId)) return false;
      if (activeTab === 'handPoses' && isHandPose(it) && it.isPreset) return false;
      return true;
    });

    const mainTitle =
      activeTab === 'characters'
        ? 'My Characters'
        : activeTab === 'bodyPoses'
          ? 'My Poses'
          : 'My Hand Poses';

    result.push({
      key: `${activeTab}_main`,
      title: mainTitle,
      items: mainItems,
      folderId: null,
    });

    return result;
  }, [filteredItems, activeTab, tabFolders]);

  // Flat visible order for keyboard navigation & Shift-range multi-select
  const flatOrderedIds = useMemo(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const sec of sections) {
      if (collapsedSections[sec.key]) continue;
      for (const item of sec.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          ids.push(item.id);
        }
      }
    }
    return ids;
  }, [sections, collapsedSections]);

  // Handlers
  const handleActivate = useCallback(
    (id: string) => {
      if (activeTab === 'characters') {
        void libraryController.spawnLibraryCharacter(id);
      } else if (activeTab === 'bodyPoses') {
        libraryController.applyBodyPose(id);
      } else if (activeTab === 'handPoses') {
        libraryController.applyHandPose(id);
      }
    },
    [activeTab]
  );

  const handleSelectClick = useCallback(
    (e: React.MouseEvent, id: string) => {
      setFocusedId(id);
      if (e.shiftKey && lastClickedIdRef.current) {
        const a = flatOrderedIds.indexOf(lastClickedIdRef.current);
        const b = flatOrderedIds.indexOf(id);
        if (a >= 0 && b >= 0) {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          setSelectedIds(flatOrderedIds.slice(lo, hi + 1));
          return;
        }
      }
      if (e.ctrlKey || e.metaKey) {
        const next = selectedIds.includes(id)
          ? selectedIds.filter((x) => x !== id)
          : [...selectedIds, id];
        setSelectedIds(next);
        lastClickedIdRef.current = id;
        return;
      }
      setSelectedIds([id]);
      lastClickedIdRef.current = id;
    },
    [flatOrderedIds, selectedIds, setFocusedId, setSelectedIds]
  );

  const handleCommitRename = useCallback(
    (id: string, nextName: string) => {
      setRenamingId(null);
      if (activeTab === 'furniture') return;
      if (nextName.trim()) {
        void libraryController.renameItem(activeTab, id, nextName);
      }
    },
    [activeTab, setRenamingId]
  );

  const handleDragStartItem = useCallback((e: React.DragEvent, id: string) => {
    e.dataTransfer.setData('application/x-figurestudio-lib-id', id);
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleDropOnFolder = useCallback(
    (e: React.DragEvent, folderId: string | null) => {
      e.preventDefault();
      setDropFolderId(null);
      if (activeTab === 'furniture') return;
      const draggedId = e.dataTransfer.getData('application/x-figurestudio-lib-id');
      if (!draggedId) return;
      const moveIds = selectedIds.includes(draggedId) ? selectedIds : [draggedId];
      for (const id of moveIds) {
        void libraryController.moveItemToFolder(activeTab, id, folderId);
      }
    },
    [activeTab, selectedIds]
  );

  const handleDropOnItem = useCallback(
    (e: React.DragEvent, targetId: string, targetFolderId: string | null) => {
      if (activeTab === 'furniture') return;
      const draggedId = e.dataTransfer.getData('application/x-figurestudio-lib-id');
      if (!draggedId || draggedId === targetId) return;

      const dragged = allTabItems.find((i) => i.id === draggedId);
      if (!dragged) return;

      if ((dragged.folderId ?? null) !== targetFolderId) {
        void libraryController.moveItemToFolder(activeTab, draggedId, targetFolderId);
        return;
      }

      // Reorder within the same folder / group
      const peers = sortItems(
        allTabItems.filter((i) => (i.folderId ?? null) === targetFolderId),
        sortBy
      ).map((i) => i.id);
      const from = peers.indexOf(draggedId);
      const to = peers.indexOf(targetId);
      if (from < 0 || to < 0) return;
      peers.splice(from, 1);
      peers.splice(to, 0, draggedId);
      void libraryController.reorderItems(activeTab, peers);
    },
    [activeTab, allTabItems, sortBy]
  );

  const handleCommitSavePrompt = useCallback(() => {
    const mode = savePromptMode;
    if (!mode) return;
    closeSavePrompt();
    if (mode === 'body') {
      void libraryController.saveBodyPose(saveDraftName, includeHands);
    } else {
      void libraryController.saveHandPose(saveDraftName, saveHandSide);
    }
  }, [savePromptMode, saveDraftName, includeHands, saveHandSide, closeSavePrompt]);

  const handleCreateFolder = useCallback(() => {
    const clean = newFolderName.trim();
    setNewFolderOpen(false);
    setNewFolderName('');
    if (clean && activeTab !== 'furniture') {
      void libraryController.createFolder(activeTab, clean);
    }
  }, [activeTab, newFolderName]);

  // Dock resize handle
  const startResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startY = e.clientY;
      const startX = e.clientX;
      const initH = bottomHeight;
      const initW = leftWidth;

      const onMove = (ev: MouseEvent) => {
        if (dockSide === 'bottom') {
          const nextH = Math.max(150, Math.min(520, initH + (startY - ev.clientY)));
          setPrefs({ bottomHeight: nextH });
        } else {
          const nextW = Math.max(220, Math.min(520, initW + (ev.clientX - startX)));
          setPrefs({ leftWidth: nextW });
        }
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [dockSide, bottomHeight, leftWidth, setPrefs]
  );

  // Keyboard navigation inside library grid
  const handleGridKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (flatOrderedIds.length === 0) return;

      const currentId = focusedId ?? selectedIds[0] ?? flatOrderedIds[0];
      const idx = Math.max(0, flatOrderedIds.indexOf(currentId));

      const cardW = cardWidthPx(cardSize, activeTab, dockSide) + 8;
      const containerW = scrollRef.current?.clientWidth ?? 600;
      const cols = Math.max(1, Math.floor((containerW - 20) / cardW));

      let nextIdx = idx;
      if (e.key === 'ArrowRight') nextIdx = Math.min(flatOrderedIds.length - 1, idx + 1);
      else if (e.key === 'ArrowLeft') nextIdx = Math.max(0, idx - 1);
      else if (e.key === 'ArrowDown') nextIdx = Math.min(flatOrderedIds.length - 1, idx + cols);
      else if (e.key === 'ArrowUp') nextIdx = Math.max(0, idx - cols);
      else if (e.key === 'Enter') {
        e.preventDefault();
        handleActivate(currentId);
        return;
      } else if (e.key === 'F2') {
        e.preventDefault();
        setRenamingId(currentId);
        return;
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (activeTab !== 'furniture') {
          const delIds = selectedIds.length > 0 ? selectedIds : [currentId];
          void libraryController.deleteItems(activeTab, delIds);
        }
        return;
      } else {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      const nextId = flatOrderedIds[nextIdx];
      setFocusedId(nextId);
      setSelectedIds([nextId]);
      const el = scrollRef.current?.querySelector(`[data-library-card-id="${nextId}"]`);
      el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    [
      flatOrderedIds,
      focusedId,
      selectedIds,
      cardSize,
      activeTab,
      dockSide,
      handleActivate,
      setFocusedId,
      setSelectedIds,
      setRenamingId,
    ]
  );

  // Only render in the active dock slot, and hide in zen mode
  if (zenMode || dockSide !== slot) return null;

  const isLeft = dockSide === 'left';
  const widthPx = cardWidthPx(cardSize, activeTab, dockSide);
  const sizeIdx = CARD_SIZE_ORDER.indexOf(cardSize);

  // Count rendered items across sections for progressive window
  let remainingBudget = visibleLimit;
  const hasMoreItems = filteredItems.length > visibleLimit;

  // Collapsed slim toggle bar
  if (!dockOpen) {
    if (isLeft) {
      return (
        <aside className="w-8 bg-[#15181f] border-r border-white/8 flex flex-col items-center py-2 gap-2 shrink-0 select-none z-10">
          {TAB_CONFIG.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              title={`Open ${label}`}
              onClick={() => setPrefs({ dockOpen: true, activeTab: key })}
              className={`w-6 h-6 rounded flex items-center justify-center transition-colors ${
                activeTab === key
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-slate-400 hover:text-white hover:bg-white/8'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
        </aside>
      );
    }

    return (
      <div className="h-8 bg-[#15181f] border-t border-white/8 px-3 flex items-center justify-between shrink-0 select-none z-10">
        <div className="flex items-center gap-1">
          {TAB_CONFIG.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setPrefs({ dockOpen: true, activeTab: key })}
              className={`h-6 px-2 rounded text-[11px] font-medium flex items-center gap-1.5 transition-colors ${
                activeTab === key
                  ? 'text-amber-300 bg-amber-500/12'
                  : 'text-slate-400 hover:text-white hover:bg-white/6'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {updatingThumbnails && (
            <span className="flex items-center gap-1 text-[10px] text-slate-400">
              <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
              Updating thumbnail...
            </span>
          )}
          <button
            type="button"
            title="Expand Library"
            onClick={() => setPrefs({ dockOpen: true })}
            className="h-6 px-2 rounded text-[11px] text-slate-400 hover:text-white hover:bg-white/6 flex items-center gap-1"
          >
            <ChevronDown className="w-3.5 h-3.5 rotate-180" />
            <span>Library</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Asset and Pose Library"
      style={isLeft ? { width: `${leftWidth}px` } : { height: `${bottomHeight}px` }}
      className={`relative bg-[#15181f] flex flex-col shrink-0 select-none z-10 ${
        isLeft ? 'border-r border-white/8' : 'border-t border-white/8'
      }`}
    >
      {/* Drag resize handle */}
      <div
        role="separator"
        aria-orientation={isLeft ? 'vertical' : 'horizontal'}
        onMouseDown={startResize}
        className={`absolute z-20 ${
          isLeft
            ? 'top-0 bottom-0 -right-1 w-2 cursor-col-resize hover:bg-amber-400/35'
            : 'left-0 right-0 -top-1 h-2 cursor-row-resize hover:bg-amber-400/35'
        } transition-colors`}
      />

      {/* Non-blocking undo toast */}
      {undoToast && (
        <div
          className={`absolute z-30 flex items-center justify-between gap-2 rounded-md border border-amber-400/35 bg-[#1a1e27] px-2.5 py-1 text-[11px] text-slate-200 shadow-lg ${
            isLeft ? 'bottom-2 inset-x-2' : 'right-3 -top-9'
          }`}
        >
          <span className="truncate">{undoToast.message}</span>
          <button
            type="button"
            onClick={() => {
              undoToast.onUndo();
              clearUndoToast(undoToast.id);
            }}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-amber-300 font-medium hover:bg-amber-500/20"
          >
            <Undo2 className="w-3 h-3" />
            Undo
          </button>
          <button
            type="button"
            onClick={() => clearUndoToast(undoToast.id)}
            className="text-slate-400 hover:text-white"
            aria-label="Dismiss notification"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Header bar with tabs, thumbnail indicator, dock switch, overflow menu */}
      <div className="h-8 px-2 border-b border-white/8 flex items-center justify-between gap-2 shrink-0 bg-[#181b22]">
        <div className="flex items-center gap-0.5 min-w-0">
          {TAB_CONFIG.map(({ key, label, shortLabel, icon: Icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setPrefs({ activeTab: key })}
                className={`h-6 px-2 rounded text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                    : 'text-slate-400 hover:text-white hover:bg-white/6 border border-transparent'
                }`}
              >
                <Icon className="w-3 h-3 shrink-0" />
                <span>{isLeft ? shortLabel : label}</span>
              </button>
            );
          })}

          {updatingThumbnails && (
            <div className="ml-2 flex items-center gap-1 text-[10px] text-slate-400 whitespace-nowrap">
              <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
              <span className={isLeft ? 'hidden' : 'inline'}>
                Updating thumbnail{pendingThumbnails > 1 ? ` (${pendingThumbnails})` : ''}...
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Bulk delete action when multiple items selected */}
          {activeTab !== 'furniture' && selectedIds.length > 1 && (
            <button
              type="button"
              onClick={() => void libraryController.deleteItems(activeTab, selectedIds)}
              className="h-5 px-1.5 rounded text-[10px] bg-red-500/20 text-red-300 hover:bg-red-500/30 flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              Delete ({selectedIds.length})
            </button>
          )}

          {/* Overflow menu */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              title="Library options"
              onClick={() => setMenuOpen((o) => !o)}
              className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/8"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-7 w-52 rounded-md border border-white/12 bg-[#1a1e27] shadow-xl py-1 z-40 text-[11px]">
                {activeTab !== 'furniture' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setNewFolderOpen(true);
                    }}
                    className="w-full px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/8 flex items-center gap-2"
                  >
                    <FolderPlus className="w-3.5 h-3.5 text-amber-300" />
                    New Folder
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void libraryController.regenerateAllThumbnails();
                  }}
                  className="w-full px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/8 flex items-center gap-2"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-sky-300" />
                  Re-generate all thumbnails
                </button>
                <div className="my-1 border-t border-white/8" />
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void libraryController.exportBackup();
                  }}
                  className="w-full px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/8 flex items-center gap-2"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-300" />
                  Export Library (.json)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    importInputRef.current?.click();
                  }}
                  className="w-full px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/8 flex items-center gap-2"
                >
                  <Upload className="w-3.5 h-3.5 text-slate-300" />
                  Import Library (.json)
                </button>
              </div>
            )}
          </div>

          {/* Dock side toggle */}
          <button
            type="button"
            title={isLeft ? 'Dock to bottom' : 'Dock to left'}
            onClick={() => setPrefs({ dockSide: isLeft ? 'bottom' : 'left' })}
            className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/8"
          >
            {isLeft ? (
              <PanelBottom className="w-3.5 h-3.5" />
            ) : (
              <PanelLeft className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Collapse button */}
          <button
            type="button"
            title="Collapse Library"
            onClick={() => setPrefs({ dockOpen: false })}
            className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/8"
          >
            {isLeft ? (
              <ChevronRight className="w-3.5 h-3.5 rotate-180" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Hidden library backup import input */}
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void libraryController.importBackupFile(f);
          e.target.value = '';
        }}
      />

      {activeTab === 'furniture' ? (
        <FurnitureBrowserView />
      ) : (
        <>
      {/* Context toolbar */}
      <div className="px-2 py-1.5 border-b border-white/6 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[10.5px] shrink-0 bg-[#15181f]">
        {/* Search */}
        <div className={`relative flex items-center ${isLeft ? 'w-full' : 'w-40'}`}>
          <Search className="w-3 h-3 text-slate-500 absolute left-2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search ${activeTab === 'characters' ? 'characters' : activeTab === 'bodyPoses' ? 'poses' : 'hand poses'}...`}
            className="w-full h-6 pl-6 pr-5 rounded bg-[#0f1217] border border-white/10 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-amber-400/60"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-1.5 text-slate-500 hover:text-slate-300"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Sort */}
        <button
          type="button"
          onClick={() => setSortBy(sortBy === 'recent' ? 'name' : 'recent')}
          className="h-6 px-1.5 rounded border border-white/10 bg-[#1a1e27] text-slate-300 hover:text-white flex items-center gap-1"
          title="Toggle sort order"
        >
          <ArrowDownUp className="w-3 h-3 text-slate-400" />
          <span>{sortBy === 'recent' ? 'Recent' : 'Name'}</span>
        </button>

        {/* Card size slider */}
        <div className="flex items-center gap-1.5 text-slate-400" title="Card size">
          <span className="text-[10px]">Size</span>
          <input
            type="range"
            min={0}
            max={2}
            step={1}
            value={sizeIdx < 0 ? 1 : sizeIdx}
            onChange={(e) => {
              const idx = Math.max(0, Math.min(2, Number(e.target.value)));
              setPrefs({ cardSize: CARD_SIZE_ORDER[idx] });
            }}
            className="studio-slider w-14"
          />
        </div>

        {/* Tab-specific controls */}
        {activeTab === 'characters' && (
          <div className="flex items-center rounded border border-white/10 overflow-hidden bg-[#1a1e27]">
            <button
              type="button"
              onClick={() => setPrefs({ addMode: 'add' })}
              className={`h-6 px-2 text-[10.5px] font-medium transition-colors ${
                addMode === 'add'
                  ? 'bg-amber-500/25 text-amber-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Add
            </button>
            <button
              type="button"
              onClick={() => setPrefs({ addMode: 'replace' })}
              className={`h-6 px-2 text-[10.5px] font-medium border-l border-white/10 transition-colors ${
                addMode === 'replace'
                  ? 'bg-amber-500/25 text-amber-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Replace
            </button>
          </div>
        )}

        {activeTab === 'bodyPoses' && (
          <>
            <button
              type="button"
              onClick={() => openSavePrompt('body')}
              className="h-6 px-2 rounded bg-amber-500 text-[#111318] font-semibold hover:bg-amber-400 flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              Save Pose
            </button>

            <label className="flex items-center gap-1 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeHands}
                onChange={(e) => setPrefs({ includeHands: e.target.checked })}
                className="accent-amber-500"
              />
              <span>Include hands</span>
            </label>

            <button
              type="button"
              onClick={() => setPrefs({ applyMirrored: !applyMirrored })}
              className={`h-6 px-1.5 rounded border flex items-center gap-1 transition-colors ${
                applyMirrored
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-300'
                  : 'border-white/10 bg-[#1a1e27] text-slate-400 hover:text-white'
              }`}
            >
              <FlipHorizontal2 className="w-3 h-3" />
              <span>Mirrored</span>
            </button>

            <div className="flex items-center gap-1.5 text-slate-300" title="Blend strength">
              <span className="text-[10px] text-slate-400">Strength</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={poseStrength}
                onChange={(e) => setPrefs({ poseStrength: Number(e.target.value) })}
                className="studio-slider w-16"
              />
              <span className="font-mono-num text-[10px] w-7 text-right text-amber-300">
                {Math.round(poseStrength * 100)}%
              </span>
            </div>
          </>
        )}

        {activeTab === 'handPoses' && (
          <>
            <button
              type="button"
              onClick={() => openSavePrompt('hand', libraryController.detectSelectedHandSide())}
              className="h-6 px-2 rounded bg-amber-500 text-[#111318] font-semibold hover:bg-amber-400 flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              Save Hand Pose
            </button>

            <label className="flex items-center gap-1 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={applyToBothHands}
                onChange={(e) => setPrefs({ applyToBothHands: e.target.checked })}
                className="accent-amber-500"
              />
              <span>Both hands</span>
            </label>

            <button
              type="button"
              onClick={() => setPrefs({ handMirrorOnApply: !handMirrorOnApply })}
              className={`h-6 px-1.5 rounded border flex items-center gap-1 transition-colors ${
                handMirrorOnApply
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-300'
                  : 'border-white/10 bg-[#1a1e27] text-slate-400 hover:text-white'
              }`}
            >
              <FlipHorizontal2 className="w-3 h-3" />
              <span>Mirror</span>
            </button>
          </>
        )}
      </div>

      {/* Inline Save Pose / Save Hand Pose prompt */}
      {savePromptMode && (
        <div className="px-2.5 py-1.5 border-b border-amber-400/30 bg-[#1c202a] flex flex-wrap items-center gap-2 shrink-0">
          <span className="text-[10.5px] font-medium text-amber-300">
            {savePromptMode === 'body' ? 'Save Pose:' : 'Save Hand Pose:'}
          </span>
          <input
            ref={saveInputRef}
            type="text"
            value={saveDraftName}
            onChange={(e) => setSaveDraftName(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') handleCommitSavePrompt();
              else if (e.key === 'Escape') closeSavePrompt();
            }}
            placeholder={savePromptMode === 'body' ? 'Pose 001' : 'Hand Pose 001'}
            className="h-6 w-44 px-2 rounded bg-[#0f1217] border border-amber-400/50 text-[11px] text-white outline-none"
          />
          {savePromptMode === 'hand' && (
            <div className="flex items-center rounded border border-white/10 overflow-hidden bg-[#14171f]">
              <button
                type="button"
                onClick={() => setSaveHandSide('left')}
                className={`h-6 px-2 text-[10.5px] ${
                  saveHandSide === 'left'
                    ? 'bg-sky-500/25 text-sky-300 font-medium'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Left
              </button>
              <button
                type="button"
                onClick={() => setSaveHandSide('right')}
                className={`h-6 px-2 text-[10.5px] border-l border-white/10 ${
                  saveHandSide === 'right'
                    ? 'bg-sky-500/25 text-sky-300 font-medium'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Right
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={handleCommitSavePrompt}
            className="h-6 px-2 rounded bg-amber-500 text-[#111318] text-[10.5px] font-semibold hover:bg-amber-400 flex items-center gap-1"
          >
            <Check className="w-3 h-3" />
            Save
          </button>
          <button
            type="button"
            onClick={closeSavePrompt}
            className="h-6 px-1.5 rounded text-[10.5px] text-slate-400 hover:text-white"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Inline New Folder prompt */}
      {newFolderOpen && (
        <div className="px-2.5 py-1.5 border-b border-white/10 bg-[#1a1f29] flex items-center gap-2 shrink-0">
          <FolderPlus className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <input
            ref={folderInputRef}
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') handleCreateFolder();
              else if (e.key === 'Escape') setNewFolderOpen(false);
            }}
            placeholder="Folder name..."
            className="h-6 flex-1 max-w-xs px-2 rounded bg-[#0f1217] border border-amber-400/50 text-[11px] text-white outline-none"
          />
          <button
            type="button"
            onClick={handleCreateFolder}
            className="h-6 px-2 rounded bg-amber-500 text-[#111318] text-[10.5px] font-semibold hover:bg-amber-400"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setNewFolderOpen(false)}
            className="h-6 px-1.5 rounded text-[10.5px] text-slate-400 hover:text-white"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Scrollable grid area */}
      <div
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        onClick={(e) => {
          if (e.target === e.currentTarget) setSelectedIds([]);
        }}
        className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-2.5 outline-none"
      >
        {filteredItems.length === 0 && tabFolders.length === 0 ? (
          <div className="h-full min-h-[96px] flex flex-col items-center justify-center text-center text-slate-400 gap-1.5">
            {searchQuery ? (
              <p className="text-xs">No matches for &ldquo;{searchQuery}&rdquo;.</p>
            ) : activeTab === 'bodyPoses' ? (
              <>
                <User className="w-6 h-6 text-slate-600" />
                <p className="text-xs text-slate-300">
                  No poses yet. Press <kbd className="px-1 py-0.5 rounded bg-white/8 text-amber-300 font-mono-num text-[10px]">Ctrl+S</kbd> to save the current pose.
                </p>
              </>
            ) : activeTab === 'handPoses' ? (
              <>
                <Hand className="w-6 h-6 text-slate-600" />
                <p className="text-xs text-slate-300">
                  No hand poses yet. Click Save Hand Pose to capture a gesture.
                </p>
              </>
            ) : (
              <>
                <Users className="w-6 h-6 text-slate-600" />
                <p className="text-xs text-slate-300">
                  No saved characters yet. Drag &amp; drop an .fbx or .glb into the viewport.
                </p>
              </>
            )}
          </div>
        ) : (
          sections.map((sec) => {
            const collapsed = Boolean(collapsedSections[sec.key]);
            const dropTargetKey = sec.isFolder ? sec.folderId ?? null : sec.folderId === null ? 'root' : null;
            const isDroppingHere = dropTargetKey !== null && dropFolderId === dropTargetKey;

            const shownItems = collapsed || remainingBudget <= 0 ? [] : sec.items.slice(0, remainingBudget);
            if (!collapsed) remainingBudget = Math.max(0, remainingBudget - shownItems.length);

            return (
              <div
                key={sec.key}
                onDragOver={
                  sec.isFolder || sec.folderId === null
                    ? (e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setDropFolderId(sec.isFolder ? sec.folderId ?? null : 'root');
                      }
                    : undefined
                }
                onDragLeave={
                  sec.isFolder || sec.folderId === null
                    ? () => setDropFolderId(null)
                    : undefined
                }
                onDrop={
                  sec.isFolder || sec.folderId === null
                    ? (e) => handleDropOnFolder(e, sec.isFolder ? sec.folderId ?? null : null)
                    : undefined
                }
                className={`rounded-md transition-colors ${
                  isDroppingHere ? 'bg-amber-500/10 ring-1 ring-amber-400/50 ring-dashed p-1 -m-1' : ''
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <button
                    type="button"
                    onClick={() => toggleSectionCollapsed(sec.key)}
                    className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-200"
                  >
                    {collapsed ? (
                      <ChevronRight className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                    {sec.isFolder && <Folder className="w-3 h-3 text-amber-400/80" />}
                    <span>{sec.title}</span>
                    <span className="font-mono-num text-[10px] text-slate-500">
                      ({sec.items.length})
                    </span>
                  </button>
                  {sec.isFolder && sec.folderId && (
                    <button
                      type="button"
                      title="Delete folder (items move to main section)"
                      onClick={() => void libraryController.deleteFolder(sec.folderId!)}
                      className="text-slate-500 hover:text-red-300 p-0.5 rounded"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {!collapsed && (
                  shownItems.length === 0 ? (
                    <div className="px-2 py-2 text-[10.5px] text-slate-500 italic border border-dashed border-white/8 rounded">
                      {sec.isFolder ? 'Drag items here to file them in this folder.' : 'Empty.'}
                    </div>
                  ) : (
                    <div
                      role="grid"
                      className="flex flex-wrap gap-2 items-start"
                    >
                      {shownItems.map((item) => (
                        <AssetCard
                          key={item.id}
                          item={item}
                          kind={activeTab}
                          thumbUrl={thumbUrls[item.id]}
                          widthPx={widthPx}
                          selected={selectedIds.includes(item.id)}
                          focused={focusedId === item.id}
                          renaming={renamingId === item.id}
                          onSelectClick={handleSelectClick}
                          onActivate={handleActivate}
                          onStartRename={(id) => setRenamingId(id)}
                          onCommitRename={handleCommitRename}
                          onCancelRename={() => setRenamingId(null)}
                          onDragStartItem={handleDragStartItem}
                          onDropOnItem={handleDropOnItem}
                        />
                      ))}
                    </div>
                  )
                )}
              </div>
            );
          })
        )}

        {/* Progressive render sentinel for large libraries */}
        {hasMoreItems && <div ref={sentinelRef} className="h-4 w-full" />}
      </div>
        </>
      )}
    </section>
  );
};
