/**
 * Merges caller-supplied label overrides over English defaults without letting
 * an explicit `undefined` clobber a default.
 *
 * Labels objects and defaults are treated as immutable after they are passed
 * in; every package call site only reads label fields. The WeakMap cache keys
 * the merged result by the defaults and the caller's labels object identity,
 * so passing the same labels prop across renders returns the same merged
 * object and memoized rows stay memoized. With no overrides the defaults
 * object is returned as-is.
 *
 * This mirrors the reader seam's helper semantics in a package-local copy:
 * @app/reader and @app/extensions do not depend on each other, and both keep
 * their English defaults and zero Lingui dependency.
 */
const mergeCache = new WeakMap<object, WeakMap<object, object>>();

export function withLabelDefaults<T extends object>(
  defaults: T,
  labels: { readonly [K in keyof T]?: T[K] | undefined } | undefined,
): T {
  if (labels === undefined) return defaults;
  let byLabels = mergeCache.get(defaults);
  const cached = byLabels?.get(labels);
  if (cached !== undefined) return cached as T;
  const copy: T = { ...defaults };
  for (const key in labels) {
    if (!Object.hasOwn(labels, key)) continue;
    const value = labels[key];
    if (value !== undefined) Object.assign(copy, { [key]: value });
  }
  byLabels ??= new WeakMap();
  byLabels.set(labels, copy);
  mergeCache.set(defaults, byLabels);
  return copy;
}
