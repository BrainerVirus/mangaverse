import { useRef } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  SettingsSection,
  useStateReducer,
} from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { useQueryClient } from '@tanstack/react-query';
import { CircleCheck, TriangleAlert } from '@app/design-system/icons';

import { FileInput } from '@/components/LocalizedChrome.js';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';
import { LocalizedRecipeInstallDialog } from '@/features/extensions';
import { useRecipeInstall } from '@/lib/use-recipe-install.js';

import { NightlyRecipeTester } from './NightlyRecipeTester.js';

interface InstallState {
  readonly name: string;
  readonly isInstalled: boolean;
  /** Incremented whenever a new file is chosen so the tester resets its state cleanly. */
  readonly fileGeneration: number;
}

/** Checks a recipe file. Desktop can also install it; nightly web can test it via the gateway. */
export function LocalRecipe({ db }: { readonly db: LocalDataHandle | null }) {
  const { t } = useLingui();
  const canInstall = hasDesktopBridge();
  const [{ name, isInstalled, fileGeneration }, update] = useStateReducer(
    (previous: InstallState, patch: Partial<InstallState>) => ({ ...previous, ...patch }),
    { name: '', isInstalled: false, fileGeneration: 0 },
  );
  const liveTestControllerRef = useRef<AbortController | null>(null);
  const recipe = useRecipeInstall(db, useQueryClient(), () => update({ isInstalled: true }));
  const { review, error } = recipe;
  const isReviewing = canInstall && review !== null;
  return (
    <SettingsSection
      title={t({ id: 'developer.recipe.title', message: 'Your own recipe' })}
      description={
        canInstall
          ? t({
              id: 'developer.recipe.desktop',
              message:
                'Choose a recipe file to check it and install it. After you change the file, choose it again to see what changed.',
            })
          : t({
              id: 'developer.recipe.web',
              message:
                'Choose a recipe file to check it and run live test requests through the nightly gateway for allowed sites. To install and read with it, use the desktop app.',
            })
      }
    >
      <div className="flex flex-col gap-4">
        <FileInput
          accept="application/json,.json"
          triggerLabel={t({ id: 'developer.recipe.choose', message: 'Choose recipe file' })}
          disabled={!recipe.ready || recipe.isLoading}
          showList={false}
          value={[]}
          onValueChange={([file]) => {
            if (file === undefined) return;
            liveTestControllerRef.current?.abort();
            liveTestControllerRef.current = null;
            update({ isInstalled: false, fileGeneration: fileGeneration + 1 });
            recipe.reset();
            recipe.prepareFile(file);
          }}
        />
        {error !== null && !isReviewing ? (
          <Alert variant="destructive">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>
              {t({ id: 'developer.recipe.invalid', message: 'This recipe has a problem' })}
            </AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {!canInstall && review !== null ? (
          <>
            <Alert>
              <CircleCheck aria-hidden="true" />
              <AlertTitle>
                {t({ id: 'developer.recipe.valid', message: 'The recipe is valid' })}
              </AlertTitle>
              <AlertDescription>
                {review.name} {review.version} · {review.domains.join(', ')}
              </AlertDescription>
            </Alert>
            <NightlyRecipeTester
              key={`${review.checksum}-${fileGeneration}`}
              review={review}
              controllerRef={liveTestControllerRef}
            />
          </>
        ) : null}
        {isInstalled ? (
          <Alert>
            <CircleCheck aria-hidden="true" />
            <AlertTitle>
              {t({ id: 'developer.recipe.installed', message: `${name} is installed` })}
            </AlertTitle>
          </Alert>
        ) : null}
      </div>
      <LocalizedRecipeInstallDialog
        open={isReviewing}
        onOpenChange={(open) => {
          if (!open) recipe.reset();
        }}
        review={review}
        ready={recipe.ready}
        isLoading={recipe.isLoading}
        errorMessage={error}
        onReviewText={recipe.prepareText}
        onReviewUrl={recipe.prepareUrl}
        onReviewFile={recipe.prepareFile}
        onTrustKey={recipe.trustKey}
        trustedKey={recipe.trustedKey}
        onConfirm={() => {
          update({ name: review?.name ?? '' });
          recipe.confirm();
        }}
        onCancel={recipe.reset}
      />
    </SettingsSection>
  );
}
