import { useQueryClient } from '@tanstack/react-query';
import { LocalizedRecipeInstallDialog } from '@/features/extensions';
import { useRecipeInstall } from '@/lib/use-recipe-install.js';
import { useLocalDb } from '@/providers/local-db-provider.js';

export interface OnboardingRecipeDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/**
 * Desktop-only recipe install overlay for onboarding. Loaded lazily so web onboarding
 * never downloads the recipe install controller, extension UI or recipe schema.
 */
export function OnboardingRecipeDialog({ open, onOpenChange }: OnboardingRecipeDialogProps) {
  const db = useLocalDb();
  const queryClient = useQueryClient();
  const recipe = useRecipeInstall(db, queryClient, () => onOpenChange(false));

  return (
    <LocalizedRecipeInstallDialog
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen);
        if (!nextOpen) recipe.reset();
      }}
      review={recipe.review}
      ready={recipe.ready}
      isLoading={recipe.isLoading}
      errorMessage={recipe.error}
      onTrustKey={(key) => {
        recipe.trustKey(key);
      }}
      trustedKey={recipe.trustedKey}
      onReviewText={recipe.prepareText}
      onReviewUrl={recipe.prepareUrl}
      onReviewFile={recipe.prepareFile}
      onConfirm={recipe.confirm}
      onCancel={() => {
        recipe.reset();
        onOpenChange(false);
      }}
    />
  );
}
