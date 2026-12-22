import type { ProjectCategory, SceneProjectJSONV1 } from '../core/types';

export interface SavedProjectMeta {
  id: string;
  name: string;
  category: ProjectCategory;
  customCategory?: string;
  createdAt: number;
  updatedAt: number;
  characterCount: number;
  characterNames: string[];
  cameraMode: 'work' | 'render';
  thumbnail: Blob | null;
}

export interface SavedProjectRecord extends SavedProjectMeta {
  scene: SceneProjectJSONV1;
}

const DB_NAME = 'figurestudio_projects_v1';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';

let dbPromise: Promise<IDBDatabase> | null = null;

function openProjectsDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const store = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('category', 'category', { unique: false });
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
      reject(req.error ?? new Error('Failed to open projects database.'));
    };
  });
  return dbPromise;
}

function toMeta(record: SavedProjectRecord): SavedProjectMeta {
  const { scene: _scene, ...meta } = record;
  return meta;
}

export async function listProjectsMeta(): Promise<SavedProjectMeta[]> {
  const db = await openProjectsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const store = tx.objectStore(STORE_PROJECTS);
    const req = store.getAll();
    req.onsuccess = () => {
      const rows = (req.result as SavedProjectRecord[]) ?? [];
      rows.sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(rows.map(toMeta));
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getProjectRecord(id: string): Promise<SavedProjectRecord | null> {
  const db = await openProjectsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).get(id);
    req.onsuccess = () => resolve((req.result as SavedProjectRecord) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProjectRecord(record: SavedProjectRecord): Promise<SavedProjectMeta> {
  const db = await openProjectsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(record);
    tx.oncomplete = () => resolve(toMeta(record));
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteProjectRecord(id: string): Promise<void> {
  const db = await openProjectsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
