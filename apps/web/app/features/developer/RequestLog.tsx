import { Badge, Button, DividedList, DividedRow, SettingsSection } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { useSyncExternalStore } from 'react';

import {
  clearRequestLog,
  readRequestLog,
  subscribeRequestLog,
  type RecipeLogEntry,
} from '@/lib/recipe-request-log.js';

function useFacts(entry: RecipeLogEntry): string {
  const { t, i18n } = useLingui();
  if (entry.kind === 'result') {
    const count = i18n.number(entry.count);
    return t({ id: 'developer.log.count', message: `Results: ${count}` });
  }
  const { durationMs, bytes } = entry;
  return [
    durationMs === undefined ? null : `${i18n.number(durationMs)} ms`,
    bytes === undefined ? null : `${i18n.number(Math.ceil(bytes / 1024))} KB`,
  ]
    .filter((fact) => fact !== null)
    .join(' · ');
}

function useMark(entry: RecipeLogEntry): string {
  const { t } = useLingui();
  if (entry.kind === 'request' && entry.status !== undefined) return String(entry.status);
  if (entry.errorCode !== undefined) return t({ id: 'developer.log.failed', message: 'Failed' });
  return entry.kind === 'request'
    ? t({ id: 'developer.log.unanswered', message: 'No answer' })
    : t({ id: 'developer.log.result', message: 'Result' });
}

function LogAnswer({ entry }: { readonly entry: RecipeLogEntry }) {
  const { t } = useLingui();
  if (entry.text === '') return null;
  return (
    <details>
      <summary className="type-meta w-fit cursor-pointer rounded-control text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        {entry.kind === 'request'
          ? t({ id: 'developer.log.answer', message: 'Start of the answer' })
          : t({ id: 'developer.log.first', message: 'First results' })}
      </summary>
      {/* Focusable, so the keyboard can scroll it. */}
      <pre
        // oxlint-disable-next-line jsx_a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="mt-2 max-h-64 overflow-auto rounded-control bg-muted p-3 font-mono text-xs break-all whitespace-pre-wrap"
      >
        {entry.text}
      </pre>
    </details>
  );
}

function LogRow({ entry }: { readonly entry: RecipeLogEntry }) {
  const { t, i18n } = useLingui();
  const facts = useFacts(entry);
  const mark = useMark(entry);
  const { errorCode, errorField, errorMessage } = entry;
  const hasFailed = errorCode !== undefined;
  return (
    <DividedRow layout="stacked">
      <div className="flex flex-wrap items-center gap-2">
        <Badge as="span" size="meta" variant={hasFailed ? 'destructive' : 'success'}>
          {mark}
        </Badge>
        <span className="type-label">
          {entry.providerId} · {entry.operation}
          {entry.kind === 'request' ? ` · ${i18n.number(entry.step + 1)}` : null}
        </span>
        <span className="type-meta text-muted-foreground">{facts}</span>
      </div>
      {entry.kind === 'request' ? (
        <p className="font-mono text-xs break-all">
          {entry.method} {entry.url}
        </p>
      ) : null}
      {hasFailed ? (
        <p className="type-meta break-words text-destructive">
          {errorMessage} ({errorCode}
          {errorField === undefined ? null : `, ${errorField}`})
        </p>
      ) : null}
      <LogAnswer entry={entry} />
    </DividedRow>
  );
}

const NO_ENTRIES: readonly RecipeLogEntry[] = [];

/** The last requests of every source, with what came back. */
export function RequestLog() {
  const { t } = useLingui();
  const entries = useSyncExternalStore(subscribeRequestLog, readRequestLog, () => NO_ENTRIES);
  return (
    <SettingsSection
      title={t({ id: 'developer.log.title', message: 'Requests' })}
      description={t({
        id: 'developer.log.body',
        message:
          'The last 50, newest first. Passwords, tokens and cookies are removed, and nothing is saved.',
      })}
    >
      {entries.length === 0 ? (
        <p className="type-meta text-muted-foreground">
          {t({
            id: 'developer.log.empty',
            message: 'Nothing yet. Search or open a title from a source, then come back.',
          })}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <Button variant="outline" size="sm" className="self-start" onClick={clearRequestLog}>
            {t({ id: 'developer.log.clear', message: 'Clear' })}
          </Button>
          <DividedList>
            {entries.map((entry) => (
              <LogRow key={entry.id} entry={entry} />
            ))}
          </DividedList>
        </div>
      )}
    </SettingsSection>
  );
}
