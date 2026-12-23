import { useLingui } from '@lingui/react/macro';
import {
  ContentFlagsGrid,
  ExtensionsPage,
  InstallProviderDialog,
  ManualPublisherKeyDialog,
  ProviderDetailPage,
  RecipeInstallDialog,
  RegistryImportDialog,
  UpdateReviewList,
  type ExtensionsPageProps,
  type InstallProviderDialogProps,
  type ManualPublisherKeyDialogProps,
  type ProviderDetailPageProps,
  type RecipeInstallDialogProps,
  type RegistryImportDialogProps,
} from '@app/extensions';
import type { ComponentProps } from 'react';

import { coreErrorMessage } from '../../../lib/core-error-copy.js';
import { extensionsPackageLabelsForLocale } from '../extensions-labels.js';

/**
 * The web extension surface mounts. Each wrapper resolves the extensions
 * package's label seam from the active catalog and passes it down.
 * `@app/extensions` keeps its English defaults for package tests and
 * catalog-less hosts.
 */
export function LocalizedExtensionsPage(props: ExtensionsPageProps) {
  const { i18n } = useLingui();
  const labels = extensionsPackageLabelsForLocale(i18n);
  return <ExtensionsPage {...props} labels={labels.page} />;
}

export function LocalizedProviderDetailPage(props: ProviderDetailPageProps) {
  const { i18n } = useLingui();
  const labels = extensionsPackageLabelsForLocale(i18n);
  return <ProviderDetailPage {...props} labels={labels.detail} />;
}

export function LocalizedInstallProviderDialog(props: InstallProviderDialogProps) {
  const { i18n } = useLingui();
  const labels = extensionsPackageLabelsForLocale(i18n);
  return <InstallProviderDialog {...props} labels={labels.install} />;
}

export function LocalizedRecipeInstallDialog(props: RecipeInstallDialogProps) {
  const { i18n } = useLingui();
  const labels = extensionsPackageLabelsForLocale(i18n);
  return <RecipeInstallDialog {...props} labels={labels.recipe} />;
}

export function LocalizedRegistryImportDialog(props: RegistryImportDialogProps) {
  const { i18n } = useLingui();
  const labels = extensionsPackageLabelsForLocale(i18n);
  return <RegistryImportDialog {...props} labels={labels.registry} />;
}

export function LocalizedManualPublisherKeyDialog(props: ManualPublisherKeyDialogProps) {
  const { i18n } = useLingui();
  const labels = extensionsPackageLabelsForLocale(i18n);
  const error =
    props.error === null
      ? null
      : {
          ...props.error,
          message: coreErrorMessage(props.error.code, props.error.message, props.error.details),
        };
  return <ManualPublisherKeyDialog {...props} error={error} labels={labels.manualKey} />;
}

export function LocalizedContentFlagsGrid(
  props: Omit<ComponentProps<typeof ContentFlagsGrid>, 'labels'>,
) {
  const { i18n } = useLingui();
  return (
    <ContentFlagsGrid {...props} labels={extensionsPackageLabelsForLocale(i18n).contentFlags} />
  );
}

export function LocalizedUpdateReviewList({
  check,
}: Pick<ComponentProps<typeof UpdateReviewList>, 'check'>) {
  const { i18n } = useLingui();
  const labels = extensionsPackageLabelsForLocale(i18n).page;
  return (
    <UpdateReviewList
      check={check}
      reasonLabels={labels.updateReviewReasons}
      permissionLabel={labels.permissionLabel}
      contentFlagNames={labels.contentFlagNames}
    />
  );
}
