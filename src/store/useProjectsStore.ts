import { create } from 'zustand';
import type { ProjectCategory } from '../core/types';
import {
  deleteProjectRecord,
  getProjectRecord,
  listProjectsMeta,
  saveProjectRecord,
  type SavedProjectMeta,
  type SavedProjectRecord,
} from '../io/projectsDB';

export const PROJECT_CATEGORIES: ProjectCategory[] = [
  'Portraits',
  'Action',
  'Comics',
  'Studies',
  'Scenes',
  'Custom',
];

const thumbUrlCache = new Map<string, string>();

function getOrCreateThumbUrl(meta: SavedProjectMeta): string | null {
  if (!meta.thumbnail) {
    const existing = thumbUrlCache.get(meta.id);
    if (existing) {
      URL.revokeObjectURL(existing);
      thumbUrlCache.delete(meta.id);
    }
    return null;
  }
  const existing = thumbUrlCache.get(meta.id);
  if (existing) return existing;
  const url = URL.createObjectURL(meta.thumbnail);
  thumbUrlCache.set(meta.id, url);
  return url;
}

function revokeThumbUrl(id: string): void {
  const existing = thumbUrlCache.get(id);
  if (existing) {
    URL.revokeObjectURL(existing);
    thumbUrlCache.delete(id);
  }
}

export interface ProjectListItem extends SavedProjectMeta {
  thumbnailUrl: string | null;
}

interface ProjectsState {
  projects: ProjectListItem[];
  initialized: boolean;
  loading: boolean;
  panelOpen: boolean;
  saveModalOpen: boolean;
  saveModalMode: 'save' | 'saveAs';
  activeProjectId: string | null;
  activeProjectName: string;
  activeProjectCategory: ProjectCategory;
  filterCategory: 'All' | ProjectCategory;
  searchQuery: string;
  sortBy: 'recent' | 'name';

  init: () => Promise<void>;
  setPanelOpen: (open: boolean) => void;
  openSaveModal: (mode?: 'save' | 'saveAs') => void;
  closeSaveModal: () => void;
  setActiveProject: (id: string | null, name: string, category: ProjectCategory) => void;
  setFilterCategory: (cat: 'All' | ProjectCategory) => void;
  setSearchQuery: (q: string) => void;
  setSortBy: (sort: 'recent' | 'name') => void;
  upsertRecord: (record: SavedProjectRecord) => Promise<ProjectListItem>;
  deleteProject: (id: string) => Promise<void>;
  duplicateProject: (id: string) => Promise<ProjectListItem | null>;
  renameProject: (id: string, name: string, category?: ProjectCategory) => Promise<void>;
}

export const useProjectsStore = create<ProjectsState>((set, get) => ({
  projects: [],
  initialized: false,
  loading: false,
  panelOpen: true, // Default landing view after splash screen
  saveModalOpen: false,
  saveModalMode: 'save',
  activeProjectId: null,
  activeProjectName: 'Untitled Scene',
  activeProjectCategory: 'Studies',
  filterCategory: 'All',
  searchQuery: '',
  sortBy: 'recent',

  init: async () => {
    if (get().initialized) return;
    set({ loading: true });
    try {
      const metas = await listProjectsMeta();
      const items: ProjectListItem[] = metas.map((m) => ({
        ...m,
        thumbnailUrl: getOrCreateThumbUrl(m),
      }));
      set({ projects: items, initialized: true, loading: false });
    } catch {
      set({ initialized: true, loading: false });
    }
  },

  setPanelOpen: (panelOpen) => set({ panelOpen }),

  openSaveModal: (saveModalMode = 'save') =>
    set({ saveModalOpen: true, saveModalMode }),

  closeSaveModal: () => set({ saveModalOpen: false }),

  setActiveProject: (activeProjectId, activeProjectName, activeProjectCategory) =>
    set({ activeProjectId, activeProjectName, activeProjectCategory }),

  setFilterCategory: (filterCategory) => set({ filterCategory }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSortBy: (sortBy) => set({ sortBy }),

  upsertRecord: async (record) => {
    // Revoke previous thumb URL so updated camera snapshot renders immediately
    revokeThumbUrl(record.id);
    const meta = await saveProjectRecord(record);
    const item: ProjectListItem = {
      ...meta,
      thumbnailUrl: getOrCreateThumbUrl(meta),
    };
    set((s) => {
      const next = [item, ...s.projects.filter((p) => p.id !== item.id)];
      next.sort((a, b) => b.updatedAt - a.updatedAt);
      return {
        projects: next,
        activeProjectId: item.id,
        activeProjectName: item.name,
        activeProjectCategory: item.category,
      };
    });
    return item;
  },

  deleteProject: async (id) => {
    await deleteProjectRecord(id);
    revokeThumbUrl(id);
    set((s) => ({
      projects: s.projects.filter((p) => p.id !== id),
      activeProjectId: s.activeProjectId === id ? null : s.activeProjectId,
      activeProjectName: s.activeProjectId === id ? 'Untitled Scene' : s.activeProjectName,
    }));
  },

  duplicateProject: async (id) => {
    const src = await getProjectRecord(id);
    if (!src) return null;
    const now = Date.now();
    const copy: SavedProjectRecord = {
      ...src,
      id: `proj_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${src.name} Copy`,
      createdAt: now,
      updatedAt: now,
    };
    const meta = await saveProjectRecord(copy);
    const item: ProjectListItem = {
      ...meta,
      thumbnailUrl: getOrCreateThumbUrl(meta),
    };
    set((s) => ({
      projects: [item, ...s.projects],
    }));
    return item;
  },

  renameProject: async (id, name, category) => {
    const src = await getProjectRecord(id);
    if (!src) return;
    const updated: SavedProjectRecord = {
      ...src,
      name: name.trim() || src.name,
      category: category ?? src.category,
      updatedAt: Date.now(),
    };
    const meta = await saveProjectRecord(updated);
    const item: ProjectListItem = {
      ...meta,
      thumbnailUrl: getOrCreateThumbUrl(meta),
    };
    set((s) => ({
      projects: s.projects.map((p) => (p.id === id ? item : p)),
      activeProjectName: s.activeProjectId === id ? item.name : s.activeProjectName,
      activeProjectCategory:
        s.activeProjectId === id ? item.category : s.activeProjectCategory,
    }));
  },
}));
