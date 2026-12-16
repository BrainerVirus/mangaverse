/**
 * Merges caller-supplied label overrides over English defaults without letting
 * an explicit `undefined` clobber a default. With no overrides the defaults
 * object is returned as-is, so its identity stays stable across renders.
 */
export function withLabelDefaults<T extends object>(
  defaults: T,
  labels: Partial<T> | undefined,
): T {
  if (labels === undefined) return defaults;
  const copy: T = { ...defaults };
  for (const key in labels) {
    if (!Object.hasOwn(labels, key)) continue;
    const value = labels[key];
    if (value !== undefined) Object.assign(copy, { [key]: value });
  }
  return copy;
}
