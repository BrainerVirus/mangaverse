import {
  Badge,
  Button,
  ListRow,
  Sheet,
  SheetBody,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from '@app/design-system';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import { House } from '@app/design-system/icons';
import {
  dismissDiscoverHomeSourcePrompt,
  resolveHomeProviderId,
  saveDiscoverHomeSource,
  type DiscoverHomeSourcePrefs,
} from '@/features/search/discover-home-source.js';
import { discoverQueryKeys } from '@/features/search/query-keys.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { SheetContent } from './chrome/dialog.js';
import { flushLocalDb } from '../lib/local-db.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import {
  discoverDefaultShopSeedStateQueryOptions,
  discoverHomeSourceQueryOptions,
  discoverProvidersQueryOptions,
  discoverSettingsQueryOptions,
} from '../queries/discover-query-options.js';

const SKIP_PATHS = new Set(['/', '/invite', '/design-system']);
const BUNDLED_PROVIDER_ID = 'mangadex';

function shouldOpenHomeSourcePrompt(input: {
  readonly providers: readonly { readonly providerId: string }[];
  readonly prefs: DiscoverHomeSourcePrefs | undefined;
  readonly settingsLoading: boolean;
  readonly seedStateLoading: boolean;
  readonly seedState: { readonly seededIds: readonly string[] } | undefined;
}): boolean {
  if (input.providers.length < 2) return false;
  if (input.prefs === undefined || input.prefs.promptSeen) return false;
  if (input.settingsLoading || input.seedStateLoading || input.seedState === undefined) {
    return false;
  }
  const seededIds = new Set(input.seedState.seededIds);
  return input.providers.some(
    (provider) =>
      provider.providerId !== BUNDLED_PROVIDER_ID && !seededIds.has(provider.providerId),
  );
}

/**
 * One-time guide asking which source Discover opens first as soon as two or more
 * Discover-capable sources exist (for example right after installing a second source).
 * Skipping keeps the current source; once answered or skipped it never appears again.
 */
export function HomeSourcePromptHost() {
  return (
    <LocaleScope>
      <LocalizedHomeSourcePromptHost />
    </LocaleScope>
  );
}

function LocalizedHomeSourcePromptHost() {
  const { t, i18n } = useLingui();
  const pathname = useLocation({ select: (location) => location.pathname });
  const searchProvider = useLocation({
    select: (location) => {
      const search = location.search as Record<string, unknown> | undefined;
      return typeof search?.provider === 'string' ? search.provider : undefined;
    },
  });
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const queryClient = useQueryClient();
  const enabled = dbStatus === 'ready' && db !== null && !SKIP_PATHS.has(pathname);

  const providersQuery = useQuery({
    ...discoverProvidersQueryOptions(db!),
    enabled,
  });
  const homeSourceQuery = useQuery({
    ...discoverHomeSourceQueryOptions(db!),
    enabled,
  });
  const settingsQuery = useQuery({
    ...discoverSettingsQueryOptions(db!),
    enabled,
  });
  const seedStateQuery = useQuery({
    ...discoverDefaultShopSeedStateQueryOptions(db!),
    enabled,
  });

  const providers = providersQuery.data ?? [];
  const prefs = homeSourceQuery.data;
  const seedState = seedStateQuery.data;
  const appSettings = settingsQuery.data?.settings;
  const effectiveLocale =
    appSettings?.locale !== undefined && appSettings.locale !== 'system'
      ? appSettings.locale
      : i18n.locale;
  const currentHomeId =
    (pathname === '/discover' &&
    searchProvider !== undefined &&
    providers.some((provider) => provider.providerId === searchProvider)
      ? searchProvider
      : null) ??
    resolveHomeProviderId(providers, prefs?.homeProviderId, {
      contentLanguages: appSettings?.contentLanguages,
      locale: effectiveLocale,
    });

  const choose = useMutation({
    mutationFn: async (
      choice: { readonly kind: 'pick'; readonly providerId: string } | { readonly kind: 'skip' },
    ) => {
      if (db === null) return undefined;
      const saved =
        choice.kind === 'pick'
          ? await saveDiscoverHomeSource(db, choice.providerId)
          : await dismissDiscoverHomeSourcePrompt(db, currentHomeId);
      await flushLocalDb();
      return saved;
    },
    onMutate: async (choice) => {
      await queryClient.cancelQueries({ queryKey: discoverQueryKeys.homeSource() });
      const previous = queryClient.getQueryData<DiscoverHomeSourcePrefs>(
        discoverQueryKeys.homeSource(),
      );
      const optimistic: DiscoverHomeSourcePrefs = {
        homeProviderId:
          choice.kind === 'pick' ? choice.providerId : (previous?.homeProviderId ?? currentHomeId),
        promptSeen: true,
      };
      queryClient.setQueryData<DiscoverHomeSourcePrefs>(discoverQueryKeys.homeSource(), optimistic);
      return { previous };
    },
    onSuccess: (saved) => {
      if (saved !== undefined) {
        queryClient.setQueryData<DiscoverHomeSourcePrefs>(discoverQueryKeys.homeSource(), saved);
      }
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.homeSource() });
    },
    onError: (_error, _choice, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData<DiscoverHomeSourcePrefs>(
          discoverQueryKeys.homeSource(),
          context.previous,
        );
      }
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.homeSource() });
    },
  });

  if (!enabled) return null;
  const open = shouldOpenHomeSourcePrompt({
    providers,
    prefs,
    settingsLoading: settingsQuery.isLoading,
    seedStateLoading: seedStateQuery.isLoading,
    seedState,
  });

  const handleSkip = () => {
    if (!open || choose.isPending) return;
    choose.mutate({ kind: 'skip' });
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) handleSkip();
      }}
    >
      <SheetContent side="bottom" layout="fixed" data-testid="home-source-sheet">
        <SheetHeader>
          <SheetTitle>
            {t({
              id: 'discover.homeSource.promptTitle',
              message: 'Which one is home?',
            })}
          </SheetTitle>
          <SheetDescription>
            {t({
              id: 'discover.homeSource.promptDescription',
              message:
                'Choose which shop Discover opens first. You can change it any time from the shop button in Discover.',
            })}
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          <ul className="flex flex-col divide-y divide-border">
            {providers.map((provider) => {
              const isCurrent = provider.providerId === currentHomeId;
              return (
                <li key={provider.providerId}>
                  <ListRow asChild tone="nav" padding="none">
                    <button
                      type="button"
                      data-home-source-option={provider.providerId}
                      disabled={choose.isPending}
                      onClick={() =>
                        choose.mutate({ kind: 'pick', providerId: provider.providerId })
                      }
                    >
                      <House
                        aria-hidden="true"
                        className={cn(
                          'size-5 shrink-0',
                          isCurrent ? 'fill-current text-accent-text' : 'text-muted-foreground',
                        )}
                      />
                      <span className="min-w-0 flex-1 text-start wrap-break-word">
                        {provider.providerName}
                      </span>
                      {isCurrent ? (
                        <Badge as="span" variant="soft" size="meta">
                          {t({
                            id: 'discover.homeSource.current',
                            message: 'Current',
                          })}
                        </Badge>
                      ) : null}
                    </button>
                  </ListRow>
                </li>
              );
            })}
          </ul>
        </SheetBody>
        <SheetFooter>
          <Button type="button" variant="ghost" disabled={choose.isPending} onClick={handleSkip}>
            {t({ id: 'discover.homeSource.skip', message: 'Skip' })}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
