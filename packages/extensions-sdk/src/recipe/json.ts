/**
 * The bounded JSON parser lives in `@app/shared` so main-process transport
 * policy enforcement and the recipe interpreter use the same throw-free codec.
 */
export { parseBoundedJson, utf8ByteLength } from '@app/shared';
export type { JsonParseResult } from '@app/shared';
