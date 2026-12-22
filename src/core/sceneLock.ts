import type { SelectionTarget } from '../store/useStudioStore';
import type {
  CameraSettings,
  CharacterData,
  ReferenceImageSettings,
  SceneLightData,
  ScenePropInstance,
} from './types';

/**
 * Pure layer-lock helpers shared between SceneTreePanel and SceneManager.
 * Locking a parent character cascades to all of its children (handles, bones, and hand-attached props).
 */

export function isCharacterLocked(
  characterId: string,
  characters: ReadonlyArray<CharacterData>
): boolean {
  const char = characters.find((c) => c.id === characterId);
  return Boolean(char?.locked);
}

export function isPropLocked(
  prop: Pick<ScenePropInstance, 'locked' | 'attachment'>,
  characters: ReadonlyArray<CharacterData>
): boolean {
  if (prop.locked) return true;
  if (prop.attachment) {
    return isCharacterLocked(prop.attachment.characterId, characters);
  }
  return false;
}

export function isLightLocked(light: Pick<SceneLightData, 'locked'>): boolean {
  return Boolean(light.locked);
}

export function isRenderCameraLocked(camera: Pick<CameraSettings, 'renderCameraLocked'>): boolean {
  return Boolean(camera.renderCameraLocked);
}

export function isSelectionLocked(
  selection: SelectionTarget,
  state: {
    characters: ReadonlyArray<CharacterData>;
    props: ReadonlyArray<ScenePropInstance>;
    lights: ReadonlyArray<SceneLightData>;
    camera: Pick<CameraSettings, 'renderCameraLocked'>;
    referenceImage?: Pick<ReferenceImageSettings, 'locked'>;
  }
): boolean {
  if (!selection) return false;
  switch (selection.kind) {
    case 'bone':
    case 'ik':
    case 'palm':
    case 'fingerIK':
    case 'characterRoot':
      return isCharacterLocked(selection.characterId, state.characters);
    case 'prop': {
      const prop = state.props.find((p) => p.id === selection.propId);
      return prop ? isPropLocked(prop, state.characters) : false;
    }
    case 'light': {
      const light = state.lights.find((l) => l.id === selection.lightId);
      return light ? isLightLocked(light) : false;
    }
    case 'renderCamera':
      return isRenderCameraLocked(state.camera);
    case 'referencePlane':
      return Boolean(state.referenceImage?.locked);
    default:
      return false;
  }
}
