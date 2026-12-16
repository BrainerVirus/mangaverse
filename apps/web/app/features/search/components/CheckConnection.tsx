import { useLingui } from '@lingui/react/macro';
import { Button, useStateReducer } from '@app/design-system';
import {
  buildConnectionReport,
  type ConnectionProbeResult,
  type ConnectionReport,
  type ConnectionSuggestionKind,
} from '@app/shared';
import { useMemo } from 'react';

import { LocaleScope } from '@/i18n/LocaleScope';
import { createAppPlatformAdapter } from '@/features/diagnostics/create-app-platform-adapter.js';

export interface CheckConnectionProps {
  /** A provider id, never a host: the probe resolves it against its allowlist. */
  readonly providerId: string;
  readonly providerName: string;
  /** Only desktop has a DNS setting, so only desktop offers the DNS link. */
  readonly dnsAvailable: boolean;
  readonly onOpenDns?: () => void;
}

type ProbeState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  | { readonly kind: 'done'; readonly report: ConnectionReport }
  | { readonly kind: 'failed' };

type ProbeEvent =
  | { readonly type: 'run' }
  | { readonly type: 'done'; readonly report: ConnectionReport }
  | { readonly type: 'failed' };

function probeReducer(_state: ProbeState, event: ProbeEvent): ProbeState {
  switch (event.type) {
    case 'run':
      return { kind: 'running' };
    case 'done':
      return { kind: 'done', report: event.report };
    case 'failed':
      return { kind: 'failed' };
  }
}

function SuggestionContent({
  suggestion,
  providerName,
  onOpenDns,
}: {
  readonly suggestion: ConnectionSuggestionKind;
  readonly providerName: string;
  readonly onOpenDns: (() => void) | undefined;
}) {
  const { t } = useLingui();
  if (suggestion === 'dns') {
    return onOpenDns === undefined ? (
      t({
        id: 'checkConnection.dnsSetting',
        message: 'Change the DNS resolver in Settings.',
      })
    ) : (
      <Button type="button" variant="outline" size="sm" onClick={onOpenDns}>
        {t({ id: 'checkConnection.dnsButton', message: 'Change DNS resolver' })}
      </Button>
    );
  }
  if (suggestion === 'vpn') return t({ id: 'checkConnection.vpn', message: 'Try a VPN.' });
  return t({
    id: 'checkConnection.browserTest',
    comment: 'Suggestion to open the provider site in a browser; provider name first.',
    message: `Open ${providerName} in your browser as a test.`,
  });
}

/** Localized report copy keyed by the report's stable kind, never its English text. */
function ConnectionReportMessage({
  report,
  providerName,
}: {
  readonly report: ConnectionReport;
  readonly providerName: string;
}) {
  const { t } = useLingui();
  switch (report.kind) {
    case 'offline':
      return t({
        id: 'checkConnection.report.offline',
        message: "You're offline. Reconnect and try again.",
      });
    case 'network-down':
      return t({
        id: 'checkConnection.report.networkDown',
        message: 'Your network may be down or blocking this app.',
      });
    case 'provider-blocked':
      return t({
        id: 'checkConnection.report.providerBlocked',
        comment: 'Only the provider probe failed; provider name follows.',
        message: `Only ${providerName} can't be reached. Your ISP or DNS may be blocking it.`,
      });
    case 'provider-refusing':
      return t({
        id: 'checkConnection.report.providerRefusing',
        message: 'The site is refusing requests (blocked or rate-limited).',
      });
    case 'provider-reachable':
      return t({
        id: 'checkConnection.report.providerReachable',
        message: 'The site answered. Try the search again.',
      });
  }
}

function reportFor(
  providerName: string,
  neutral: ConnectionProbeResult,
  provider: ConnectionProbeResult,
  dnsAvailable: boolean,
): ConnectionReport {
  return buildConnectionReport({ providerName, neutral, provider, dnsAvailable });
}

/**
 * Inline reachability diagnosis for a provider failure state. It asks main (or
 * the page, hedged) about a neutral control host and the provider, then shows a
 * hedged paragraph and optional suggestions. It never changes DNS: the link only
 * opens the setting for the user to choose.
 */
export function CheckConnection(props: CheckConnectionProps) {
  return (
    <LocaleScope>
      <LocalizedCheckConnection {...props} />
    </LocaleScope>
  );
}

function LocalizedCheckConnection({
  providerId,
  providerName,
  dnsAvailable,
  onOpenDns,
}: CheckConnectionProps) {
  const { t } = useLingui();
  const [state, dispatch] = useStateReducer<ProbeState, ProbeEvent>(probeReducer, { kind: 'idle' });
  const probe = useMemo(() => createAppPlatformAdapter().networkProbe, []);

  const run = () => {
    if (probe === undefined) return;
    dispatch({ type: 'run' });
    void Promise.all([
      probe.probe({ target: 'neutral' }),
      probe.probe({ target: providerId }),
    ]).then(
      ([neutral, provider]) => {
        if (!neutral.ok || !provider.ok) {
          dispatch({ type: 'failed' });
          return;
        }
        dispatch({
          type: 'done',
          report: reportFor(providerName, neutral.value, provider.value, dnsAvailable),
        });
      },
      () => dispatch({ type: 'failed' }),
    );
  };

  // A build without the bridge (or an old preload) simply has no check to offer.
  if (probe === undefined) return null;

  const running = state.kind === 'running';

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={running}
        aria-busy={running}
        onClick={run}
      >
        {running
          ? t({ id: 'checkConnection.checking', message: 'Checking…' })
          : t({ id: 'checkConnection.check', message: 'Check connection' })}
      </Button>

      {state.kind === 'done' ? (
        <div className="flex flex-col gap-2" data-testid="check-connection-result">
          <output className="text-sm text-muted-foreground">
            <ConnectionReportMessage report={state.report} providerName={providerName} />
          </output>
          {state.report.suggestions.length > 0 ? (
            <ul className="flex flex-col items-start gap-1 text-sm text-muted-foreground">
              {state.report.suggestions.map((suggestion) => (
                <li key={suggestion}>
                  <SuggestionContent
                    suggestion={suggestion}
                    providerName={providerName}
                    onOpenDns={onOpenDns}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {state.kind === 'failed' ? (
        <output className="text-sm text-muted-foreground">
          {t({ id: 'checkConnection.failed', message: 'Could not run the check. Try again.' })}
        </output>
      ) : null}
    </div>
  );
}
