import * as THREE from 'three';
import { downloadJSON } from '../io/exporters';
import {
  computeBufferHash,
  deleteBodyPose,
  deleteCharacterRecord,
  deleteFolder as dbDeleteFolder,
  deleteHandPose,
  exportLibraryToBackup,
  getCharacterByHash,
  getCharacterRecord,
  importLibraryFromBackup,
  listBodyPoses,
  listCharacterMetas,
  listFolders,
  listHandPoses,
  patchBodyPose,
  patchCharacterMeta,
  patchHandPose,
  putBodyPose,
  putCharacterRecord,
  putFolder,
  putHandPose,
  type BodyPoseRecord,
  type CharacterLibraryMeta,
  type CharacterLibraryRecord,
  type HandPoseRecord,
  type LibraryBackupJSONV1,
  type LibraryFolderRecord,
  type LibraryKind,
} from '../io/libraryDB';
import {
  getDefaultModelAsset,
  loadModelFromBuffer,
  type LoadedModelResult,
} from '../io/modelLoader';
import { useLibraryStore } from '../store/useLibraryStore';
import { useStudioStore } from '../store/useStudioStore';
import {
  captureEffectorRotationsFromSkeleton,
  captureIKTargetsFromSkeleton,
  solveCharacterIK,
} from './ik';
import {
  applyHandBoneDeltas,
  applyHandPoseToSkeleton,
  applyPoseJSONToRuntime,
  HAND_PRESETS,
  serializeCharacterPose,
  serializeHandBoneDeltas,
  snapshotBoneTransforms,
} from './poseService';
import { thumbnailStudio } from './thumbnailStudio';
import type { CharacterRuntime, HandPreset, HandSide, PoseJSONV1, RigValidationStatus } from './types';

const BUILTIN_HAND_PRESET_ORDER: Array<{ key: HandPreset; label: string }> = [
  { key: 'open', label: 'Open' },
  { key: 'relaxed', label: 'Relaxed' },
  { key: 'fist', label: 'Fist' },
  { key: 'point', label: 'Point' },
];

class LibraryController {
  private initStarted = false;
  private blendRaf = 0;

  public async init(): Promise<void> {
    if (this.initStarted) return;
    this.initStarted = true;

    thumbnailStudio.subscribe((status) => {
      useLibraryStore.getState().setThumbnailStatus(status.isUpdating, status.pendingCount);
    });

    try {
      const [characters, bodyPoses, handPoses, folders] = await Promise.all([
        listCharacterMetas(),
        listBodyPoses(),
        listHandPoses(),
        listFolders(),
      ]);

      useLibraryStore.getState().setAllData({ characters, bodyPoses, handPoses, folders });
      useLibraryStore.getState().setInitialized(true);

      await this.ensureDefaultCharacterRegistered();
      await this.ensureHandPresetsRegistered();

      // Queue any missing thumbnails lazily in the background
      this.queueMissingThumbnails();
    } catch (err) {
      console.warn('[LibraryController] Initialization failed:', err);
      useLibraryStore.getState().setInitialized(true);
    }
  }

  private getActiveRuntime(): { charId: string; rt: CharacterRuntime } | null {
    const st = useStudioStore.getState();
    const sm = this.getSceneManager();
    if (!sm) return null;
    const charId = st.activeCharacterId ?? st.characters[0]?.id ?? null;
    if (!charId) return null;
    const rt = sm.getRuntime(charId);
    if (!rt) return null;
    return { charId, rt };
  }

  private sceneManagerGetter: (() => import('./sceneManager').SceneManager | null) | null = null;
  private spawnCharacterFn:
    | ((
        loaded: LoadedModelResult,
        mode: 'add' | 'replace',
        displayName?: string,
        libraryCharacterId?: string
      ) => void)
    | null = null;

  public attachStudioHooks(hooks: {
    getSceneManager: () => import('./sceneManager').SceneManager | null;
    spawnCharacter: (
      loaded: LoadedModelResult,
      mode: 'add' | 'replace',
      displayName?: string,
      libraryCharacterId?: string
    ) => void;
  }): void {
    this.sceneManagerGetter = hooks.getSceneManager;
    this.spawnCharacterFn = hooks.spawnCharacter;
  }

  private getSceneManager() {
    return this.sceneManagerGetter?.() ?? null;
  }

  /** Wait briefly after viewport mount so an active runtime exists for preset/default thumbnails. */
  private waitForAnyRuntime(timeoutMs = 6000): Promise<CharacterRuntime | null> {
    return new Promise((resolve) => {
      const start = performance.now();
      const poll = () => {
        const active = this.getActiveRuntime();
        if (active) {
          resolve(active.rt);
          return;
        }
        if (performance.now() - start > timeoutMs) {
          resolve(null);
          return;
        }
        window.setTimeout(poll, 120);
      };
      poll();
    });
  }

  private async ensureDefaultCharacterRegistered(): Promise<void> {
    const ls = useLibraryStore.getState();
    const existingDefault = ls.characters.find((c) => c.isDefault);
    if (existingDefault) return;

    const asset = await getDefaultModelAsset();
    if (!asset) return;
    const fileHash = await computeBufferHash(asset.buffer);
    const byHash = await getCharacterByHash(fileHash);
    if (byHash) {
      const updated = await patchCharacterMeta(byHash.id, {
        isDefault: true,
        name: 'X Bot',
      });
      if (updated) ls.upsertCharacter(updated);
      return;
    }

    const id = 'char_default_xbot';
    const rec: CharacterLibraryRecord = {
      id,
      name: 'X Bot',
      createdAt: Date.now(),
      fileName: asset.fileName,
      format: asset.format,
      fileHash,
      buffer: asset.buffer,
      thumbnail: null,
      rigStatus: 'mixamo',
      isDefault: true,
      order: 0,
    };
    await putCharacterRecord(rec);
    const { buffer: _b, ...meta } = rec;
    void _b;
    ls.upsertCharacter(meta);

    // Render clean rest-pose thumbnail once viewport runtime is ready
    const rt = await this.waitForAnyRuntime();
    if (rt) {
      const fresh = await loadModelFromBuffer(asset.buffer.slice(0), asset.fileName);
      const blob = await thumbnailStudio.renderCharacterThumbnail(fresh.object);
      const next = await patchCharacterMeta(id, { thumbnail: blob });
      if (next) useLibraryStore.getState().upsertCharacter(next);
    }
  }

  private async ensureHandPresetsRegistered(): Promise<void> {
    const ls = useLibraryStore.getState();
    const missing = BUILTIN_HAND_PRESET_ORDER.filter(
      (bp) => !ls.handPoses.some((h) => h.isPreset && h.presetKey === bp.key)
    );
    if (missing.length === 0) return;

    const now = Date.now();
    for (let i = 0; i < missing.length; i++) {
      const bp = missing[i];
      const rec: HandPoseRecord = {
        id: `hand_preset_${bp.key}`,
        name: bp.label,
        createdAt: now - (missing.length - i) * 10,
        side: 'right',
        handState: JSON.parse(JSON.stringify(HAND_PRESETS[bp.key])),
        thumbnail: null,
        isPreset: true,
        presetKey: bp.key,
        order: i,
      };
      await putHandPose(rec);
      useLibraryStore.getState().upsertHandPose(rec);
    }
  }

  private async queueMissingThumbnails(): Promise<void> {
    const rt = await this.waitForAnyRuntime();
    if (!rt) return;

    const ls = useLibraryStore.getState();
    for (const charMeta of ls.characters) {
      if (!charMeta.thumbnail) {
        void this.regenerateThumbnail('characters', charMeta.id);
      }
    }
    for (const hand of ls.handPoses) {
      if (!hand.thumbnail) {
        void this.regenerateThumbnail('handPoses', hand.id);
      }
    }
    for (const body of ls.bodyPoses) {
      if (!body.thumbnail) {
        void this.regenerateThumbnail('bodyPoses', body.id);
      }
    }
  }

  // --- Character Library ---

  public async captureImportedCharacter(
    file: File,
    buffer: ArrayBuffer,
    loaded: LoadedModelResult,
    rigStatus: RigValidationStatus,
    boneMapping?: Record<string, string>
  ): Promise<string | undefined> {
    try {
      const fileHash = await computeBufferHash(buffer);
      const existing = await getCharacterByHash(fileHash);
      if (existing) {
        if (!existing.thumbnail) {
          void this.regenerateThumbnail('characters', existing.id);
        }
        return existing.id;
      }

      const ext = (file.name.split('.').pop()?.toLowerCase() ?? 'glb') as CharacterLibraryRecord['format'];
      const format: CharacterLibraryRecord['format'] =
        ext === 'fbx' || ext === 'glb' || ext === 'gltf' || ext === 'vrm' ? ext : 'glb';

      const id = `libchar_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const rec: CharacterLibraryRecord = {
        id,
        name: loaded.name || file.name.replace(/\.[^/.]+$/, ''),
        createdAt: Date.now(),
        fileName: file.name,
        format,
        fileHash,
        buffer: buffer.slice(0),
        thumbnail: null,
        rigStatus,
        boneMapping,
      };
      await putCharacterRecord(rec);
      const { buffer: _b, ...meta } = rec;
      void _b;
      useLibraryStore.getState().upsertCharacter(meta);

      // Queue offscreen T/rest-pose thumbnail using a fresh clean parse (untouched rest pose)
      void (async () => {
        try {
          const restCopy = await loadModelFromBuffer(buffer.slice(0), file.name);
          const blob = await thumbnailStudio.renderCharacterThumbnail(restCopy.object);
          const updated = await patchCharacterMeta(id, { thumbnail: blob });
          if (updated) useLibraryStore.getState().upsertCharacter(updated);
        } catch {
          // Non-fatal thumbnail error
        }
      })();
      return id;
    } catch (err) {
      console.warn('[LibraryController] Could not save imported character to library:', err);
      return undefined;
    }
  }

  public async spawnLibraryCharacter(id: string, modeOverride?: 'add' | 'replace'): Promise<void> {
    const st = useStudioStore.getState();
    const ls = useLibraryStore.getState();
    const mode = modeOverride ?? ls.addMode;

    const rec = await getCharacterRecord(id);
    if (!rec) return;

    st.setLoadingMessage(`Loading ${rec.name}...`);
    try {
      const loaded = await loadModelFromBuffer(rec.buffer, rec.fileName);
      loaded.name = rec.name;
      this.spawnCharacterFn?.(loaded, mode, rec.name, rec.id);
      st.setStatusMessage(
        mode === 'replace' ? `Replaced active character with "${rec.name}"` : `Added "${rec.name}" to scene`
      );
    } catch (err) {
      st.setErrorMessage(
        err instanceof Error ? `Failed to load "${rec.name}": ${err.message}` : `Failed to load "${rec.name}".`
      );
    } finally {
      st.setLoadingMessage(null);
    }
  }

  // --- Body Poses ---

  public suggestNextPoseName(kind: 'body' | 'hand'): string {
    const items =
      kind === 'body' ? useLibraryStore.getState().bodyPoses : useLibraryStore.getState().handPoses;
    const prefix = kind === 'body' ? 'Pose' : 'Hand Pose';
    const re = new RegExp(`^${prefix}\\s+(\\d+)$`, 'i');
    let maxNum = 0;
    for (const item of items) {
      const m = re.exec(item.name.trim());
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
    return `${prefix} ${String(maxNum + 1).padStart(3, '0')}`;
  }

  public async saveBodyPose(name: string, includeHands?: boolean, folderId?: string | null): Promise<void> {
    const active = this.getActiveRuntime();
    const st = useStudioStore.getState();
    if (!active) {
      st.setStatusMessage('Add a character first to save a pose.');
      return;
    }
    const char = st.characters.find((c) => c.id === active.charId);
    if (!char) return;

    const ls = useLibraryStore.getState();
    const useIncludeHands = includeHands ?? ls.includeHands;
    const cleanName = name.trim() || this.suggestNextPoseName('body');
    const pose = serializeCharacterPose(active.rt, char, cleanName, {
      includeHands: useIncludeHands,
    });

    const id = `pose_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const rec: BodyPoseRecord = {
      id,
      name: cleanName,
      createdAt: Date.now(),
      pose,
      thumbnail: null,
      includeHands: useIncludeHands,
      folderId: folderId ?? null,
    };

    // Optimistic UI update with instant skeleton placeholder
    ls.upsertBodyPose(rec);
    st.setStatusMessage(`Saved pose "${cleanName}"`);
    await putBodyPose(rec);

    // Queue offscreen thumbnail render (independent of user lights, camera, fisheye, render mode)
    const blob = await thumbnailStudio.renderBodyPoseThumbnail(active.rt);
    const updated = await patchBodyPose(id, { thumbnail: blob });
    if (updated) useLibraryStore.getState().upsertBodyPose(updated);
  }

  public async overwriteBodyPose(id: string): Promise<void> {
    const active = this.getActiveRuntime();
    const st = useStudioStore.getState();
    const ls = useLibraryStore.getState();
    const existing = ls.bodyPoses.find((p) => p.id === id);
    if (!active || !existing) return;
    const char = st.characters.find((c) => c.id === active.charId);
    if (!char) return;

    const prevSnapshot: BodyPoseRecord = { ...existing };
    const useIncludeHands = existing.includeHands ?? ls.includeHands;
    const nextPose = serializeCharacterPose(active.rt, char, existing.name, {
      includeHands: useIncludeHands,
    });
    const nextRec: BodyPoseRecord = {
      ...existing,
      pose: nextPose,
      createdAt: Date.now(),
    };
    ls.upsertBodyPose(nextRec);
    await putBodyPose(nextRec);

    ls.showUndoToast(`Overwrote "${existing.name}"`, () => {
      void (async () => {
        await putBodyPose(prevSnapshot);
        useLibraryStore.getState().upsertBodyPose(prevSnapshot);
      })();
    });

    const blob = await thumbnailStudio.renderBodyPoseThumbnail(active.rt);
    const updated = await patchBodyPose(id, { thumbnail: blob });
    if (updated) useLibraryStore.getState().upsertBodyPose(updated);
  }

  public applyBodyPose(
    id: string,
    opts?: { mirrored?: boolean; strength?: number }
  ): void {
    const active = this.getActiveRuntime();
    const st = useStudioStore.getState();
    const ls = useLibraryStore.getState();
    const rec = ls.bodyPoses.find((p) => p.id === id);
    if (!active || !rec) return;
    const char = st.characters.find((c) => c.id === active.charId);
    if (!char) return;

    const mirrored = opts?.mirrored ?? ls.applyMirrored;
    const strength = THREE.MathUtils.clamp(opts?.strength ?? ls.poseStrength, 0, 1);
    const includeHands = rec.includeHands ?? false;

    st.pushHistory(`Apply pose ${rec.name}`);
    this.animateBlendPose(active.charId, active.rt, rec.pose, {
      mirrored,
      strength,
      includeHands,
      durationMs: 150,
    });
    st.setStatusMessage(
      `Applied "${rec.name}"${mirrored ? ' (mirrored)' : ''}${strength < 0.99 ? ` (${Math.round(strength * 100)}%)` : ''}`
    );
  }

  private animateBlendPose(
    charId: string,
    rt: CharacterRuntime,
    pose: PoseJSONV1,
    opts: { mirrored: boolean; strength: number; includeHands: boolean; durationMs: number }
  ): void {
    if (this.blendRaf) {
      cancelAnimationFrame(this.blendRaf);
      this.blendRaf = 0;
    }

    // 1. Snapshot live start transforms
    const startQuats = new Map<string, THREE.Quaternion>();
    for (const [name, bone] of rt.bonesByName) {
      startQuats.set(name, bone.quaternion.clone());
    }
    const hipsBone = rt.humanoidRig.getBone('Hips');
    const startHipsPos = hipsBone ? hipsBone.position.clone() : null;

    // 2. Compute target transforms (already factoring in user strength + mirror) without visual flash
    applyPoseJSONToRuntime(rt, pose, {
      mirrored: opts.mirrored,
      strength: opts.strength,
      includeHands: opts.includeHands,
    });
    const targetQuats = new Map<string, THREE.Quaternion>();
    for (const [name, bone] of rt.bonesByName) {
      targetQuats.set(name, bone.quaternion.clone());
    }
    const targetHipsPos = hipsBone ? hipsBone.position.clone() : null;

    // Restore start immediately so rAF smoothly interpolates from start -> target over 150ms
    for (const [name, q] of startQuats) {
      rt.bonesByName.get(name)?.quaternion.copy(q);
    }
    if (hipsBone && startHipsPos) hipsBone.position.copy(startHipsPos);
    rt.rootGroup.updateMatrixWorld(true);

    const sm = this.getSceneManager();
    const startTime = performance.now();

    const step = (now: number) => {
      const rawT = Math.min(1, (now - startTime) / Math.max(1, opts.durationMs));
      // Smooth ease-out cubic
      const eased = 1 - Math.pow(1 - rawT, 3);

      for (const [name, tq] of targetQuats) {
        const sq = startQuats.get(name);
        const bone = rt.bonesByName.get(name);
        if (sq && bone) {
          bone.quaternion.copy(sq).slerp(tq, eased);
        }
      }
      if (hipsBone && startHipsPos && targetHipsPos) {
        hipsBone.position.lerpVectors(startHipsPos, targetHipsPos, eased);
      }
      rt.rootGroup.updateMatrixWorld(true);
      rt.boundsDirty = true;
      sm?.syncHandlesForRuntime(rt);
      sm?.markShadowDirty();
      sm?.requestRender();

      if (rawT < 1) {
        this.blendRaf = requestAnimationFrame(step);
      } else {
        this.blendRaf = 0;
        const st = useStudioStore.getState();
        const curChar = st.characters.find((c) => c.id === charId);
        if (!curChar) return;
        const snap = snapshotBoneTransforms(rt);
        const targets = captureIKTargetsFromSkeleton(rt);
        const effRots = captureEffectorRotationsFromSkeleton(rt);
        st.updateCharacter(charId, {
          proportions: pose.proportions ?? curChar.proportions,
          hands: opts.includeHands && pose.hands ? pose.hands : curChar.hands,
          boneRotations: snap.boneRotations,
          hipsPosition: snap.hipsPosition,
          ik: {
            ...curChar.ik,
            targets,
            effectorRotations: effRots,
          },
        });
        if (curChar.ik.enabled) {
          const updatedChar = useStudioStore.getState().characters.find((c) => c.id === charId);
          if (updatedChar) solveCharacterIK(rt, updatedChar, st.anatomicalLimits);
        }
        sm?.syncAllCharactersState();
      }
    };

    this.blendRaf = requestAnimationFrame(step);
  }

  // --- Hand Poses ---

  public detectSelectedHandSide(): HandSide {
    const sel = useStudioStore.getState().selection;
    if (sel?.kind === 'bone') {
      if (/^left/i.test(sel.boneName) || /LeftHand/i.test(sel.boneName)) return 'left';
      if (/^right/i.test(sel.boneName) || /RightHand/i.test(sel.boneName)) return 'right';
    }
    if (sel?.kind === 'ik') {
      if (sel.targetKey === 'leftHand') return 'left';
      if (sel.targetKey === 'rightHand') return 'right';
    }
    return useLibraryStore.getState().saveHandSide || 'right';
  }

  public async saveHandPose(
    name: string,
    side: HandSide,
    folderId?: string | null
  ): Promise<void> {
    const active = this.getActiveRuntime();
    const st = useStudioStore.getState();
    if (!active) {
      st.setStatusMessage('Add a character first to save a hand pose.');
      return;
    }
    const char = st.characters.find((c) => c.id === active.charId);
    if (!char) return;

    const cleanName = name.trim() || this.suggestNextPoseName('hand');
    const fingerBones = serializeHandBoneDeltas(active.rt, side);
    const id = `hand_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const rec: HandPoseRecord = {
      id,
      name: cleanName,
      createdAt: Date.now(),
      side,
      handState: JSON.parse(JSON.stringify(char.hands[side])),
      fingerBones,
      thumbnail: null,
      folderId: folderId ?? null,
    };

    useLibraryStore.getState().upsertHandPose(rec);
    st.setStatusMessage(`Saved hand pose "${cleanName}" (${side === 'left' ? 'L' : 'R'})`);
    await putHandPose(rec);

    const blob = await thumbnailStudio.renderHandPoseThumbnail(active.rt, side);
    const updated = await patchHandPose(id, { thumbnail: blob });
    if (updated) useLibraryStore.getState().upsertHandPose(updated);
  }

  public applyHandPose(
    id: string,
    opts?: { targetSide?: HandSide; applyToBoth?: boolean; mirrored?: boolean }
  ): void {
    const active = this.getActiveRuntime();
    const st = useStudioStore.getState();
    const ls = useLibraryStore.getState();
    const rec = ls.handPoses.find((h) => h.id === id);
    if (!active || !rec) return;
    const char = st.characters.find((c) => c.id === active.charId);
    if (!char) return;

    const sourceSide: HandSide = rec.side === 'left' ? 'left' : 'right';
    const baseSide: HandSide = opts?.targetSide ?? this.detectSelectedHandSide();
    const applyBoth = opts?.applyToBoth ?? ls.applyToBothHands;
    const mirrored = opts?.mirrored ?? ls.handMirrorOnApply;
    const sides: HandSide[] = applyBoth ? ['left', 'right'] : [baseSide];

    st.pushHistory(`Apply hand pose ${rec.name}`);

    const startQuats = new Map<string, THREE.Quaternion>();
    for (const [name, bone] of active.rt.bonesByName) {
      startQuats.set(name, bone.quaternion.clone());
    }

    const nextHands = { ...char.hands };
    for (const dstSide of sides) {
      const effectiveSource: HandSide = mirrored
        ? dstSide === 'left'
          ? 'right'
          : 'left'
        : sourceSide;
      if (rec.fingerBones && Object.keys(rec.fingerBones).length > 0) {
        applyHandBoneDeltas(active.rt, effectiveSource, dstSide, rec.fingerBones, 1);
      } else {
        applyHandPoseToSkeleton(active.rt, dstSide, rec.handState);
      }
      nextHands[dstSide] = JSON.parse(JSON.stringify(rec.handState));
    }

    const targetQuats = new Map<string, THREE.Quaternion>();
    for (const [name, bone] of active.rt.bonesByName) {
      targetQuats.set(name, bone.quaternion.clone());
    }

    // Smooth 150ms finger blend
    for (const [name, q] of startQuats) {
      active.rt.bonesByName.get(name)?.quaternion.copy(q);
    }
    const sm = this.getSceneManager();
    const startTime = performance.now();
    const step = (now: number) => {
      const rawT = Math.min(1, (now - startTime) / 150);
      const eased = 1 - Math.pow(1 - rawT, 3);
      for (const [name, tq] of targetQuats) {
        const sq = startQuats.get(name);
        const bone = active.rt.bonesByName.get(name);
        if (sq && bone) bone.quaternion.copy(sq).slerp(tq, eased);
      }
      active.rt.rootGroup.updateMatrixWorld(true);
      active.rt.boundsDirty = true;
      sm?.syncHandlesForRuntime(active.rt);
      sm?.markShadowDirty();
      sm?.requestRender();

      if (rawT < 1) {
        requestAnimationFrame(step);
      } else {
        const snap = snapshotBoneTransforms(active.rt);
        st.updateCharacter(active.charId, {
          hands: nextHands,
          boneRotations: snap.boneRotations,
          hipsPosition: snap.hipsPosition,
        });
      }
    };
    requestAnimationFrame(step);

    st.setStatusMessage(
      `Applied "${rec.name}" to ${applyBoth ? 'both hands' : baseSide === 'left' ? 'Left hand' : 'Right hand'}`
    );
  }

  // --- Shared Organization: Rename / Delete+Undo / Duplicate / Favorite / Folders / Reorder ---

  public async renameItem(kind: LibraryKind, id: string, nextName: string): Promise<void> {
    const clean = nextName.trim();
    if (!clean) return;
    const ls = useLibraryStore.getState();

    if (kind === 'characters') {
      const prev = ls.characters.find((c) => c.id === id);
      if (!prev || prev.name === clean) return;
      const updated = await patchCharacterMeta(id, { name: clean });
      if (updated) ls.upsertCharacter(updated);
      ls.showUndoToast(`Renamed to "${clean}"`, () => {
        void patchCharacterMeta(id, { name: prev.name }).then((r) => r && useLibraryStore.getState().upsertCharacter(r));
      });
    } else if (kind === 'bodyPoses') {
      const prev = ls.bodyPoses.find((p) => p.id === id);
      if (!prev || prev.name === clean) return;
      const updated = await patchBodyPose(id, { name: clean });
      if (updated) ls.upsertBodyPose(updated);
      ls.showUndoToast(`Renamed to "${clean}"`, () => {
        void patchBodyPose(id, { name: prev.name }).then((r) => r && useLibraryStore.getState().upsertBodyPose(r));
      });
    } else {
      const prev = ls.handPoses.find((h) => h.id === id);
      if (!prev || prev.name === clean) return;
      const updated = await patchHandPose(id, { name: clean });
      if (updated) ls.upsertHandPose(updated);
      ls.showUndoToast(`Renamed to "${clean}"`, () => {
        void patchHandPose(id, { name: prev.name }).then((r) => r && useLibraryStore.getState().upsertHandPose(r));
      });
    }
  }

  public async deleteItems(kind: LibraryKind, ids: string[]): Promise<void> {
    const ls = useLibraryStore.getState();
    if (ids.length === 0) return;

    if (kind === 'characters') {
      const deletable = ids.filter((id) => !ls.characters.find((c) => c.id === id)?.isDefault);
      if (deletable.length === 0) {
        useStudioStore.getState().setStatusMessage('Default X Bot cannot be deleted.');
        return;
      }
      const backup: CharacterLibraryRecord[] = [];
      for (const id of deletable) {
        const rec = await getCharacterRecord(id);
        if (rec) backup.push(rec);
        await deleteCharacterRecord(id);
      }
      ls.removeCharacters(deletable);
      ls.showUndoToast(
        deletable.length === 1 ? `Deleted "${backup[0]?.name ?? 'character'}"` : `Deleted ${deletable.length} characters`,
        () => {
          void (async () => {
            for (const r of backup) {
              await putCharacterRecord(r);
              const { buffer: _b, ...meta } = r;
              void _b;
              useLibraryStore.getState().upsertCharacter(meta);
            }
          })();
        }
      );
    } else if (kind === 'bodyPoses') {
      const backup = ls.bodyPoses.filter((p) => ids.includes(p.id));
      for (const id of ids) await deleteBodyPose(id);
      ls.removeBodyPoses(ids);
      ls.showUndoToast(
        ids.length === 1 ? `Deleted "${backup[0]?.name ?? 'pose'}"` : `Deleted ${ids.length} poses`,
        () => {
          void (async () => {
            for (const r of backup) {
              await putBodyPose(r);
              useLibraryStore.getState().upsertBodyPose(r);
            }
          })();
        }
      );
    } else {
      const deletable = ids.filter((id) => !ls.handPoses.find((h) => h.id === id)?.isPreset);
      if (deletable.length === 0) {
        useStudioStore.getState().setStatusMessage('Built-in hand presets cannot be deleted.');
        return;
      }
      const backup = ls.handPoses.filter((h) => deletable.includes(h.id));
      for (const id of deletable) await deleteHandPose(id);
      ls.removeHandPoses(deletable);
      ls.showUndoToast(
        deletable.length === 1 ? `Deleted "${backup[0]?.name ?? 'hand pose'}"` : `Deleted ${deletable.length} hand poses`,
        () => {
          void (async () => {
            for (const r of backup) {
              await putHandPose(r);
              useLibraryStore.getState().upsertHandPose(r);
            }
          })();
        }
      );
    }
  }

  public async duplicateItem(kind: LibraryKind, id: string): Promise<void> {
    const ls = useLibraryStore.getState();
    const now = Date.now();

    if (kind === 'characters') {
      const rec = await getCharacterRecord(id);
      if (!rec) return;
      const newId = `libchar_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const copy: CharacterLibraryRecord = {
        ...rec,
        id: newId,
        name: `${rec.name} Copy`,
        createdAt: now,
        isDefault: false,
        fileHash: `${rec.fileHash}_copy_${now.toString(36)}`,
        buffer: rec.buffer.slice(0),
      };
      await putCharacterRecord(copy);
      const { buffer: _b, ...meta } = copy;
      void _b;
      ls.upsertCharacter(meta);
    } else if (kind === 'bodyPoses') {
      const rec = ls.bodyPoses.find((p) => p.id === id);
      if (!rec) return;
      const copy: BodyPoseRecord = {
        ...rec,
        id: `pose_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: `${rec.name} Copy`,
        createdAt: now,
        pose: JSON.parse(JSON.stringify(rec.pose)),
      };
      await putBodyPose(copy);
      ls.upsertBodyPose(copy);
    } else {
      const rec = ls.handPoses.find((h) => h.id === id);
      if (!rec) return;
      const copy: HandPoseRecord = {
        ...rec,
        id: `hand_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: `${rec.name} Copy`,
        createdAt: now,
        isPreset: false,
        presetKey: undefined,
        handState: JSON.parse(JSON.stringify(rec.handState)),
        fingerBones: rec.fingerBones ? JSON.parse(JSON.stringify(rec.fingerBones)) : undefined,
      };
      await putHandPose(copy);
      ls.upsertHandPose(copy);
    }
  }

  public async toggleFavorite(kind: LibraryKind, id: string): Promise<void> {
    const ls = useLibraryStore.getState();
    if (kind === 'characters') {
      const rec = ls.characters.find((c) => c.id === id);
      if (!rec) return;
      const updated = await patchCharacterMeta(id, { favorite: !rec.favorite });
      if (updated) ls.upsertCharacter(updated);
    } else if (kind === 'bodyPoses') {
      const rec = ls.bodyPoses.find((p) => p.id === id);
      if (!rec) return;
      const updated = await patchBodyPose(id, { favorite: !rec.favorite });
      if (updated) ls.upsertBodyPose(updated);
    } else {
      const rec = ls.handPoses.find((h) => h.id === id);
      if (!rec) return;
      const updated = await patchHandPose(id, { favorite: !rec.favorite });
      if (updated) ls.upsertHandPose(updated);
    }
  }

  public async createFolder(library: LibraryKind, name: string): Promise<void> {
    const clean = name.trim();
    if (!clean) return;
    const ls = useLibraryStore.getState();
    const folder: LibraryFolderRecord = {
      id: `fld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      library,
      name: clean,
      order: ls.folders.filter((f) => f.library === library).length,
    };
    await putFolder(folder);
    ls.upsertFolder(folder);
  }

  public async deleteFolder(id: string): Promise<void> {
    const ls = useLibraryStore.getState();
    await dbDeleteFolder(id);
    for (const c of ls.characters.filter((x) => x.folderId === id)) {
      await patchCharacterMeta(c.id, { folderId: null });
    }
    for (const p of ls.bodyPoses.filter((x) => x.folderId === id)) {
      await patchBodyPose(p.id, { folderId: null });
    }
    for (const h of ls.handPoses.filter((x) => x.folderId === id)) {
      await patchHandPose(h.id, { folderId: null });
    }
    ls.removeFolder(id);
  }

  public async moveItemToFolder(
    kind: LibraryKind,
    id: string,
    folderId: string | null
  ): Promise<void> {
    const ls = useLibraryStore.getState();
    if (kind === 'characters') {
      const updated = await patchCharacterMeta(id, { folderId });
      if (updated) ls.upsertCharacter(updated);
    } else if (kind === 'bodyPoses') {
      const updated = await patchBodyPose(id, { folderId });
      if (updated) ls.upsertBodyPose(updated);
    } else {
      const updated = await patchHandPose(id, { folderId });
      if (updated) ls.upsertHandPose(updated);
    }
  }

  public async reorderItems(kind: LibraryKind, orderedIds: string[]): Promise<void> {
    const ls = useLibraryStore.getState();
    for (let i = 0; i < orderedIds.length; i++) {
      const id = orderedIds[i];
      if (kind === 'characters') {
        const updated = await patchCharacterMeta(id, { order: i });
        if (updated) ls.upsertCharacter(updated);
      } else if (kind === 'bodyPoses') {
        const updated = await patchBodyPose(id, { order: i });
        if (updated) ls.upsertBodyPose(updated);
      } else {
        const updated = await patchHandPose(id, { order: i });
        if (updated) ls.upsertHandPose(updated);
      }
    }
  }

  // --- Thumbnail Regeneration ---

  public async regenerateThumbnail(kind: LibraryKind, id: string): Promise<void> {
    if (kind === 'characters') {
      const rec = await getCharacterRecord(id);
      if (!rec) return;
      try {
        const fresh = await loadModelFromBuffer(rec.buffer.slice(0), rec.fileName);
        const blob = await thumbnailStudio.renderCharacterThumbnail(fresh.object);
        const updated = await patchCharacterMeta(id, { thumbnail: blob });
        if (updated) useLibraryStore.getState().upsertCharacter(updated);
      } catch (err) {
        console.warn('[LibraryController] Character thumb regen failed:', err);
      }
    } else if (kind === 'bodyPoses') {
      const active = this.getActiveRuntime();
      const rec = useLibraryStore.getState().bodyPoses.find((p) => p.id === id);
      if (!active || !rec) return;
      const rt = active.rt;
      const blob = await thumbnailStudio.renderBodyPoseThumbnail(rt, (clone) => {
        // Apply saved pose deltas directly on cloned bones so live character stays untouched
        const cloneBones = new Map<string, THREE.Bone>();
        clone.traverse((o) => {
          if ((o as THREE.Bone).isBone) cloneBones.set(o.name, o as THREE.Bone);
        });
        const qChar = new THREE.Quaternion();
        const qTmp = new THREE.Quaternion();
        for (const [slot, qArr] of Object.entries(rec.pose.bones)) {
          const liveBone = rt.humanoidRig.getBone(slot);
          if (!liveBone) continue;
          const rest = rt.humanoidRig.restPose.get(liveBone.name);
          const cb = cloneBones.get(liveBone.name);
          if (!rest || !cb) continue;
          qChar.set(qArr[0], qArr[1], qArr[2], qArr[3]).normalize();
          const localDelta = qTmp
            .copy(rest.worldQuaternion)
            .invert()
            .multiply(qChar)
            .multiply(rest.worldQuaternion);
          cb.quaternion.copy(rest.localQuaternion).multiply(localDelta).normalize();
        }
        clone.updateMatrixWorld(true);
      });
      const updated = await patchBodyPose(id, { thumbnail: blob });
      if (updated) useLibraryStore.getState().upsertBodyPose(updated);
    } else {
      const active = this.getActiveRuntime();
      const rec = useLibraryStore.getState().handPoses.find((h) => h.id === id);
      if (!active || !rec) return;
      const side: HandSide = rec.side === 'left' ? 'left' : 'right';
      const blob = await thumbnailStudio.renderHandPoseThumbnail(active.rt, side, rec.handState);
      const updated = await patchHandPose(id, { thumbnail: blob });
      if (updated) useLibraryStore.getState().upsertHandPose(updated);
    }
  }

  public async regenerateAllThumbnails(): Promise<void> {
    const ls = useLibraryStore.getState();
    for (const c of ls.characters) {
      void this.regenerateThumbnail('characters', c.id);
    }
    for (const p of ls.bodyPoses) {
      void this.regenerateThumbnail('bodyPoses', p.id);
    }
    for (const h of ls.handPoses) {
      void this.regenerateThumbnail('handPoses', h.id);
    }
    useStudioStore.getState().setStatusMessage('Regenerating all library thumbnails...');
  }

  // --- Full Library Export / Import ---

  public async exportBackup(): Promise<void> {
    const st = useStudioStore.getState();
    st.setStatusMessage('Preparing library backup...');
    try {
      const backup = await exportLibraryToBackup();
      downloadJSON(backup, `figurestudio_library_${new Date().toISOString().slice(0, 10)}.json`);
      st.setStatusMessage('Library backup exported.');
    } catch (err) {
      st.setErrorMessage(err instanceof Error ? err.message : 'Failed to export library.');
    }
  }

  public async importBackupFile(file: File): Promise<void> {
    const st = useStudioStore.getState();
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as LibraryBackupJSONV1;
      const counts = await importLibraryFromBackup(parsed);
      const [characters, bodyPoses, handPoses, folders] = await Promise.all([
        listCharacterMetas(),
        listBodyPoses(),
        listHandPoses(),
        listFolders(),
      ]);
      useLibraryStore.getState().setAllData({ characters, bodyPoses, handPoses, folders });
      st.setStatusMessage(
        `Imported ${counts.characters} character(s), ${counts.bodyPoses} body pose(s), ${counts.handPoses} hand pose(s).`
      );
      this.queueMissingThumbnails();
    } catch (err) {
      st.setErrorMessage(err instanceof Error ? err.message : 'Failed to import library backup.');
    }
  }
}

export const libraryController = new LibraryController();
