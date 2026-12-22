import { create } from 'zustand';

export type PreloadTaskStatus = 'pending' | 'active' | 'done';

export interface PreloadTask {
  id: string;
  label: string;
  status: PreloadTaskStatus;
  meta?: string;
}

interface PreloadState {
  visible: boolean;
  progress: number; // 0..1
  currentLabel: string;
  currentDetail: string;
  error: string | null;
  tasks: PreloadTask[];

  begin: (tasks: PreloadTask[]) => void;
  setTaskStatus: (id: string, status: PreloadTaskStatus, meta?: string) => void;
  setStatus: (progress: number, currentLabel: string, currentDetail?: string) => void;
  setError: (error: string | null) => void;
  finish: () => void;
}

export const usePreloadStore = create<PreloadState>((set) => ({
  visible: true,
  progress: 0,
  currentLabel: 'Initializing FigureStudio...',
  currentDetail: 'Preparing WebGL viewport',
  error: null,
  tasks: [
    { id: 'engine', label: '3D studio & lighting environment', status: 'active' },
    { id: 'character', label: 'Default character rig', status: 'pending' },
    { id: 'libraries', label: 'Character & pose libraries', status: 'pending' },
    { id: 'furniture', label: 'Furniture & prop catalog', status: 'pending' },
    { id: 'shaders', label: 'Viewport shaders & controls', status: 'pending' },
  ],

  begin: (tasks) =>
    set({
      visible: true,
      progress: 0.02,
      currentLabel: 'Initializing FigureStudio...',
      currentDetail: 'Preparing WebGL viewport',
      error: null,
      tasks,
    }),

  setTaskStatus: (id, status, meta) =>
    set((s) => ({
      tasks: s.tasks.map((t) =>
        t.id === id ? { ...t, status, meta: meta !== undefined ? meta : t.meta } : t
      ),
    })),

  setStatus: (progress, currentLabel, currentDetail) =>
    set((s) => ({
      progress: Math.max(0, Math.min(1, progress)),
      currentLabel,
      currentDetail: currentDetail !== undefined ? currentDetail : s.currentDetail,
    })),

  setError: (error) => set({ error }),

  finish: () =>
    set({
      progress: 1,
      currentLabel: 'Workspace ready',
      currentDetail: 'Opening FigureStudio',
      visible: false,
    }),
}));
