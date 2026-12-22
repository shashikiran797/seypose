import type { CharacterProportions } from '../core/types';

/**
 * Lightweight character preset storing ONLY tweakable parameters (no model binary buffer).
 */
export interface CharacterParamPreset {
  id: string;
  name: string;
  createdAt: number;
  sourceName?: string;
  proportions: CharacterProportions;
  shapeKeys: Record<string, number>;
  clayOverride: boolean;
  clayColor: string;
  clayRoughness: number;
}

const DB_NAME = 'figurestudio_char_presets_v1';
const DB_VERSION = 1;
const STORE_PRESETS = 'presets';

let dbPromise: Promise<IDBDatabase> | null = null;

function openPresetsDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PRESETS)) {
        db.createObjectStore(STORE_PRESETS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open character presets database.'));
    };
  });
  return dbPromise;
}

export async function listCharacterPresets(): Promise<CharacterParamPreset[]> {
  const db = await openPresetsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PRESETS, 'readonly');
    const req = tx.objectStore(STORE_PRESETS).getAll();
    req.onsuccess = () => {
      const rows = (req.result as CharacterParamPreset[]) ?? [];
      rows.sort((a, b) => b.createdAt - a.createdAt);
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveCharacterPreset(
  preset: CharacterParamPreset
): Promise<CharacterParamPreset> {
  const db = await openPresetsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PRESETS, 'readwrite');
    tx.objectStore(STORE_PRESETS).put(preset);
    tx.oncomplete = () => resolve(preset);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteCharacterPreset(id: string): Promise<void> {
  const db = await openPresetsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PRESETS, 'readwrite');
    tx.objectStore(STORE_PRESETS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
