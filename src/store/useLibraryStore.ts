import { create } from 'zustand';
import type {
  BodyPoseRecord,
  CharacterLibraryMeta,
  HandPoseRecord,
  LibraryFolderRecord,
  LibraryKind,
} from '../io/libraryDB';
import type { HandSide } from '../core/types';

export type LibraryDockSide = 'bottom' | 'left';
export type LibraryTab = LibraryKind | 'furniture';
export type LibrarySort = 'recent' | 'name';
export type LibraryCardSize = 'small' | 'medium' | 'large';
export type CharacterAddMode = 'add' | 'replace';

export interface UndoToastState {
  id: string;
  message: string;
  expiresAt: number;
  onUndo: () => void;
}

interface LibraryPrefs {
  dockOpen: boolean;
  dockSide: LibraryDockSide;
  activeTab: LibraryTab;
  bottomHeight: number;
  leftWidth: number;
  cardSize: LibraryCardSize;
  addMode: CharacterAddMode;
  includeHands: boolean;
  applyMirrored: boolean;
  poseStrength: number; // 0..1
  applyToBothHands: boolean;
  handMirrorOnApply: boolean;
  collapsedSections: Record<string, boolean>;
}

const PREFS_KEY = 'figurestudio_library_prefs_v1';

const DEFAULT_PREFS: LibraryPrefs = {
  dockOpen: true,
  dockSide: 'bottom',
  activeTab: 'characters',
  bottomHeight: 256,
  leftWidth: 300,
  cardSize: 'medium',
  addMode: 'add',
  includeHands: false,
  applyMirrored: false,
  poseStrength: 1.0,
  applyToBothHands: false,
  handMirrorOnApply: false,
  collapsedSections: {},
};

function loadPrefs(): LibraryPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<LibraryPrefs>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      bottomHeight: Math.max(150, Math.min(520, parsed.bottomHeight ?? DEFAULT_PREFS.bottomHeight)),
      leftWidth: Math.max(220, Math.min(520, parsed.leftWidth ?? DEFAULT_PREFS.leftWidth)),
      poseStrength:
        typeof parsed.poseStrength === 'number' && Number.isFinite(parsed.poseStrength)
          ? Math.max(0, Math.min(1, parsed.poseStrength))
          : 1,
      collapsedSections: parsed.collapsedSections ?? {},
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: LibraryPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

function extractPrefs(s: LibraryState): LibraryPrefs {
  return {
    dockOpen: s.dockOpen,
    dockSide: s.dockSide,
    activeTab: s.activeTab,
    bottomHeight: s.bottomHeight,
    leftWidth: s.leftWidth,
    cardSize: s.cardSize,
    addMode: s.addMode,
    includeHands: s.includeHands,
    applyMirrored: s.applyMirrored,
    poseStrength: s.poseStrength,
    applyToBothHands: s.applyToBothHands,
    handMirrorOnApply: s.handMirrorOnApply,
    collapsedSections: s.collapsedSections,
  };
}

// Object URL cache outside React state so we cleanly revoke old URLs on replace/delete
const thumbUrlCache = new Map<string, string>();
const thumbBlobCache = new Map<string, Blob>();

export function syncThumbnailUrl(id: string, blob: Blob | null): string | null {
  const prevBlob = thumbBlobCache.get(id);
  const prevUrl = thumbUrlCache.get(id);
  if (!blob || blob.size === 0) {
    if (prevUrl) {
      URL.revokeObjectURL(prevUrl);
      thumbUrlCache.delete(id);
      thumbBlobCache.delete(id);
    }
    return null;
  }
  if (prevBlob === blob && prevUrl) {
    return prevUrl;
  }
  if (prevUrl) {
    URL.revokeObjectURL(prevUrl);
  }
  const url = URL.createObjectURL(blob);
  thumbUrlCache.set(id, url);
  thumbBlobCache.set(id, blob);
  return url;
}

export function revokeThumbnailUrl(id: string): void {
  const url = thumbUrlCache.get(id);
  if (url) URL.revokeObjectURL(url);
  thumbUrlCache.delete(id);
  thumbBlobCache.delete(id);
}

export interface LibraryState extends LibraryPrefs {
  initialized: boolean;
  characters: CharacterLibraryMeta[];
  bodyPoses: BodyPoseRecord[];
  handPoses: HandPoseRecord[];
  folders: LibraryFolderRecord[];
  thumbUrls: Record<string, string>;

  // Filter / selection / inline actions
  searchQuery: string;
  sortBy: LibrarySort;
  selectedIds: string[];
  focusedId: string | null;
  renamingId: string | null;
  savePromptMode: null | 'body' | 'hand';
  saveHandSide: HandSide;
  updatingThumbnails: boolean;
  pendingThumbnails: number;
  undoToast: UndoToastState | null;

  // Actions
  setInitialized: (v: boolean) => void;
  setAllData: (data: {
    characters: CharacterLibraryMeta[];
    bodyPoses: BodyPoseRecord[];
    handPoses: HandPoseRecord[];
    folders: LibraryFolderRecord[];
  }) => void;
  upsertCharacter: (meta: CharacterLibraryMeta) => void;
  removeCharacters: (ids: string[]) => void;
  upsertBodyPose: (rec: BodyPoseRecord) => void;
  removeBodyPoses: (ids: string[]) => void;
  upsertHandPose: (rec: HandPoseRecord) => void;
  removeHandPoses: (ids: string[]) => void;
  upsertFolder: (folder: LibraryFolderRecord) => void;
  removeFolder: (id: string) => void;
  updateThumbUrl: (id: string, blob: Blob | null) => void;

  setPrefs: (patch: Partial<LibraryPrefs>) => void;
  toggleSectionCollapsed: (key: string) => void;
  setSearchQuery: (q: string) => void;
  setSortBy: (s: LibrarySort) => void;
  setSelectedIds: (ids: string[]) => void;
  setFocusedId: (id: string | null) => void;
  setRenamingId: (id: string | null) => void;
  openSavePrompt: (mode: 'body' | 'hand', handSide?: HandSide) => void;
  closeSavePrompt: () => void;
  setSaveHandSide: (side: HandSide) => void;
  setThumbnailStatus: (updating: boolean, pending: number) => void;
  showUndoToast: (message: string, onUndo: () => void) => void;
  clearUndoToast: (id?: string) => void;
}

const initialPrefs = loadPrefs();
let toastTimer: number | null = null;

export const useLibraryStore = create<LibraryState>((set, get) => ({
  ...initialPrefs,
  initialized: false,
  characters: [],
  bodyPoses: [],
  handPoses: [],
  folders: [],
  thumbUrls: {},

  searchQuery: '',
  sortBy: 'recent',
  selectedIds: [],
  focusedId: null,
  renamingId: null,
  savePromptMode: null,
  saveHandSide: 'right',
  updatingThumbnails: false,
  pendingThumbnails: 0,
  undoToast: null,

  setInitialized: (v) => set({ initialized: v }),

  setAllData: ({ characters, bodyPoses, handPoses, folders }) => {
    const keepIds = new Set<string>();
    const thumbUrls: Record<string, string> = {};
    for (const c of characters) {
      keepIds.add(c.id);
      const u = syncThumbnailUrl(c.id, c.thumbnail);
      if (u) thumbUrls[c.id] = u;
    }
    for (const p of bodyPoses) {
      keepIds.add(p.id);
      const u = syncThumbnailUrl(p.id, p.thumbnail);
      if (u) thumbUrls[p.id] = u;
    }
    for (const h of handPoses) {
      keepIds.add(h.id);
      const u = syncThumbnailUrl(h.id, h.thumbnail);
      if (u) thumbUrls[h.id] = u;
    }
    // Revoke any stale URLs no longer in DB
    for (const existingId of Array.from(thumbUrlCache.keys())) {
      if (!keepIds.has(existingId)) {
        revokeThumbnailUrl(existingId);
      }
    }
    set({ characters, bodyPoses, handPoses, folders, thumbUrls });
  },

  upsertCharacter: (meta) =>
    set((s) => {
      const idx = s.characters.findIndex((c) => c.id === meta.id);
      const next = [...s.characters];
      if (idx >= 0) next[idx] = meta;
      else next.unshift(meta);
      const url = syncThumbnailUrl(meta.id, meta.thumbnail);
      const thumbUrls = { ...s.thumbUrls };
      if (url) thumbUrls[meta.id] = url;
      else delete thumbUrls[meta.id];
      return { characters: next, thumbUrls };
    }),

  removeCharacters: (ids) =>
    set((s) => {
      const drop = new Set(ids);
      const thumbUrls = { ...s.thumbUrls };
      for (const id of ids) {
        revokeThumbnailUrl(id);
        delete thumbUrls[id];
      }
      return {
        characters: s.characters.filter((c) => !drop.has(c.id)),
        selectedIds: s.selectedIds.filter((id) => !drop.has(id)),
        thumbUrls,
      };
    }),

  upsertBodyPose: (rec) =>
    set((s) => {
      const idx = s.bodyPoses.findIndex((p) => p.id === rec.id);
      const next = [...s.bodyPoses];
      if (idx >= 0) next[idx] = rec;
      else next.unshift(rec);
      const url = syncThumbnailUrl(rec.id, rec.thumbnail);
      const thumbUrls = { ...s.thumbUrls };
      if (url) thumbUrls[rec.id] = url;
      else delete thumbUrls[rec.id];
      return { bodyPoses: next, thumbUrls };
    }),

  removeBodyPoses: (ids) =>
    set((s) => {
      const drop = new Set(ids);
      const thumbUrls = { ...s.thumbUrls };
      for (const id of ids) {
        revokeThumbnailUrl(id);
        delete thumbUrls[id];
      }
      return {
        bodyPoses: s.bodyPoses.filter((p) => !drop.has(p.id)),
        selectedIds: s.selectedIds.filter((id) => !drop.has(id)),
        thumbUrls,
      };
    }),

  upsertHandPose: (rec) =>
    set((s) => {
      const idx = s.handPoses.findIndex((h) => h.id === rec.id);
      const next = [...s.handPoses];
      if (idx >= 0) next[idx] = rec;
      else next.unshift(rec);
      const url = syncThumbnailUrl(rec.id, rec.thumbnail);
      const thumbUrls = { ...s.thumbUrls };
      if (url) thumbUrls[rec.id] = url;
      else delete thumbUrls[rec.id];
      return { handPoses: next, thumbUrls };
    }),

  removeHandPoses: (ids) =>
    set((s) => {
      const drop = new Set(ids);
      const thumbUrls = { ...s.thumbUrls };
      for (const id of ids) {
        revokeThumbnailUrl(id);
        delete thumbUrls[id];
      }
      return {
        handPoses: s.handPoses.filter((h) => !drop.has(h.id)),
        selectedIds: s.selectedIds.filter((id) => !drop.has(id)),
        thumbUrls,
      };
    }),

  upsertFolder: (folder) =>
    set((s) => {
      const idx = s.folders.findIndex((f) => f.id === folder.id);
      const next = [...s.folders];
      if (idx >= 0) next[idx] = folder;
      else next.push(folder);
      return { folders: next };
    }),

  removeFolder: (id) =>
    set((s) => ({
      folders: s.folders.filter((f) => f.id !== id),
      characters: s.characters.map((c) => (c.folderId === id ? { ...c, folderId: null } : c)),
      bodyPoses: s.bodyPoses.map((p) => (p.folderId === id ? { ...p, folderId: null } : p)),
      handPoses: s.handPoses.map((h) => (h.folderId === id ? { ...h, folderId: null } : h)),
    })),

  updateThumbUrl: (id, blob) =>
    set((s) => {
      const url = syncThumbnailUrl(id, blob);
      const thumbUrls = { ...s.thumbUrls };
      if (url) thumbUrls[id] = url;
      else delete thumbUrls[id];
      return { thumbUrls };
    }),

  setPrefs: (patch) => {
    set(patch);
    savePrefs(extractPrefs(get()));
  },

  toggleSectionCollapsed: (key) => {
    const s = get();
    const next = {
      ...s.collapsedSections,
      [key]: !s.collapsedSections[key],
    };
    set({ collapsedSections: next });
    savePrefs(extractPrefs(get()));
  },

  setSearchQuery: (q) => set({ searchQuery: q }),
  setSortBy: (sortBy) => set({ sortBy }),
  setSelectedIds: (selectedIds) => set({ selectedIds }),
  setFocusedId: (focusedId) => set({ focusedId }),
  setRenamingId: (renamingId) => set({ renamingId }),

  openSavePrompt: (mode, handSide) =>
    set((s) => ({
      dockOpen: true,
      activeTab: mode === 'body' ? 'bodyPoses' : 'handPoses',
      savePromptMode: mode,
      saveHandSide: handSide ?? s.saveHandSide,
    })),

  closeSavePrompt: () => set({ savePromptMode: null }),
  setSaveHandSide: (saveHandSide) => set({ saveHandSide }),
  setThumbnailStatus: (updatingThumbnails, pendingThumbnails) =>
    set({ updatingThumbnails, pendingThumbnails }),

  showUndoToast: (message, onUndo) => {
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    const id = `toast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    set({ undoToast: { id, message, expiresAt: Date.now() + 5000, onUndo } });
    toastTimer = window.setTimeout(() => {
      if (get().undoToast?.id === id) {
        set({ undoToast: null });
      }
      toastTimer = null;
    }, 5000);
  },

  clearUndoToast: (id) => {
    if (id && get().undoToast?.id !== id) return;
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    set({ undoToast: null });
  },
}));
