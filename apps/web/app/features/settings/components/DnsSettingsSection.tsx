import { useLingui } from '@lingui/react/macro';
import { msg } from '@lingui/core/macro';
import type { I18n } from '@lingui/core';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Button,
  Label,
  Input,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  useStateReducer,
} from '@app/design-system';
import { SaveStatus, Select } from '@/components/LocalizedChrome';
import type { PlatformDnsState } from '@app/platform';
import { dnsSettingsSchema, type DnsResolver, type DnsSettings } from '@app/shared';
import { DNS_FALLBACK_MESSAGE, DNS_PRIVACY_NOTICE } from '../desktop-dns.js';

const DNS_RESOLVERS = [
  'system',
  'cloudflare',
  'google',
  'quad9',
  'custom',
] as const satisfies readonly DnsResolver[];

function isDnsChoice(value: string): value is DnsResolver {
  return (DNS_RESOLVERS as readonly string[]).includes(value);
}

/** Operator names stay as written; only the generic choices are catalog messages. */
function useDnsChoiceLabels(): Record<DnsResolver, string> {
  const { t } = useLingui();
  return {
    system: t({ id: 'dns.system', message: `System default` }),
    cloudflare: 'Cloudflare',
    google: 'Google',
    quad9: 'Quad9',
    custom: t({ id: 'dns.custom', message: `Custom` }),
  };
}

function dnsFormState(saved: DnsSettings, draft: DnsSettings, saving: boolean) {
  const custom = draft.dnsResolver === 'custom';
  const candidate = dnsSettingsSchema.safeParse({
    dnsResolver: draft.dnsResolver,
    dnsCustomUrl: custom ? draft.dnsCustomUrl : saved.dnsCustomUrl,
  });
  const changed =
    saved.dnsResolver !== draft.dnsResolver ||
    (custom && saved.dnsCustomUrl !== draft.dnsCustomUrl.trim());

  return {
    custom,
    ready: candidate.success && changed && !saving ? candidate.data : undefined,
    error: candidate.success ? undefined : candidate.error.issues[0]?.message,
  };
}

function dnsStatus(
  i18n: I18n,
  labels: Record<DnsResolver, string>,
  state: PlatformDnsState | undefined,
  saving: boolean,
): string | undefined {
  if (saving) return i18n._(msg({ id: 'dns.applying', message: `Applying DNS resolver…` }));
  if (state?.usingSystemFallback) return i18n._(DNS_FALLBACK_MESSAGE);
  if (state === undefined) return undefined;
  const resolver = labels[state.resolver];
  return i18n._(msg({ id: 'dns.active', message: `Active DNS resolver: ${resolver}.` }));
}

type DnsSettingsSectionProps = Parameters<typeof LocalizedDnsSettingsSection>[0];

export function DnsSettingsSection(props: DnsSettingsSectionProps) {
  return (
    <LocaleScope>
      <LocalizedDnsSettingsSection {...props} />
    </LocaleScope>
  );
}

function LocalizedDnsSettingsSection({
  saved,
  saving,
  saveError = false,
  onApply,
  onRetryApply,
  state,
}: {
  saved: DnsSettings;
  state: PlatformDnsState | undefined;
  saving: boolean;
  saveError?: boolean;
  onApply: (settings: DnsSettings) => void;
  /** Re-commits the saved choice after a failed apply (the draft is untouched). */
  onRetryApply?: () => void;
}) {
  const [draft, update] = useStateReducer(
    (previous: DnsSettings, patch: Partial<DnsSettings>) => ({ ...previous, ...patch }),
    saved,
  );
  const { custom, ready, error } = dnsFormState(saved, draft, saving);
  const { t, i18n } = useLingui();
  const labels = useDnsChoiceLabels();
  const status = dnsStatus(i18n, labels, state, saving);

  return (
    <SettingsSection title={t({ id: 'dns.network', message: `Network` })}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready !== undefined) onApply(ready);
        }}
        className="flex flex-col gap-3"
      >
        <div className="grid gap-3">
          <div className="grid gap-2">
            <Label htmlFor="dns-resolver">
              {t({ id: 'dns.resolver', message: `DNS resolver` })}
            </Label>
            <Select
              value={draft.dnsResolver}
              disabled={saving}
              onValueChange={(value) => {
                if (isDnsChoice(value)) update({ dnsResolver: value });
              }}
            >
              <SelectTrigger id="dns-resolver" aria-describedby="dns-resolver-description">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {DNS_RESOLVERS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {labels[value]}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <p id="dns-resolver-description" className="text-sm text-muted-foreground">
              {i18n._(DNS_PRIVACY_NOTICE)}
            </p>
          </div>
          {custom ? (
            <div className="grid gap-2">
              <Label htmlFor="dns-custom-url">
                {t({ id: 'dns.customUrl', message: `Custom DNS-over-HTTPS URL` })}
              </Label>
              <Input
                id="dns-custom-url"
                type="url"
                value={draft.dnsCustomUrl}
                placeholder="https://resolver.example/dns-query"
                disabled={saving}
                aria-invalid={error !== undefined}
                aria-describedby={error === undefined ? undefined : 'dns-custom-url-error'}
                onChange={(event) => update({ dnsCustomUrl: event.target.value })}
                className="w-full min-w-0 wrap-anywhere"
              />
              {error !== undefined ? (
                <p id="dns-custom-url-error" className="text-sm wrap-anywhere text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="outline" disabled={ready === undefined}>
            {t({ id: 'dns.apply', message: `Apply DNS resolver` })}
          </Button>
          <SaveStatus
            state={saving ? 'saving' : saveError ? 'error' : 'idle'}
            {...(saveError && onRetryApply !== undefined ? { onRetry: onRetryApply } : {})}
          />
          <output title={status} className="min-w-0 text-sm wrap-anywhere text-muted-foreground">
            {status}
          </output>
        </div>
      </form>
    </SettingsSection>
  );
}
