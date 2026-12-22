import type { AutoposeSettings, AutoposeStiffnessPreset, CharacterData } from '../../core/types';

export interface AutoposeBalanceBadgeMeta {
  label: string;
  tone: 'balanced' | 'off_balance' | 'idle';
}

export function getAutoposeBalanceBadge(
  autoposeBalanced: boolean | null
): AutoposeBalanceBadgeMeta {
  if (autoposeBalanced === true) {
    return { label: 'Balanced', tone: 'balanced' };
  }
  if (autoposeBalanced === false) {
    return { label: 'Off Balance', tone: 'off_balance' };
  }
  return { label: 'Balance --', tone: 'idle' };
}

export function getAutoposeStiffnessLabel(preset: AutoposeStiffnessPreset): string {
  switch (preset) {
    case 'loose':
      return 'Loose';
    case 'natural':
      return 'Natural';
    case 'stiff':
      return 'Stiff';
    default:
      return 'Custom';
  }
}

export function countActiveAutoposeOverlays(
  settings: Pick<AutoposeSettings, 'balanceAssist' | 'showGhost'> & {
    reachRange?: boolean;
    showPinRings?: boolean;
  }
): number {
  let count = 0;
  if (settings.balanceAssist) count += 1;
  if (settings.showGhost) count += 1;
  if (settings.showPinRings) count += 1;
  return count;
}

export function countAutoposePins(char: CharacterData | undefined): number {
  if (!char) return 0;
  const set = new Set(char.ik.pinnedJoints ?? []);
  if (char.ik.pinned.leftHand) set.add('leftHand');
  if (char.ik.pinned.rightHand) set.add('rightHand');
  if (char.ik.pinned.leftFoot) set.add('leftFoot');
  if (char.ik.pinned.rightFoot) set.add('rightFoot');
  return set.size;
}

export function getAutoposePanelDefaultOpen(): Record<string, boolean> {
  return {
    autopose_solver: true,
    autopose_starters: true,
    autopose_constraints: true,
    autopose_overlays: false,
    autopose_tuning: false,
  };
}
