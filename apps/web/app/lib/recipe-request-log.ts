/** The last things recipes did, for the developer's request view. In memory only. */
import type { RecipeRunEvent } from '@app/extensions';
import { redactSecrets } from '@app/shared';

export const REQUEST_LOG_CAP = 50;
const TEXT_CAP = 4 * 1024;
const REDACT_WINDOW = TEXT_CAP * 2;

/** Copies a sliced preview so V8 can collect a larger backing buffer. */
function detachString(text: string): string {
  return new TextDecoder().decode(new TextEncoder().encode(text));
}

interface LogEntryBase {
  readonly id: number;
  readonly providerId: string;
  readonly operation: string;
  readonly at: number;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly errorField?: string;
  /** The start of the answer, or the first results as the app got them. */
  readonly text: string;
}

export type RecipeLogEntry =
  | (LogEntryBase & {
      readonly kind: 'request';
      readonly step: number;
      readonly method: string;
      readonly url: string;
      readonly durationMs?: number;
      readonly status?: number;
      readonly bytes?: number;
    })
  | (LogEntryBase & { readonly kind: 'result'; readonly count: number });

const SECRET_PARAM =
  /token|secret|pass|pwd|key|auth|sig|session|^sid$|nonce|cookie|code|jwt|credential|mail|user|login/i;
const SECRET_NAME = '[^"\']*(?:token|csrf|nonce|secret|session)[^"\']*';
/** A form field or a meta tag, with its name before or after its value. */
const NAMED_THEN_VALUE = new RegExp(
  `((?:name|id|property)=["']${SECRET_NAME}["'][^>]*?(?:value|content)=["'])[^"']*`,
  'gi',
);
const VALUE_THEN_NAMED = new RegExp(
  `((?:value|content)=["'])[^"']*(["'][^>]*?(?:name|id|property)=["']${SECRET_NAME}["'])`,
  'gi',
);

/** Keeps the query, which says what the recipe asked for, without anything that signs a reader in. */
export function redactUrl(raw: string): string {
  if (!URL.canParse(raw)) return redactSecrets(raw);
  const url = new URL(raw);
  const params = [...url.searchParams].map(([name, value]) => {
    const shown = SECRET_PARAM.test(name) ? '[redacted]' : redactSecrets(value);
    return `${name}=${shown}`;
  });
  const query = params.length === 0 ? '' : `?${params.join('&')}`;
  return `${url.origin}${redactSecrets(url.pathname)}${query}`;
}

export function redactBody(text: string): string {
  const sample = text.length > REDACT_WINDOW ? detachString(text.slice(0, REDACT_WINDOW)) : text;
  const redacted = redactSecrets(
    sample.replace(NAMED_THEN_VALUE, '$1[redacted]').replace(VALUE_THEN_NAMED, '$1[redacted]$2'),
  );
  return redacted.length > TEXT_CAP ? detachString(redacted.slice(0, TEXT_CAP)) : redacted;
}

const EMPTY: readonly RecipeLogEntry[] = [];
let entries = EMPTY;
let isRecording = false;
let nextId = 0;
const listeners = new Set<() => void>();

function publish(next: readonly RecipeLogEntry[]): void {
  entries = next;
  for (const listener of listeners) listener();
}

/** Nothing is kept while the mode is off, and turning it off forgets what there was. */
export function setRequestRecording(isOn: boolean): void {
  isRecording = isOn;
  if (!isOn && entries.length > 0) publish(EMPTY);
}

function toEntry(event: RecipeRunEvent): RecipeLogEntry {
  nextId += 1;
  const base = {
    id: nextId,
    ...(event.errorMessage === undefined
      ? {}
      : { errorMessage: redactSecrets(event.errorMessage) }),
  };
  if (event.kind === 'request') {
    const { bodyPreview = '', url, ...rest } = event;
    return { ...rest, ...base, url: redactUrl(url), text: redactBody(bodyPreview) };
  }
  const { results, ...rest } = event;
  const text = results.length === 0 ? '' : JSON.stringify(results, null, 2);
  return { ...rest, ...base, text: redactBody(text) };
}

export function recordRecipeEvent(event: RecipeRunEvent): void {
  if (isRecording) publish([toEntry(event), ...entries].slice(0, REQUEST_LOG_CAP));
}

export const clearRequestLog = (): void => publish(EMPTY);

export function subscribeRequestLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Newest first. */
export const readRequestLog = (): readonly RecipeLogEntry[] => entries;
