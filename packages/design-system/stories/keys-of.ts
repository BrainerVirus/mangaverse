/** The keys of a variant map or exhaustive record, typed without a cast (numeric keys as numbers). */
export function keysOf<T extends Record<string | number, unknown>>(record: T): (keyof T)[] {
  const isKey = (key: PropertyKey): key is keyof T => Object.hasOwn(record, key);
  return Object.keys(record)
    .map((key) => (/^\d+$/.test(key) ? Number(key) : key))
    .filter(isKey);
}
