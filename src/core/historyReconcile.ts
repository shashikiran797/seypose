// Pure helpers for bringing the 3D scene back in line with a history snapshot.

/**
 * Morph weights to apply after undo/redo. A key that was set before the step but
 * is absent from the snapshot goes back to zero.
 */
export function shapeKeysForRestore(
  previous: Record<string, number> = {},
  restored: Record<string, number> = {}
): Record<string, number> {
  const zeroed = Object.fromEntries(Object.keys(previous).map((k) => [k, 0]));
  return { ...zeroed, ...restored };
}

/** Runtimes that exist in the viewport but not in the snapshot. */
export function staleRuntimeIds(runtimeIds: string[], characters: { id: string }[]): string[] {
  const wanted = new Set(characters.map((c) => c.id));
  return runtimeIds.filter((id) => !wanted.has(id));
}
