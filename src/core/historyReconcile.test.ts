import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shapeKeysForRestore, staleRuntimeIds } from './historyReconcile';

describe('history reconcile', () => {
  it('zeroes shape keys that the snapshot does not have', () => {
    assert.deepEqual(shapeKeysForRestore({ smile: 1 }, undefined), { smile: 0 });
    assert.deepEqual(shapeKeysForRestore({ smile: 1 }, { blink: 0.5 }), { smile: 0, blink: 0.5 });
  });

  it('drops runtimes that the snapshot does not contain', () => {
    assert.deepEqual(staleRuntimeIds(['a', 'b'], [{ id: 'a' }]), ['b']);
    assert.deepEqual(staleRuntimeIds(['a'], [{ id: 'a' }, { id: 'b' }]), []);
  });
});
