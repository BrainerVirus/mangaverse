import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { Badge, Button, SettingsSection, Tabs, TabsContent, TabsTrigger } from '@app/design-system';
import { TabsList } from '@/components/LocalizedChrome';

import { LocaleScope } from '@/i18n/LocaleScope';
import type { DiagnosticEvent, DiagnosticEventKind } from '../event-log.js';

export interface EventLogSectionProps {
  readonly events: readonly DiagnosticEvent[];
  onClear: () => void | Promise<void>;
  onExport: () => Promise<string>;
}

const FILTERS = [
  { value: 'all', label: msg({ id: 'diagnostics.events.filter.all', message: 'All' }) },
  { value: 'error', label: msg({ id: 'diagnostics.events.filter.errors', message: 'Errors' }) },
  {
    value: 'slow-provider-call',
    label: msg({ id: 'diagnostics.events.filter.slowCalls', message: 'Slow calls' }),
  },
  {
    value: 'reader-timing',
    label: msg({ id: 'diagnostics.events.filter.readerTiming', message: 'Reader timing' }),
  },
] as const satisfies readonly { value: 'all' | DiagnosticEventKind; label: MessageDescriptor }[];

const REVOKE_DELAY_MS = 1000;

/**
 * Downloads the exported log. Safari ignores a detached anchor and aborts a
 * download whose object URL is revoked in the click's task, so the anchor is
 * attached and the revocation deferred, as with every other JSON export.
 */
function downloadEventLog(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'mangaverse-event-log.json';
  anchor.hidden = true;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

function DurationMs({ value }: { value: number }) {
  const { t } = useLingui();
  return t({ id: 'diagnostics.events.durationMs', message: `${value} ms` });
}

function EventRow({ event }: { event: DiagnosticEvent }) {
  return (
    <li className="flex flex-col gap-1 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={event.kind === 'error' ? 'destructive' : 'secondary'}>{event.kind}</Badge>
        <time dateTime={event.at} className="font-mono text-xs text-muted-foreground">
          {event.at}
        </time>
        {event.providerId !== undefined ? (
          <span className="font-mono text-xs text-muted-foreground">{event.providerId}</span>
        ) : null}
        {event.durationMs !== undefined ? (
          <span className="font-mono text-xs text-muted-foreground">
            <DurationMs value={Math.round(event.durationMs)} />
          </span>
        ) : null}
      </div>
      <p className="break-words text-foreground">{event.message}</p>
      {event.code !== undefined ? (
        <p className="font-mono text-xs break-all text-muted-foreground">{event.code}</p>
      ) : null}
    </li>
  );
}

export function EventLogSection(props: EventLogSectionProps) {
  return (
    <LocaleScope>
      <LocalizedEventLogSection {...props} />
    </LocaleScope>
  );
}

function LocalizedEventLogSection({ events, onClear, onExport }: EventLogSectionProps) {
  const { t, i18n } = useLingui();
  return (
    <section
      aria-label={t({ id: 'diagnostics.events.title', message: 'Event log' })}
      className="mt-6"
    >
      <SettingsSection
        title={t({ id: 'diagnostics.events.title', message: 'Event log' })}
        description={t({
          id: 'diagnostics.events.description',
          message:
            'Recent errors and timings, with credentials removed. Stored only on this device and never sent anywhere.',
        })}
      >
        <div className="mb-3 flex flex-wrap gap-3">
          <Button
            variant="outline"
            disabled={events.length === 0}
            onClick={() => void onExport().then(downloadEventLog)}
          >
            {t({ id: 'diagnostics.events.export', message: 'Export log' })}
          </Button>
          <Button variant="outline" disabled={events.length === 0} onClick={() => void onClear()}>
            {t({ id: 'diagnostics.events.clear', message: 'Clear log' })}
          </Button>
        </div>
        <Tabs defaultValue="all">
          <TabsList
            aria-label={t({
              id: 'diagnostics.events.filterAria',
              message: 'Filter events by kind',
            })}
            // Long localized labels ("Tiempos del lector") overflow a phone-width row: the
            // ScrollTabs strip keeps every tab on one line and scrolls inside itself (with
            // edge fades and automatic reveal on focus/selection) instead of widening the page.
            overflow="scroll"
          >
            {FILTERS.map((filter) => (
              <TabsTrigger key={filter.value} value={filter.value}>
                {i18n._(filter.label)}
              </TabsTrigger>
            ))}
          </TabsList>
          {FILTERS.map((filter) => {
            const shown =
              filter.value === 'all'
                ? events
                : events.filter((event) => event.kind === filter.value);
            return (
              <TabsContent key={filter.value} value={filter.value}>
                {shown.length === 0 ? (
                  <p className="py-2 text-sm text-muted-foreground">
                    {t({ id: 'diagnostics.events.empty', message: 'No events recorded.' })}
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {shown.map((event) => (
                      <EventRow key={event.id} event={event} />
                    ))}
                  </ul>
                )}
              </TabsContent>
            );
          })}
        </Tabs>
      </SettingsSection>
    </section>
  );
}
