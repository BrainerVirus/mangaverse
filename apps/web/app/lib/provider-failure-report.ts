import { notify } from '@app/design-system';

import {
  describeProviderFailure,
  isProviderNetworkFailure,
  type ProviderFailure,
} from './provider-failure.js';
import { openProviderFailureDetails } from './provider-failure-details.js';
import { markProviderUnreachable, shouldToastProviderFailure } from './provider-reachability.js';

/**
 * Classifies a provider failure and marks the provider unreachable when the
 * cause is a classified network one. Returns the failure so the caller can
 * keep its inline copy. Never throttled: the inline state is always current.
 */
function trackProviderFailure(providerId: string, error: unknown): ProviderFailure {
  const failure = describeProviderFailure(error);
  if (isProviderNetworkFailure(failure)) {
    markProviderUnreachable({
      providerId,
      cause: failure.networkCause,
      message: failure.message,
      details: failure.details,
    });
  }
  return failure;
}

/**
 * A background failure (a library refresh) may interrupt with one toast per
 * provider per window. The Details action is the only way to open the sheet.
 */
export function reportBackgroundProviderFailure(input: {
  readonly providerId: string;
  readonly providerName: string;
  readonly error: unknown;
  readonly now?: number;
}): void {
  const failure = trackProviderFailure(input.providerId, input.error);
  if (!isProviderNetworkFailure(failure)) return;
  if (!shouldToastProviderFailure(input.providerId, input.now)) return;

  notify.failure({
    key: `provider-unreachable:${input.providerId}`,
    message: `${input.providerName} is unreachable. ${failure.message}`,
    action: {
      label: 'Details',
      onClick: () =>
        openProviderFailureDetails({
          providerName: input.providerName,
          message: failure.message,
          details: failure.details,
        }),
    },
  });
}
