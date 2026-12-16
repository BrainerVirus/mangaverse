import { useLingui } from '@lingui/react/macro';
import { Button, notify } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { PlatformDnsTarget } from '@app/platform';
import type { DnsResolver } from '@app/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { applyDesktopDns, APP_SETTINGS_MUTATION_SCOPE, desktopDns } from '../desktop-dns.js';
import { fetchAppSettings } from '../fetch-app-settings.js';
import { settingsQueryKeys } from '../query-keys.js';
import { saveAppSettings } from '../save-app-settings.js';

interface CloudflareDnsSuggestionProps {
  db: LocalDataHandle | null;
  resolver: DnsResolver | undefined;
  target: PlatformDnsTarget | undefined;
  onRetry: () => void;
}

export function CloudflareDnsSuggestion(props: CloudflareDnsSuggestionProps) {
  return (
    <LocaleScope>
      <LocalizedCloudflareDnsSuggestion {...props} />
    </LocaleScope>
  );
}

function LocalizedCloudflareDnsSuggestion({
  db,
  resolver,
  target,
  onRetry,
}: CloudflareDnsSuggestionProps) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const dns = desktopDns();
  const trial = useMutation({
    meta: { feedback: { surface: 'inline' } },
    scope: APP_SETTINGS_MUTATION_SCOPE,
    mutationFn: async ({
      handle,
      source,
    }: {
      handle: LocalDataHandle;
      source: PlatformDnsTarget;
    }) => {
      const before = (await fetchAppSettings(handle)).settings;
      const result = await dns?.tryCloudflare(source);
      if (result?.ok !== true || !result.value) return 'not-resolved' as const;
      const { settings } = await fetchAppSettings(handle);
      if (
        settings.dnsResolver !== before.dnsResolver ||
        settings.dnsCustomUrl !== before.dnsCustomUrl
      ) {
        return 'changed' as const;
      }
      const next = { ...settings, dnsResolver: 'cloudflare' as const };
      const saved = await saveAppSettings(handle, next);
      if (!saved.ok) throw new Error('Could not save the DNS setting.');
      await applyDesktopDns(next);
      return 'saved' as const;
    },
    onSuccess(result) {
      if (result !== 'saved') return;
      notify.success(
        t({
          id: 'dns.trial.saved',
          message: `The source hostname resolved with Cloudflare. Cloudflare DNS was saved.`,
        }),
      );
      void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.app() });
      onRetry();
    },
  });
  if (
    dns === undefined ||
    db === null ||
    target === undefined ||
    resolver === undefined ||
    resolver === 'cloudflare'
  ) {
    return null;
  }

  const message = trial.isPending
    ? t({ id: 'dns.trial.checking', message: `Checking the source hostname with Cloudflare…` })
    : trial.data === 'not-resolved'
      ? t({
          id: 'dns.trial.unresolved',
          message: `Cloudflare could not resolve the source. Your previous DNS setting was kept.`,
        })
      : trial.data === 'changed'
        ? t({
            id: 'dns.trial.changed',
            message: `DNS changed during the test. Your current setting was kept.`,
          })
        : trial.isError
          ? t({
              id: 'dns.trial.failed',
              message: `Could not save Cloudflare DNS. Your previous DNS setting was kept.`,
            })
          : null;

  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-muted-foreground">
        {t({
          id: 'dns.trial.notice',
          message: `Cloudflare will receive this lookup. If it succeeds, the app will use Cloudflare for DNS instead of your current resolver. This can bypass DNS-level filters such as parental controls and corporate DNS. It won’t help with IP-level or SNI blocks.`,
        })}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={trial.isPending}
        onClick={() => trial.mutate({ handle: db, source: target })}
      >
        {t({ id: 'dns.trial.try', message: `Try Cloudflare DNS` })}
      </Button>
      <output className="text-sm text-muted-foreground">{message}</output>
    </div>
  );
}
