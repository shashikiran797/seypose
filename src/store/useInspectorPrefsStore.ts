import { create } from 'zustand';

export type InspectorDensity = 'compact' | 'comfortable';
export type MobileSheetSnap = 'peek' | 'half' | 'full';

interface InspectorPrefsSnapshot {
  density: InspectorDensity;
  sectionOpen: Record<string, Record<string, boolean>>;
}

const DB_NAME = 'figurestudio_ui_prefs_v1';
const STORE_NAME = 'prefs';
const PREF_KEY = 'inspector';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openPrefsDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function loadFromDB(): Promise<Partial<InspectorPrefsSnapshot> | null> {
  const db = await openPrefsDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(PREF_KEY);
      req.onsuccess = () => resolve((req.result as Partial<InspectorPrefsSnapshot>) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let saveTimer: number | null = null;
function scheduleSaveToDB(snapshot: InspectorPrefsSnapshot): void {
  if (typeof window === 'undefined') return;
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    const db = await openPrefsDB();
    if (!db) return;
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(snapshot, PREF_KEY);
    } catch {
      // ignore IndexedDB quota/availability errors
    }
  }, 150);
}

interface InspectorPrefsState {
  density: InspectorDensity;
  sectionOpen: Record<string, Record<string, boolean>>;
  searchQuery: string;
  mobileSnap: MobileSheetSnap;
  hydrated: boolean;

  hydrate: () => Promise<void>;
  setDensity: (density: InspectorDensity) => void;
  setSearchQuery: (q: string) => void;
  setMobileSnap: (snap: MobileSheetSnap) => void;
  setSectionOpen: (tab: string, sectionId: string, open: boolean) => void;
  setAllTabSections: (tab: string, sectionIds: string[], open: boolean) => void;
}

export const useInspectorPrefsStore = create<InspectorPrefsState>((set, get) => ({
  density: 'compact',
  sectionOpen: {},
  searchQuery: '',
  mobileSnap: 'half',
  hydrated: false,

  hydrate: async () => {
    if (get().hydrated) return;
    const saved = await loadFromDB();
    if (saved) {
      set({
        density: saved.density === 'comfortable' ? 'comfortable' : 'compact',
        sectionOpen: saved.sectionOpen ?? {},
        hydrated: true,
      });
    } else {
      set({ hydrated: true });
    }
  },

  setDensity: (density) => {
    set({ density });
    scheduleSaveToDB({ density, sectionOpen: get().sectionOpen });
  },

  setSearchQuery: (searchQuery) => set({ searchQuery }),

  setMobileSnap: (mobileSnap) => set({ mobileSnap }),

  setSectionOpen: (tab, sectionId, open) => {
    const prev = get().sectionOpen;
    const next = {
      ...prev,
      [tab]: {
        ...(prev[tab] ?? {}),
        [sectionId]: open,
      },
    };
    set({ sectionOpen: next });
    scheduleSaveToDB({ density: get().density, sectionOpen: next });
  },

  setAllTabSections: (tab, sectionIds, open) => {
    const prev = get().sectionOpen;
    const tabMap: Record<string, boolean> = { ...(prev[tab] ?? {}) };
    for (const id of sectionIds) {
      tabMap[id] = open;
    }
    const next = {
      ...prev,
      [tab]: tabMap,
    };
    set({ sectionOpen: next });
    scheduleSaveToDB({ density: get().density, sectionOpen: next });
  },
}));
