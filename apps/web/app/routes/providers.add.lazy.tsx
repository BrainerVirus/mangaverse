import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import { Alert, AlertDescription, Button } from '@app/design-system';
import {
  confirmRecipeInstall,
  extensionsQueryKeys,
  type RecipeInstallReview,
} from '@app/extensions';
import { prepareProtocolExtensionInstall } from '@app/extensions/core';
import type { RecipeInstallLink } from '@app/platform';
import { LocalizedRecipeInstallDialog } from '@/features/extensions';
import { discoverQueryKeys, searchQueryKeys } from '@/features/search';
import { StoreLink } from '@/features/store/index.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { actionFailureMessage } from '../lib/app-feedback.js';
import { isStoreOn } from '../lib/store-gate.js';
import { flushLocalDb } from '../lib/local-db.js';
import { createUserInitiatedFetch } from '../lib/provider-fetch.js';
import { syncProviderNetworkAllowlistReported } from '../lib/provider-allowlist-sync.js';
import { useLocalDb } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/providers/add')({ component: AddProvider });

function AddProvider() {
  const link = Route.useSearch();
  return (
    <LocaleScope>
      {isStoreOn() ? (
        <StoreLink recipeUrl={link.recipe} />
      ) : (
        <ReviewLink key={JSON.stringify(link)} link={link} />
      )}
    </LocaleScope>
  );
}

function ReviewLink({ link }: { link: RecipeInstallLink }) {
  const { t } = useLingui();
  const db = useLocalDb();
  const navigate = useNavigate();
  const client = useQueryClient();
  const review = useQuery({
    queryKey: ['recipe-add', link],
    enabled: db !== null,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    // Confirmation requires exactly the review object issued by the core.
    structuralSharing: false,
    queryFn: async ({ signal }) => {
      const result = await prepareProtocolExtensionInstall(
        link,
        { fetch: createUserInitiatedFetch(), signal },
        { db: db! },
      );
      if (!result.ok) throw result.error;
      return result.value;
    },
  });
  const install = useMutation({
    mutationFn: async (value: RecipeInstallReview) => {
      const result = await confirmRecipeInstall(value, { db: db! });
      if (!result.ok) throw result.error;
      await flushLocalDb();
      await syncProviderNetworkAllowlistReported(db!);
      return value.providerId;
    },
    onSuccess: async (providerId) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: extensionsQueryKeys.all }),
        client.invalidateQueries({ queryKey: searchQueryKeys.providers() }),
        client.invalidateQueries({ queryKey: discoverQueryKeys.providers() }),
      ]);
      await navigate({ to: '/extensions/$providerId', params: { providerId }, replace: true });
    },
  });
  const cancel = () => void navigate({ to: '/extensions', replace: true });
  if (review.isError)
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {actionFailureMessage(
            review.error,
            t({ id: 'extensions.error.reviewRecipe', message: 'Could not review the recipe.' }),
          )}
        </AlertDescription>
        <Button onClick={cancel}>{t({ id: 'extensions.shared.cancel', message: 'Cancel' })}</Button>
      </Alert>
    );
  if (!review.data || !db)
    return <output>{t({ id: 'library.paginator.loading', message: 'Loading…' })}</output>;
  const value = review.data;
  return (
    <LocalizedRecipeInstallDialog
      open
      onOpenChange={(open) => {
        if (!open && !install.isPending) cancel();
      }}
      review={value}
      isLoading={install.isPending}
      errorMessage={
        install.isError
          ? actionFailureMessage(
              install.error,
              t({ id: 'extensions.error.installRecipe', message: 'Could not install the recipe.' }),
            )
          : null
      }
      onReviewText={cancel}
      onReviewUrl={cancel}
      onReviewFile={cancel}
      onConfirm={() => install.mutate(value)}
      onCancel={cancel}
    />
  );
}
