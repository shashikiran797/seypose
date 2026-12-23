// Pure helpers for bringing the 3D scene back in line with a history snapshot.

/** Runtimes that exist in the viewport but not in the snapshot. */
export function staleRuntimeIds(runtimeIds: string[], characters: { id: string }[]): string[] {
  const wanted = new Set(characters.map((c) => c.id));
  return runtimeIds.filter((id) => !wanted.has(id));
}
