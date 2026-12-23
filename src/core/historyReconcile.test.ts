import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { staleRuntimeIds } from './historyReconcile';

describe('history reconcile', () => {
  it('drops runtimes that the snapshot does not contain', () => {
    assert.deepEqual(staleRuntimeIds(['a', 'b'], [{ id: 'a' }]), ['b']);
    assert.deepEqual(staleRuntimeIds(['a'], [{ id: 'a' }, { id: 'b' }]), []);
  });
});
