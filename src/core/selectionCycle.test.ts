import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSyntheticMixamoXBotRuntime } from './rigDiagnostics';
import { buildBoneParentCycle, resolveRepeatTapBone } from './selectionCycle';

describe('selectionCycle', () => {
  it('cycles forearm -> upper arm -> shoulder -> wraps back to forearm on repeat taps', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const chain = buildBoneParentCycle(
      'mixamorigLeftForeArm',
      runtime.humanoidRig,
      runtime.bonesByName
    );
    assert.deepEqual(chain, [
      'mixamorigLeftForeArm',
      'mixamorigLeftArm',
      'mixamorigLeftShoulder',
    ]);

    const tap2 = resolveRepeatTapBone({
      pickedBoneName: 'mixamorigLeftForeArm',
      currentSelectedBoneName: 'mixamorigLeftForeArm',
      sameSpot: true,
      humanoidRig: runtime.humanoidRig,
      bonesByName: runtime.bonesByName,
    });
    assert.equal(tap2, 'mixamorigLeftArm');

    const tap3 = resolveRepeatTapBone({
      pickedBoneName: 'mixamorigLeftForeArm',
      currentSelectedBoneName: tap2,
      sameSpot: true,
      humanoidRig: runtime.humanoidRig,
      bonesByName: runtime.bonesByName,
    });
    assert.equal(tap3, 'mixamorigLeftShoulder');

    const tap4 = resolveRepeatTapBone({
      pickedBoneName: 'mixamorigLeftForeArm',
      currentSelectedBoneName: tap3,
      sameSpot: true,
      humanoidRig: runtime.humanoidRig,
      bonesByName: runtime.bonesByName,
    });
    assert.equal(tap4, 'mixamorigLeftForeArm');
  });

  it('cycles shin -> thigh -> hips and hand -> forearm -> upper arm -> shoulder', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();

    assert.deepEqual(
      buildBoneParentCycle('mixamorigLeftLeg', runtime.humanoidRig, runtime.bonesByName),
      ['mixamorigLeftLeg', 'mixamorigLeftUpLeg', 'mixamorigHips']
    );

    assert.deepEqual(
      buildBoneParentCycle('mixamorigRightHand', runtime.humanoidRig, runtime.bonesByName),
      [
        'mixamorigRightHand',
        'mixamorigRightForeArm',
        'mixamorigRightArm',
        'mixamorigRightShoulder',
      ]
    );
  });

  it('appends behind-mesh candidates after the parent chain without duplicates', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();

    const afterShoulder = resolveRepeatTapBone({
      pickedBoneName: 'mixamorigLeftForeArm',
      currentSelectedBoneName: 'mixamorigLeftShoulder',
      sameSpot: true,
      behindBoneNames: ['mixamorigLeftArm', 'mixamorigSpine2'],
      humanoidRig: runtime.humanoidRig,
      bonesByName: runtime.bonesByName,
    });
    assert.equal(afterShoulder, 'mixamorigSpine2');

    const wrapBack = resolveRepeatTapBone({
      pickedBoneName: 'mixamorigLeftForeArm',
      currentSelectedBoneName: 'mixamorigSpine2',
      sameSpot: true,
      behindBoneNames: ['mixamorigLeftArm', 'mixamorigSpine2'],
      humanoidRig: runtime.humanoidRig,
      bonesByName: runtime.bonesByName,
    });
    assert.equal(wrapBack, 'mixamorigLeftForeArm');
  });

  it('resets immediately to the frontmost bone when tapping a new spot', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const picked = resolveRepeatTapBone({
      pickedBoneName: 'mixamorigRightForeArm',
      currentSelectedBoneName: 'mixamorigLeftArm',
      sameSpot: false,
      humanoidRig: runtime.humanoidRig,
      bonesByName: runtime.bonesByName,
    });
    assert.equal(picked, 'mixamorigRightForeArm');
  });

  it('climbs finger phalanges cleanly toward the hand', async () => {
    const THREE = await import('three');
    const hand = new THREE.Bone();
    hand.name = 'mixamorigLeftHand';
    const i1 = new THREE.Bone();
    i1.name = 'mixamorigLeftHandIndex1';
    const i2 = new THREE.Bone();
    i2.name = 'mixamorigLeftHandIndex2';
    const i3 = new THREE.Bone();
    i3.name = 'mixamorigLeftHandIndex3';
    hand.add(i1);
    i1.add(i2);
    i2.add(i3);

    const bonesByName = new Map([
      [hand.name, hand],
      [i1.name, i1],
      [i2.name, i2],
      [i3.name, i3],
    ]);
    const boneToSlot = new Map([
      [hand.name, 'LeftHand'],
      [i1.name, 'LeftHandIndex1'],
      [i2.name, 'LeftHandIndex2'],
      [i3.name, 'LeftHandIndex3'],
    ]);
    const rig = {
      boneToSlot,
      getBone: (slot: string) =>
        [...bonesByName.values()].find((b) => boneToSlot.get(b.name) === slot),
    };

    const fingerChain = buildBoneParentCycle(i3.name, rig, bonesByName);
    assert.deepEqual(fingerChain, [
      'mixamorigLeftHandIndex3',
      'mixamorigLeftHandIndex2',
      'mixamorigLeftHandIndex1',
      'mixamorigLeftHand',
      // Stops here in isolated hand fixture (no LeftForeArm parent)
    ]);
  });
});
