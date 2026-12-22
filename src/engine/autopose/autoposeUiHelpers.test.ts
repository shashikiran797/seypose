import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  countActiveAutoposeOverlays,
  countAutoposePins,
  getAutoposeBalanceBadge,
  getAutoposePanelDefaultOpen,
  getAutoposeStiffnessLabel,
} from './autoposeUiHelpers';
import { createSyntheticMixamoXBotRuntime } from '../../core/rigDiagnostics';

describe('autoposeUiHelpers', () => {
  it('formats balance badge states cleanly', () => {
    assert.deepEqual(getAutoposeBalanceBadge(true), { label: 'Balanced', tone: 'balanced' });
    assert.deepEqual(getAutoposeBalanceBadge(false), {
      label: 'Off Balance',
      tone: 'off_balance',
    });
    assert.deepEqual(getAutoposeBalanceBadge(null), { label: 'Balance --', tone: 'idle' });
  });

  it('formats stiffness preset labels including custom', () => {
    assert.equal(getAutoposeStiffnessLabel('loose'), 'Loose');
    assert.equal(getAutoposeStiffnessLabel('natural'), 'Natural');
    assert.equal(getAutoposeStiffnessLabel('stiff'), 'Stiff');
    assert.equal(getAutoposeStiffnessLabel('custom'), 'Custom');
  });

  it('counts active visual overlays accurately (ignoring removed reachRange)', () => {
    assert.equal(
      countActiveAutoposeOverlays({ reachRange: false, balanceAssist: false, showGhost: false }),
      0
    );
    assert.equal(
      countActiveAutoposeOverlays({ reachRange: true, balanceAssist: false, showGhost: true }),
      1
    );
    assert.equal(
      countActiveAutoposeOverlays({ reachRange: true, balanceAssist: true, showGhost: true }),
      2
    );
    assert.equal(
      countActiveAutoposeOverlays({
        reachRange: true,
        balanceAssist: true,
        showGhost: true,
        showPinRings: true,
      }),
      3
    );
  });

  it('deduplicates pinned joint keys across legacy flags and pinnedJoints', () => {
    const { charData } = createSyntheticMixamoXBotRuntime();
    charData.ik.pinned.leftFoot = true;
    charData.ik.pinned.rightFoot = true;
    charData.ik.pinnedJoints = ['leftFoot', 'head'];
    assert.equal(countAutoposePins(charData), 3);
    assert.equal(countAutoposePins(undefined), 0);
  });

  it('keeps primary Autopose sections open and advanced/overlay sections collapsed by default', () => {
    const defaults = getAutoposePanelDefaultOpen();
    assert.equal(defaults.autopose_solver, true);
    assert.equal(defaults.autopose_starters, true);
    assert.equal(defaults.autopose_constraints, true);
    assert.equal(defaults.autopose_overlays, false);
    assert.equal(defaults.autopose_tuning, false);
  });
});
