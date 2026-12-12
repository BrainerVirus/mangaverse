/** The value, or a thrown error naming what was missing: narrows DOM lookups without a cast. */
export function present<T>(value: T | null | undefined, what = 'element'): T {
  if (value === null || value === undefined) throw new Error(`missing ${what}`);
  return value;
}
