import type { HandPoseState, HandPreset, PoseJSONV1, RigValidationStatus } from '../core/types';

export type LibraryKind = 'characters' | 'bodyPoses' | 'handPoses';

export interface CharacterLibraryRecord {
  id: string;
  name: string;
  createdAt: number;
  fileName: string;
  format: 'fbx' | 'glb' | 'gltf' | 'vrm';
  fileHash: string;
  buffer: ArrayBuffer;
  thumbnail: Blob | null;
  rigStatus: RigValidationStatus;
  boneMapping?: Record<string, string>;
  isDefault?: boolean;
  favorite?: boolean;
  folderId?: string | null;
  order?: number;
}

export type CharacterLibraryMeta = Omit<CharacterLibraryRecord, 'buffer'>;

export interface BodyPoseRecord {
  id: string;
  name: string;
  createdAt: number;
  pose: PoseJSONV1;
  thumbnail: Blob | null;
  tags?: string[];
  includeHands?: boolean;
  favorite?: boolean;
  folderId?: string | null;
  order?: number;
}

export interface HandPoseRecord {
  id: string;
  name: string;
  createdAt: number;
  side: 'left' | 'right' | 'both';
  handState: HandPoseState;
  /** Canonical character-rest-space finger bone delta quaternions keyed by Mixamo finger slot */
  fingerBones?: Record<string, [number, number, number, number]>;
  thumbnail: Blob | null;
  isPreset?: boolean;
  presetKey?: HandPreset;
  favorite?: boolean;
  folderId?: string | null;
  order?: number;
}

export interface LibraryFolderRecord {
  id: string;
  library: LibraryKind;
  name: string;
  order: number;
}

export interface LibraryBackupJSONV1 {
  schema: 'figurestudio.library';
  version: 1;
  exportedAt: string;
  folders: LibraryFolderRecord[];
  characters: Array<
    Omit<CharacterLibraryRecord, 'buffer' | 'thumbnail'> & {
      bufferBase64: string;
      thumbnailBase64?: string | null;
      thumbnailType?: string | null;
    }
  >;
  bodyPoses: Array<
    Omit<BodyPoseRecord, 'thumbnail'> & {
      thumbnailBase64?: string | null;
      thumbnailType?: string | null;
    }
  >;
  handPoses: Array<
    Omit<HandPoseRecord, 'thumbnail'> & {
      thumbnailBase64?: string | null;
      thumbnailType?: string | null;
    }
  >;
}

const DB_NAME = 'figurestudio_library_v1';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openLibraryDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser context.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('characters')) {
        const s = db.createObjectStore('characters', { keyPath: 'id' });
        s.createIndex('fileHash', 'fileHash', { unique: false });
      }
      if (!db.objectStoreNames.contains('bodyPoses')) {
        db.createObjectStore('bodyPoses', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('handPoses')) {
        db.createObjectStore('handPoses', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('folders')) {
        db.createObjectStore('folders', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open library database.'));
    };
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

/** Computes a fast stable SHA-256 hex digest (with FNV-1a fallback if subtle crypto is unavailable). */
export async function computeBufferHash(buffer: ArrayBuffer): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      const bytes = new Uint8Array(digest);
      let out = '';
      for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
      }
      return out;
    }
  } catch {
    // Fallback below
  }
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const step = Math.max(1, Math.floor(bytes.length / 8192));
  for (let i = 0; i < bytes.length; i += step) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${bytes.length.toString(16)}_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

// --- Characters (metadata-only startup list, lazy buffer load) ---

export async function listCharacterMetas(): Promise<CharacterLibraryMeta[]> {
  const db = await openLibraryDB();
  const tx = db.transaction('characters', 'readonly');
  const store = tx.objectStore('characters');
  const metas: CharacterLibraryMeta[] = [];

  await new Promise<void>((resolve, reject) => {
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        resolve();
        return;
      }
      const val = cursor.value as CharacterLibraryRecord;
      // Drop the heavyweight ArrayBuffer immediately so startup only retains metadata + thumbnails
      const { buffer: _buf, ...meta } = val;
      void _buf;
      metas.push(meta);
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error ?? new Error('Cursor read failed.'));
  });

  return metas;
}

export async function getCharacterRecord(id: string): Promise<CharacterLibraryRecord | null> {
  const db = await openLibraryDB();
  const tx = db.transaction('characters', 'readonly');
  const rec = await reqToPromise(tx.objectStore('characters').get(id));
  return (rec as CharacterLibraryRecord | undefined) ?? null;
}

export async function getCharacterByHash(fileHash: string): Promise<CharacterLibraryMeta | null> {
  const db = await openLibraryDB();
  const tx = db.transaction('characters', 'readonly');
  const idx = tx.objectStore('characters').index('fileHash');
  const rec = (await reqToPromise(idx.get(fileHash))) as CharacterLibraryRecord | undefined;
  if (!rec) return null;
  const { buffer: _buf, ...meta } = rec;
  void _buf;
  return meta;
}

export async function putCharacterRecord(rec: CharacterLibraryRecord): Promise<void> {
  const db = await openLibraryDB();
  const tx = db.transaction('characters', 'readwrite');
  tx.objectStore('characters').put(rec);
  await txDone(tx);
}

export async function patchCharacterMeta(
  id: string,
  patch: Partial<Omit<CharacterLibraryRecord, 'id' | 'buffer'>>
): Promise<CharacterLibraryMeta | null> {
  const db = await openLibraryDB();
  const tx = db.transaction('characters', 'readwrite');
  const store = tx.objectStore('characters');
  const existing = (await reqToPromise(store.get(id))) as CharacterLibraryRecord | undefined;
  if (!existing) return null;
  const next: CharacterLibraryRecord = { ...existing, ...patch, id };
  store.put(next);
  await txDone(tx);
  const { buffer: _buf, ...meta } = next;
  void _buf;
  return meta;
}

export async function deleteCharacterRecord(id: string): Promise<void> {
  const db = await openLibraryDB();
  const tx = db.transaction('characters', 'readwrite');
  tx.objectStore('characters').delete(id);
  await txDone(tx);
}

// --- Body Poses ---

export async function listBodyPoses(): Promise<BodyPoseRecord[]> {
  const db = await openLibraryDB();
  const tx = db.transaction('bodyPoses', 'readonly');
  const all = await reqToPromise(tx.objectStore('bodyPoses').getAll());
  return (all as BodyPoseRecord[]) ?? [];
}

export async function getBodyPose(id: string): Promise<BodyPoseRecord | null> {
  const db = await openLibraryDB();
  const tx = db.transaction('bodyPoses', 'readonly');
  const rec = await reqToPromise(tx.objectStore('bodyPoses').get(id));
  return (rec as BodyPoseRecord | undefined) ?? null;
}

export async function putBodyPose(rec: BodyPoseRecord): Promise<void> {
  const db = await openLibraryDB();
  const tx = db.transaction('bodyPoses', 'readwrite');
  tx.objectStore('bodyPoses').put(rec);
  await txDone(tx);
}

export async function patchBodyPose(
  id: string,
  patch: Partial<Omit<BodyPoseRecord, 'id'>>
): Promise<BodyPoseRecord | null> {
  const db = await openLibraryDB();
  const tx = db.transaction('bodyPoses', 'readwrite');
  const store = tx.objectStore('bodyPoses');
  const existing = (await reqToPromise(store.get(id))) as BodyPoseRecord | undefined;
  if (!existing) return null;
  const next: BodyPoseRecord = { ...existing, ...patch, id };
  store.put(next);
  await txDone(tx);
  return next;
}

export async function deleteBodyPose(id: string): Promise<void> {
  const db = await openLibraryDB();
  const tx = db.transaction('bodyPoses', 'readwrite');
  tx.objectStore('bodyPoses').delete(id);
  await txDone(tx);
}

// --- Hand Poses ---

export async function listHandPoses(): Promise<HandPoseRecord[]> {
  const db = await openLibraryDB();
  const tx = db.transaction('handPoses', 'readonly');
  const all = await reqToPromise(tx.objectStore('handPoses').getAll());
  return (all as HandPoseRecord[]) ?? [];
}

export async function getHandPose(id: string): Promise<HandPoseRecord | null> {
  const db = await openLibraryDB();
  const tx = db.transaction('handPoses', 'readonly');
  const rec = await reqToPromise(tx.objectStore('handPoses').get(id));
  return (rec as HandPoseRecord | undefined) ?? null;
}

export async function putHandPose(rec: HandPoseRecord): Promise<void> {
  const db = await openLibraryDB();
  const tx = db.transaction('handPoses', 'readwrite');
  tx.objectStore('handPoses').put(rec);
  await txDone(tx);
}

export async function patchHandPose(
  id: string,
  patch: Partial<Omit<HandPoseRecord, 'id'>>
): Promise<HandPoseRecord | null> {
  const db = await openLibraryDB();
  const tx = db.transaction('handPoses', 'readwrite');
  const store = tx.objectStore('handPoses');
  const existing = (await reqToPromise(store.get(id))) as HandPoseRecord | undefined;
  if (!existing) return null;
  const next: HandPoseRecord = { ...existing, ...patch, id };
  store.put(next);
  await txDone(tx);
  return next;
}

export async function deleteHandPose(id: string): Promise<void> {
  const db = await openLibraryDB();
  const tx = db.transaction('handPoses', 'readwrite');
  tx.objectStore('handPoses').delete(id);
  await txDone(tx);
}

// --- Folders ---

export async function listFolders(): Promise<LibraryFolderRecord[]> {
  const db = await openLibraryDB();
  const tx = db.transaction('folders', 'readonly');
  const all = await reqToPromise(tx.objectStore('folders').getAll());
  return (all as LibraryFolderRecord[]) ?? [];
}

export async function putFolder(rec: LibraryFolderRecord): Promise<void> {
  const db = await openLibraryDB();
  const tx = db.transaction('folders', 'readwrite');
  tx.objectStore('folders').put(rec);
  await txDone(tx);
}

export async function deleteFolder(id: string): Promise<void> {
  const db = await openLibraryDB();
  const tx = db.transaction('folders', 'readwrite');
  tx.objectStore('folders').delete(id);
  await txDone(tx);
}

// --- Full Library Backup Export / Import (JSON with base64 binary payloads) ---

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function blobToBase64(blob: Blob | null): Promise<{ data: string | null; type: string | null }> {
  if (!blob) return { data: null, type: null };
  const buf = await blob.arrayBuffer();
  return { data: arrayBufferToBase64(buf), type: blob.type || 'image/png' };
}

function base64ToBlob(data?: string | null, type?: string | null): Blob | null {
  if (!data) return null;
  const buf = base64ToArrayBuffer(data);
  return new Blob([buf], { type: type || 'image/png' });
}

export async function exportLibraryToBackup(): Promise<LibraryBackupJSONV1> {
  const db = await openLibraryDB();
  const [rawChars, rawBody, rawHand, folders] = await Promise.all([
    reqToPromise(db.transaction('characters', 'readonly').objectStore('characters').getAll()) as Promise<
      CharacterLibraryRecord[]
    >,
    listBodyPoses(),
    listHandPoses(),
    listFolders(),
  ]);

  const characters = await Promise.all(
    rawChars.map(async (c) => {
      const { buffer, thumbnail, ...rest } = c;
      const thumb = await blobToBase64(thumbnail);
      return {
        ...rest,
        bufferBase64: arrayBufferToBase64(buffer),
        thumbnailBase64: thumb.data,
        thumbnailType: thumb.type,
      };
    })
  );

  const bodyPoses = await Promise.all(
    rawBody.map(async (p) => {
      const { thumbnail, ...rest } = p;
      const thumb = await blobToBase64(thumbnail);
      return {
        ...rest,
        thumbnailBase64: thumb.data,
        thumbnailType: thumb.type,
      };
    })
  );

  const handPoses = await Promise.all(
    rawHand.map(async (p) => {
      const { thumbnail, ...rest } = p;
      const thumb = await blobToBase64(thumbnail);
      return {
        ...rest,
        thumbnailBase64: thumb.data,
        thumbnailType: thumb.type,
      };
    })
  );

  return {
    schema: 'figurestudio.library',
    version: 1,
    exportedAt: new Date().toISOString(),
    folders,
    characters,
    bodyPoses,
    handPoses,
  };
}

export async function importLibraryFromBackup(backup: LibraryBackupJSONV1): Promise<{
  characters: number;
  bodyPoses: number;
  handPoses: number;
  folders: number;
}> {
  if (backup?.schema !== 'figurestudio.library' || backup.version !== 1) {
    throw new Error('Invalid library backup file.');
  }

  let charCount = 0;
  let bodyCount = 0;
  let handCount = 0;
  let folderCount = 0;

  for (const f of backup.folders ?? []) {
    await putFolder(f);
    folderCount++;
  }

  for (const c of backup.characters ?? []) {
    const existing = c.fileHash ? await getCharacterByHash(c.fileHash) : null;
    if (existing) continue;
    const { bufferBase64, thumbnailBase64, thumbnailType, ...rest } = c;
    if (!bufferBase64) continue;
    await putCharacterRecord({
      ...rest,
      buffer: base64ToArrayBuffer(bufferBase64),
      thumbnail: base64ToBlob(thumbnailBase64, thumbnailType),
    });
    charCount++;
  }

  for (const p of backup.bodyPoses ?? []) {
    const { thumbnailBase64, thumbnailType, ...rest } = p;
    await putBodyPose({
      ...rest,
      thumbnail: base64ToBlob(thumbnailBase64, thumbnailType),
    });
    bodyCount++;
  }

  for (const h of backup.handPoses ?? []) {
    const { thumbnailBase64, thumbnailType, ...rest } = h;
    await putHandPose({
      ...rest,
      thumbnail: base64ToBlob(thumbnailBase64, thumbnailType),
    });
    handCount++;
  }

  return { characters: charCount, bodyPoses: bodyCount, handPoses: handCount, folders: folderCount };
}
