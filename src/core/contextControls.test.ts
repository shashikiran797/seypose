import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampToolbarPosition,
  isPartLocked,
  isPartPinned,
  listPinnedJointKeys,
  resolveContextControlMeta,
} from './contextControls';
import { createSyntheticMixamoXBotRuntime } from './rigDiagnostics';
import { useStudioStore } from '../store/useStudioStore';

describe('contextControls metadata & state helpers', () => {
  it('resolves limb, hand, head, torso, clavicle, and root selections accurately', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const leftForeArmName = runtime.humanoidRig!.slots.LeftForeArm.name;
    const leftHandName = runtime.humanoidRig!.slots.LeftHand.name;
    const headName = runtime.humanoidRig!.slots.Head.name;
    const hipsName = runtime.humanoidRig!.slots.Hips.name;
    const shoulderName = runtime.humanoidRig!.slots.RightShoulder.name;

    const forearm = resolveContextControlMeta(
      { kind: 'bone', characterId: 'c1', boneName: leftForeArmName },
      runtime
    );
    assert.ok(forearm);
    assert.equal(forearm.label, 'Left Forearm');
    assert.equal(forearm.pinKey, 'leftHand');
    assert.equal(forearm.canPin, true);
    assert.equal(forearm.canTwist, true);
    assert.equal(forearm.canPole, true);
    assert.equal(forearm.canRotate, true);
    assert.equal(forearm.canMirror, true);
    assert.equal(forearm.canLock, true);
    assert.equal(forearm.canHandPresets, false);

    const hand = resolveContextControlMeta(
      { kind: 'bone', characterId: 'c1', boneName: leftHandName },
      runtime
    );
    assert.ok(hand);
    assert.equal(hand.canHandPresets, true);
    assert.equal(hand.canPole, false);

    const head = resolveContextControlMeta(
      { kind: 'bone', characterId: 'c1', boneName: headName },
      runtime
    );
    assert.ok(head);
    assert.equal(head.canLookAt, true);
    assert.equal(head.pinKey, 'head');

    const hips = resolveContextControlMeta(
      { kind: 'bone', characterId: 'c1', boneName: hipsName },
      runtime
    );
    assert.ok(hips);
    assert.equal(hips.label, 'Pelvis');
    assert.equal(hips.canRootActions, true);

    const shoulder = resolveContextControlMeta(
      { kind: 'bone', characterId: 'c1', boneName: shoulderName },
      runtime
    );
    assert.ok(shoulder);
    assert.equal(shoulder.category, 'clavicle');
    assert.equal(shoulder.canMirror, true);

    const root = resolveContextControlMeta({ kind: 'characterRoot', characterId: 'c1' }, runtime);
    assert.ok(root);
    assert.equal(root.category, 'root');
    assert.equal(root.canRootActions, true);
    assert.equal(root.canPin, false);
  });

  it('tracks pins and part locks via useStudioStore actions', () => {
    const { charData } = createSyntheticMixamoXBotRuntime();
    useStudioStore.setState({
      characters: [
        {
          ...charData,
          id: 'ctx-test-1',
          ik: {
            ...charData.ik,
            pinned: { leftHand: false, rightHand: false, leftFoot: false, rightFoot: false },
            pinnedJoints: [],
          },
        },
      ],
    });

    const st = useStudioStore.getState();
    st.toggleAutoposePin('ctx-test-1', 'leftHand');
    st.toggleAutoposePin('ctx-test-1', 'head');
    st.toggleCharacterPartLock('ctx-test-1', 'mixamorig:LeftForeArm');

    const updated = useStudioStore.getState().characters.find((c) => c.id === 'ctx-test-1');
    assert.equal(isPartPinned(updated, 'leftHand'), true);
    assert.equal(isPartPinned(updated, 'head'), true);
    assert.equal(isPartPinned(updated, 'rightHand'), false);
    assert.deepEqual(listPinnedJointKeys(updated).sort(), ['head', 'leftHand']);
    assert.equal(isPartLocked(updated, 'mixamorig:LeftForeArm'), true);
    assert.equal(isPartLocked(updated, 'mixamorig:RightForeArm'), false);

    st.toggleCharacterPartLock('ctx-test-1', 'mixamorig:LeftForeArm');
    const unlocked = useStudioStore.getState().characters.find((c) => c.id === 'ctx-test-1');
    assert.equal(isPartLocked(unlocked, 'mixamorig:LeftForeArm'), false);

    useStudioStore.setState({ characters: [] });
  });

  it('clamps floating toolbar coordinates cleanly inside viewport bounds', () => {
    const leftEdge = clampToolbarPosition(10, 300, 300, 48, 1280, 720);
    assert.equal(leftEdge.x, 162);

    const rightEdge = clampToolbarPosition(1270, 300, 300, 48, 1280, 720);
    assert.equal(rightEdge.x, 1118);

    const nearBottom = clampToolbarPosition(640, 700, 300, 48, 1280, 720, {
      bottomClearance: 68,
    });
    assert.ok(nearBottom.y + 48 <= 720 - 68);

    const nearTop = clampToolbarPosition(640, 10, 300, 48, 1280, 720, {
      topClearance: 56,
    });
    assert.equal(nearTop.y, 56);
  });
});
