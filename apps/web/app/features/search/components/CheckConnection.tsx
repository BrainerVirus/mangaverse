import { Button, useStateReducer } from '@app/design-system';
import {
  buildConnectionReport,
  type ConnectionProbeResult,
  type ConnectionReport,
  type ConnectionSuggestionKind,
} from '@app/shared';
import { useMemo } from 'react';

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

function suggestionContent(
  suggestion: ConnectionSuggestionKind,
  providerName: string,
  onOpenDns: (() => void) | undefined,
) {
  if (suggestion === 'dns') {
    return onOpenDns === undefined ? (
      'Change the DNS resolver in Settings.'
    ) : (
      <Button type="button" variant="outline" size="sm" onClick={onOpenDns}>
        Change DNS resolver
      </Button>
    );
  }
  if (suggestion === 'vpn') return 'Try a VPN.';
  return `Open ${providerName} in your browser as a test.`;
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
export function CheckConnection({
  providerId,
  providerName,
  dnsAvailable,
  onOpenDns,
}: CheckConnectionProps) {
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
        {running ? 'Checking…' : 'Check connection'}
      </Button>

      {state.kind === 'done' ? (
        <div className="flex flex-col gap-2" data-testid="check-connection-result">
          <output className="text-sm text-muted-foreground">{state.report.message}</output>
          {state.report.suggestions.length > 0 ? (
            <ul className="flex flex-col items-start gap-1 text-sm text-muted-foreground">
              {state.report.suggestions.map((suggestion) => (
                <li key={suggestion}>{suggestionContent(suggestion, providerName, onOpenDns)}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {state.kind === 'failed' ? (
        <output className="text-sm text-muted-foreground">
          Could not run the check. Try again.
        </output>
      ) : null}
    </div>
  );
}
