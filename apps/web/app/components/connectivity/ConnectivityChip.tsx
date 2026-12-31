import { useLingui } from '@lingui/react/macro';
import { CloudOff, RefreshCw } from '@app/design-system/icons';
import { Badge } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useConnectivity } from '@/lib/use-connectivity.js';

/**
 * The only global offline cue (Offline & connection, Option C): a quiet chip beside the page
 * title. It never takes room of its own, never blocks and never moves anything: it shares the
 * title's flex line and disappears when the connection is back. Decorative to assistive
 * technology: `ConnectivityAnnouncer` carries the one polite announcement.
 */
export function ConnectivityChip() {
  return (
    <LocaleScope>
      <LocalizedConnectivityChip />
    </LocaleScope>
  );
}

function LocalizedConnectivityChip() {
  const { t } = useLingui();
  const { status, pending } = useConnectivity();
  if (status === 'online') return null;
  const syncing = status === 'syncing';
  return (
    <Badge
      as="span"
      size="meta"
      variant="soft"
      aria-hidden="true"
      data-slot="connectivity-chip"
      data-status={status}
      className="shrink-0"
      icon={
        syncing ? (
          <RefreshCw aria-hidden className="animate-spin motion-reduce:animate-none" />
        ) : (
          <CloudOff aria-hidden />
        )
      }
    >
      {syncing
        ? t({
            id: 'connectivity.syncing',
            comment: 'Chip while queued work runs after the connection returns, with the count.',
            message: `Syncing ${pending}…`,
          })
        : t({ id: 'connectivity.offline', message: 'Offline' })}
    </Badge>
  );
}

/**
 * One polite live region for connectivity, mounted for the whole session so a change is read
 * out. It says what stays available when offline, and confirms a return once and quietly.
 * `role="status"` (never an alert): nothing here is an error and nothing interrupts reading.
 */
export function ConnectivityAnnouncer() {
  return (
    <LocaleScope>
      <LocalizedConnectivityAnnouncer />
    </LocaleScope>
  );
}

function LocalizedConnectivityAnnouncer() {
  const { t } = useLingui();
  const { status, pending, returned } = useConnectivity();
  let text = '';
  if (status === 'offline') {
    text = t({
      id: 'connectivity.offlineStatus',
      message: 'You are offline. Your library and downloads still work.',
    });
  } else if (status === 'syncing') {
    text = t({
      id: 'connectivity.syncingStatus',
      comment: 'Announced when the connection returns and queued work starts, with the count.',
      message: `Back online. Syncing ${pending} changes.`,
    });
  } else if (returned) {
    text = t({ id: 'connectivity.backOnline', message: 'Back online.' });
  }
  return (
    <output data-testid="connectivity-status" className="sr-only">
      {text}
    </output>
  );
}

/**
 * The sidebar footer line (and the compact rail's icon): the same cue, in the shell's own
 * chrome, so it shows on pages that have no title row. Renders nothing while online.
 */
export function SidebarConnectivity({ compact = false }: { readonly compact?: boolean }) {
  return (
    <LocaleScope>
      <LocalizedSidebarConnectivity compact={compact} />
    </LocaleScope>
  );
}

function LocalizedSidebarConnectivity({ compact }: { readonly compact: boolean }) {
  const { t } = useLingui();
  const { status, pending } = useConnectivity();
  if (status === 'online') return null;
  const label =
    status === 'syncing'
      ? t({
          id: 'connectivity.syncing',
          comment: 'Chip while queued work runs after the connection returns, with the count.',
          message: `Syncing ${pending}…`,
        })
      : t({ id: 'connectivity.sidebarOffline', message: 'Offline · library works' });
  const Icon = status === 'syncing' ? RefreshCw : CloudOff;
  return (
    <p
      aria-hidden="true"
      data-slot="connectivity-sidebar"
      title={label}
      className="flex min-h-8 items-center gap-2 px-2 type-micro text-muted-foreground"
    >
      <Icon className="size-3.5 shrink-0" />
      {compact ? null : <span className="min-w-0 truncate">{label}</span>}
    </p>
  );
}
