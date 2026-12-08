import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  useStateReducer,
} from '@app/design-system';
import type { PlatformDnsState } from '@app/platform';
import { dnsSettingsSchema, type DnsResolver, type DnsSettings } from '@app/shared';
import { DNS_FALLBACK_MESSAGE, DNS_PRIVACY_NOTICE } from '../desktop-dns.js';

const DNS_CHOICES = {
  system: 'System default',
  cloudflare: 'Cloudflare',
  google: 'Google',
  quad9: 'Quad9',
  custom: 'Custom',
} as const satisfies Record<DnsResolver, string>;

function isDnsChoice(value: string): value is DnsResolver {
  return Object.hasOwn(DNS_CHOICES, value);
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

function dnsStatus(state: PlatformDnsState | undefined, saving: boolean): string | undefined {
  if (saving) return 'Applying DNS resolver…';
  if (state?.usingSystemFallback) return DNS_FALLBACK_MESSAGE;
  return state && `Active DNS resolver: ${DNS_CHOICES[state.resolver]}.`;
}

export function DnsSettingsSection({
  saved,
  state,
  saving,
  onApply,
}: {
  saved: DnsSettings;
  state: PlatformDnsState | undefined;
  saving: boolean;
  onApply: (settings: DnsSettings) => void;
}) {
  const [draft, update] = useStateReducer(
    (previous: DnsSettings, patch: Partial<DnsSettings>) => ({ ...previous, ...patch }),
    saved,
  );
  const { custom, ready, error } = dnsFormState(saved, draft, saving);

  return (
    <SettingsSection title="Network" description="Choose how the desktop app resolves hostnames.">
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready !== undefined) onApply(ready);
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="dns-resolver">DNS resolver</Label>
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
                {Object.entries(DNS_CHOICES).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <p id="dns-resolver-description" className="text-sm text-muted-foreground">
            {DNS_PRIVACY_NOTICE}
          </p>
        </div>
        {custom ? (
          <div className="grid gap-2">
            <Label htmlFor="dns-custom-url">Custom DNS-over-HTTPS URL</Label>
            <Input
              id="dns-custom-url"
              type="url"
              value={draft.dnsCustomUrl}
              placeholder="https://resolver.example/dns-query"
              disabled={saving}
              aria-invalid={error !== undefined}
              aria-describedby={error === undefined ? undefined : 'dns-custom-url-error'}
              onChange={(event) => update({ dnsCustomUrl: event.target.value })}
            />
            {error !== undefined ? (
              <p id="dns-custom-url-error" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="outline" disabled={ready === undefined}>
            Apply DNS resolver
          </Button>
          <output className="text-sm text-muted-foreground">{dnsStatus(state, saving)}</output>
        </div>
      </form>
    </SettingsSection>
  );
}
