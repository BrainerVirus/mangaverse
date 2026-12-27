import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  ListRow,
  Textarea,
} from '@app/design-system';
import { useRef, type ReactNode, type RefObject } from 'react';
import type {
  PublisherKeyTrustInfo,
  PublisherKeyTrustStatus,
  RecipeInstallAuthenticity,
  RecipeInstallReview,
} from '../core/index.js';
import {
  ContentFlagsGrid,
  DEFAULT_CONTENT_FLAGS_GRID_LABELS,
  type ContentFlagsGridLabels,
} from './ContentFlagsGrid.js';
import {
  DEFAULT_KEY_TRUST_PROMPT_LABELS,
  KeyTrustPrompt,
  type KeyTrustPromptLabels,
} from './KeyTrustPrompt.js';
import { withLabelDefaults } from './label-defaults.js';
import { defaultCapabilityLabel, defaultPermissionLabel } from './provider-data-labels.js';
import { recipeCapabilityKey } from '../core/recipe-manifest.js';

export type RecipeContentFlag = 'nsfw' | 'suggestive' | 'violence';

export interface RecipeInstallDialogLabels {
  readonly keyTrust: KeyTrustPromptLabels;
  readonly contentFlags: ContentFlagsGridLabels;
  readonly installRecipeTitle: string;
  readonly reviewUpdateTitle: string;
  readonly description: string;
  readonly close: string;
  readonly recipeJson: string;
  readonly recipeFile: string;
  readonly recipeUrl: string;
  readonly load: string;
  readonly cancel: string;
  readonly loading: string;
  readonly reviewing: string;
  readonly reviewRecipe: string;
  readonly applying: string;
  readonly applyUpdate: string;
  readonly confirmInstall: string;
  readonly recipeRejectedTitle: string;
  readonly reinstallTitle: (providerName: string) => string;
  readonly reinstallBody: string;
  readonly source: string;
  readonly publisher: string;
  readonly unverified: string;
  readonly signature: string;
  readonly permissions: string;
  readonly permissionLabel: (key: string) => string;
  readonly capabilityLabel: (key: string) => string;
  readonly noneDeclared: string;
  readonly updates: string;
  readonly manualUpdates: string;
  readonly desktopOnly: string;
  readonly version: string;
  readonly languages: string;
  readonly capabilities: string;
  readonly networkDomains: string;
  readonly checksum: string;
  readonly contentFlagsTitle: string;
  readonly wasVersion: (version: string) => string;
  readonly signatureText: (
    status: RecipeInstallAuthenticity['status'],
    keyId: string | undefined,
    revision: number | undefined,
    keyTrust: PublisherKeyTrustStatus | undefined,
  ) => string;
  readonly domainsChangedTitle: string;
  readonly domainsChangedBody: string;
  readonly domainsAdded: string;
  readonly domainsRemoved: string;
  readonly capabilitiesAdded: string;
  readonly capabilitiesRemoved: string;
  readonly languagesAdded: string;
  readonly languagesRemoved: string;
  readonly contentFlagsChanged: string;
  readonly contentFlagChange: (flag: RecipeContentFlag, from: boolean, to: boolean) => string;
  readonly noVisibleChanges: string;
}

function defaultRecipeSignatureText(
  status: RecipeInstallAuthenticity['status'],
  keyId: string | undefined,
  revision: number | undefined,
  keyTrust: PublisherKeyTrustStatus | undefined,
): string {
  if (status !== 'verified') return 'Unverified — unsigned manual recipe';
  const base = `Verified Ed25519 (key ${keyId}, revision ${revision})`;
  if (keyTrust === undefined || keyTrust === 'official') return base;
  if (keyTrust === 'trusted-custom') return `${base} · custom key trusted out of band`;
  return `Signature valid Ed25519 (key ${keyId}, revision ${revision}) · publisher key unverified`;
}

export const DEFAULT_RECIPE_INSTALL_DIALOG_LABELS: RecipeInstallDialogLabels = {
  keyTrust: DEFAULT_KEY_TRUST_PROMPT_LABELS,
  contentFlags: DEFAULT_CONTENT_FLAGS_GRID_LABELS,
  installRecipeTitle: 'Install recipe',
  reviewUpdateTitle: 'Review recipe update',
  close: 'Close',
  description:
    'A recipe is validated data, never code. Review its name, source, version, domains, languages, content flags, capabilities and checksum before anything is installed.',
  recipeJson: 'Recipe JSON',
  recipeFile: 'Recipe file',
  recipeUrl: 'Recipe URL',
  load: 'Load',
  cancel: 'Cancel',
  loading: 'Loading…',
  reviewing: 'Reviewing…',
  reviewRecipe: 'Review recipe',
  applying: 'Applying…',
  applyUpdate: 'Apply update',
  confirmInstall: 'Confirm install',
  recipeRejectedTitle: 'Recipe rejected',
  reinstallTitle: (providerName) => `Reinstall ${providerName}`,
  reinstallBody:
    'Choose a signed recipe for this same provider. It must pass publisher verification, including a fingerprint check for a key this device has not seen. Nothing changes until you confirm.',
  source: 'Source',
  publisher: 'Publisher',
  unverified: 'Unverified',
  signature: 'Signature',
  permissions: 'Permissions',
  permissionLabel: defaultPermissionLabel,
  capabilityLabel: defaultCapabilityLabel,
  noneDeclared: 'None declared',
  updates: 'Updates',
  manualUpdates: 'Manual (paste or file)',
  desktopOnly: 'Desktop only',
  version: 'Version',
  languages: 'Languages',
  capabilities: 'Capabilities',
  networkDomains: 'Network domains',
  checksum: 'Checksum (SHA-256, integrity only)',
  contentFlagsTitle: 'Content flags',
  wasVersion: (version) => ` (was v${version})`,
  signatureText: defaultRecipeSignatureText,
  domainsChangedTitle: 'Network domains changed',
  domainsChangedBody: 'Review the hosts this update can reach before applying it.',
  domainsAdded: 'Domains added',
  domainsRemoved: 'Domains removed',
  capabilitiesAdded: 'Capabilities added',
  capabilitiesRemoved: 'Capabilities removed',
  languagesAdded: 'Languages added',
  languagesRemoved: 'Languages removed',
  contentFlagsChanged: 'Content flags changed',
  contentFlagChange: (flag, from, to) => `${flag}: ${from ? 'yes' : 'no'} → ${to ? 'yes' : 'no'}`,
  noVisibleChanges: 'No user-visible changes. Confirming still replaces the stored document.',
};

export interface RecipeInstallDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  review: RecipeInstallReview | null;
  /** False while the local database is still opening; review actions stay disabled. */
  ready?: boolean;
  isLoading: boolean;
  errorMessage: string | null;
  /** Typed content-selection no-match warning rendered with the review. */
  contentNoMatchNotice?: ReactNode;
  /** Explicit out-of-band key verification, separate from install confirmation. */
  onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  /** Updated key trust after the explicit trust action succeeded. */
  trustedKey?: PublisherKeyTrustInfo | null;
  onReviewText: (text: string) => void;
  onReviewUrl: (url: string) => void;
  onReviewFile: (file: File) => void;
  onConfirm: () => void;
  onCancel: () => void;
  /**
   * S15 reinstall of an unverified, held or revoked provider: the review must be
   * a signed recipe for this same provider that passes full verification.
   */
  reinstall?: { readonly providerName: string } | null;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<RecipeInstallDialogLabels> | undefined;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function resolvedKeyTrust(
  review: RecipeInstallReview,
  trustedKey: PublisherKeyTrustInfo | null | undefined,
): PublisherKeyTrustInfo | null {
  if (review.authenticity.status !== 'verified') return null;
  const current = review.authenticity.keyTrust;
  if (
    trustedKey !== null &&
    trustedKey !== undefined &&
    trustedKey.publisherId === current.publisherId &&
    trustedKey.keyId === current.keyId &&
    trustedKey.fingerprint === current.fingerprint
  ) {
    return trustedKey;
  }
  return current;
}

function signatureText(
  authenticity: RecipeInstallReview['authenticity'],
  keyTrust: PublisherKeyTrustInfo | null,
  labels: RecipeInstallDialogLabels,
): string {
  if (authenticity.status !== 'verified') {
    return labels.signatureText(authenticity.status, undefined, undefined, keyTrust?.status);
  }
  return labels.signatureText(
    authenticity.status,
    authenticity.keyId,
    authenticity.revision,
    keyTrust?.status,
  );
}

function ReviewPanel({
  review,
  trustedKey,
  labels,
}: {
  review: RecipeInstallReview;
  trustedKey: PublisherKeyTrustInfo | null | undefined;
  labels: RecipeInstallDialogLabels;
}) {
  const keyTrust = resolvedKeyTrust(review, trustedKey);
  const authenticity = review.authenticity;
  return (
    <ListRow
      tone="outline"
      padding="md"
      className="flex flex-col gap-4"
      data-testid="recipe-review"
    >
      <div>
        <p className="font-medium">{review.name}</p>
        <p className="text-sm text-muted-foreground">
          {review.providerId} · v{review.version}
          {review.previousVersion !== null ? labels.wasVersion(review.previousVersion) : ''}
          {review.desktopOnly ? ` · ${labels.desktopOnly}` : ''}
        </p>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <Field label={labels.source}>{review.sourceUrl}</Field>
        <Field label={labels.publisher}>
          {review.authenticity.status === 'verified'
            ? `${review.authenticity.publisherId} (${review.authenticity.keyId})`
            : labels.unverified}
        </Field>
        <Field label={labels.signature}>
          <span data-testid="recipe-signature">
            {signatureText(authenticity, keyTrust, labels)}
          </span>
        </Field>
        <Field label={labels.permissions}>
          {review.permissions.map(labels.permissionLabel).join(', ') || labels.noneDeclared}
        </Field>
        <Field label={labels.updates}>{review.manifestUrl ?? labels.manualUpdates}</Field>
        <Field label={labels.version}>
          {review.previousVersion !== null
            ? `${review.previousVersion} → ${review.version}`
            : review.version}
        </Field>
        <Field label={labels.languages}>{review.languages.join(', ') || '—'}</Field>
        <Field label={labels.capabilities}>
          {[...new Set(review.capabilities.map(recipeCapabilityKey))]
            .map(labels.capabilityLabel)
            .join(', ') || '—'}
        </Field>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">{labels.networkDomains}</dt>
          <dd>
            <ul className="list-disc pl-5">
              {review.domains.map((domain) => (
                <li key={domain} className="break-all">
                  {domain}
                </li>
              ))}
            </ul>
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">{labels.checksum}</dt>
          <dd>
            <code className="break-all text-xs" data-testid="recipe-checksum">
              {review.checksum}
            </code>
          </dd>
        </div>
      </dl>
      <div>
        <p className="mb-2 text-sm text-muted-foreground">{labels.contentFlagsTitle}</p>
        <ContentFlagsGrid flags={review.contentFlags} labels={labels.contentFlags} />
      </div>
    </ListRow>
  );
}

function DiffPanel({
  review,
  labels,
}: {
  review: RecipeInstallReview;
  labels: RecipeInstallDialogLabels;
}) {
  const diff = review.update;
  if (diff === null) return null;
  return (
    <div className="flex flex-col gap-3" data-testid="recipe-update-diff">
      {diff.domainChange ? (
        <Alert variant="destructive">
          <AlertTitle>{labels.domainsChangedTitle}</AlertTitle>
          <AlertDescription>{labels.domainsChangedBody}</AlertDescription>
        </Alert>
      ) : null}
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {diff.version !== null ? (
          <Field label={labels.version}>{`${diff.version.from} → ${diff.version.to}`}</Field>
        ) : null}
        {diff.domainsAdded.length > 0 ? (
          <Field label={labels.domainsAdded}>{diff.domainsAdded.join(', ')}</Field>
        ) : null}
        {diff.domainsRemoved.length > 0 ? (
          <Field label={labels.domainsRemoved}>{diff.domainsRemoved.join(', ')}</Field>
        ) : null}
        {diff.capabilitiesAdded.length > 0 ? (
          <Field label={labels.capabilitiesAdded}>
            {[...new Set(diff.capabilitiesAdded.map(recipeCapabilityKey))]
              .map(labels.capabilityLabel)
              .join(', ')}
          </Field>
        ) : null}
        {diff.capabilitiesRemoved.length > 0 ? (
          <Field label={labels.capabilitiesRemoved}>
            {[...new Set(diff.capabilitiesRemoved.map(recipeCapabilityKey))]
              .map(labels.capabilityLabel)
              .join(', ')}
          </Field>
        ) : null}
        {diff.languagesAdded.length > 0 ? (
          <Field label={labels.languagesAdded}>{diff.languagesAdded.join(', ')}</Field>
        ) : null}
        {diff.languagesRemoved.length > 0 ? (
          <Field label={labels.languagesRemoved}>{diff.languagesRemoved.join(', ')}</Field>
        ) : null}
        {diff.contentFlagChanges.length > 0 ? (
          <Field label={labels.contentFlagsChanged}>
            {diff.contentFlagChanges
              .map((change) => labels.contentFlagChange(change.flag, change.from, change.to))
              .join('; ')}
          </Field>
        ) : null}
      </dl>
      {!diff.changed ? (
        <p className="text-sm text-muted-foreground">{labels.noVisibleChanges}</p>
      ) : null}
    </div>
  );
}

/** The paste/file/URL inputs shown before a review exists. */
function InstallFields({
  jsonRef,
  urlRef,
  ready,
  isLoading,
  onReviewFile,
  onReviewUrl,
  labels,
}: {
  readonly jsonRef: RefObject<HTMLTextAreaElement | null>;
  readonly urlRef: RefObject<HTMLInputElement | null>;
  readonly ready: boolean;
  readonly isLoading: boolean;
  readonly onReviewFile: (file: File) => void;
  readonly onReviewUrl: (url: string) => void;
  readonly labels: RecipeInstallDialogLabels;
}) {
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="recipe-json">{labels.recipeJson}</Label>
        <Textarea
          id="recipe-json"
          ref={jsonRef}
          defaultValue=""
          variant="mono"
          placeholder='{"schemaVersion":1,"id":"my-recipe", …}'
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="recipe-file">{labels.recipeFile}</Label>
        <Input
          id="recipe-file"
          type="file"
          accept=".json,application/json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file !== undefined) onReviewFile(file);
          }}
          disabled={isLoading || !ready}
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="recipe-url">{labels.recipeUrl}</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="recipe-url"
            ref={urlRef}
            type="url"
            className="min-w-48 flex-1"
            placeholder="https://example.com/recipe.json"
            disabled={isLoading}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => onReviewUrl(urlRef.current?.value.trim() ?? '')}
            disabled={isLoading || !ready}
          >
            {labels.load}
          </Button>
        </div>
      </div>
    </>
  );
}

function RecipeReviewExtras({
  review,
  trustedKey,
  onTrustKey,
  isLoading,
  contentNoMatchNotice,
  labels,
}: {
  readonly review: RecipeInstallReview;
  readonly trustedKey: PublisherKeyTrustInfo | null | undefined;
  readonly onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  readonly isLoading: boolean;
  readonly contentNoMatchNotice?: ReactNode;
  readonly labels: RecipeInstallDialogLabels;
}) {
  const keyTrust = resolvedKeyTrust(review, trustedKey);
  return (
    <>
      <ReviewPanel review={review} trustedKey={trustedKey} labels={labels} />
      {keyTrust !== null && keyTrust.status !== 'official' ? (
        <KeyTrustPrompt
          trust={keyTrust}
          {...(onTrustKey !== undefined ? { onTrustKey } : {})}
          isBusy={isLoading}
          labels={labels.keyTrust}
        />
      ) : null}
      <DiffPanel review={review} labels={labels} />
      {contentNoMatchNotice}
    </>
  );
}

function RecipeBody({
  errorMessage,
  review,
  trustedKey,
  jsonRef,
  urlRef,
  ready,
  isLoading,
  onTrustKey,
  contentNoMatchNotice,
  reinstall,
  onReviewFile,
  onReviewUrl,
  labels,
}: {
  readonly errorMessage: string | null;
  readonly review: RecipeInstallReview | null;
  readonly trustedKey: PublisherKeyTrustInfo | null | undefined;
  readonly jsonRef: RefObject<HTMLTextAreaElement | null>;
  readonly urlRef: RefObject<HTMLInputElement | null>;
  readonly ready: boolean;
  readonly isLoading: boolean;
  readonly onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  readonly contentNoMatchNotice?: ReactNode;
  readonly reinstall: RecipeInstallDialogProps['reinstall'];
  readonly onReviewFile: (file: File) => void;
  readonly onReviewUrl: (url: string) => void;
  readonly labels: RecipeInstallDialogLabels;
}) {
  return (
    <div className="flex flex-col gap-4 py-1.5">
      {reinstall !== null && reinstall !== undefined ? (
        <Alert data-testid="recipe-reinstall-notice">
          <AlertTitle>{labels.reinstallTitle(reinstall.providerName)}</AlertTitle>
          <AlertDescription>{labels.reinstallBody}</AlertDescription>
        </Alert>
      ) : null}
      {errorMessage !== null ? (
        <Alert variant="destructive">
          <AlertTitle>{labels.recipeRejectedTitle}</AlertTitle>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      {review === null ? (
        <InstallFields
          jsonRef={jsonRef}
          urlRef={urlRef}
          ready={ready}
          isLoading={isLoading}
          onReviewFile={onReviewFile}
          onReviewUrl={onReviewUrl}
          labels={labels}
        />
      ) : (
        <RecipeReviewExtras
          review={review}
          trustedKey={trustedKey}
          {...(onTrustKey !== undefined ? { onTrustKey } : {})}
          isLoading={isLoading}
          contentNoMatchNotice={contentNoMatchNotice}
          labels={labels}
        />
      )}
    </div>
  );
}

function RecipeFooter({
  review,
  ready,
  isLoading,
  isUpdate,
  jsonRef,
  onReviewText,
  onConfirm,
  onCancel,
  labels,
}: {
  readonly review: RecipeInstallReview | null;
  readonly ready: boolean;
  readonly isLoading: boolean;
  readonly isUpdate: boolean;
  readonly jsonRef: RefObject<HTMLTextAreaElement | null>;
  readonly onReviewText: (text: string) => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly labels: RecipeInstallDialogLabels;
}) {
  if (review === null) {
    return (
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={isLoading}>
          {labels.cancel}
        </Button>
        <Button
          type="button"
          onClick={() => onReviewText(jsonRef.current?.value ?? '')}
          disabled={isLoading || !ready}
        >
          {!ready ? labels.loading : isLoading ? labels.reviewing : labels.reviewRecipe}
        </Button>
      </DialogFooter>
    );
  }
  return (
    <DialogFooter>
      <Button type="button" variant="ghost" onClick={onCancel} disabled={isLoading}>
        {labels.cancel}
      </Button>
      <Button type="button" onClick={() => onConfirm()} disabled={isLoading}>
        {isLoading ? labels.applying : isUpdate ? labels.applyUpdate : labels.confirmInstall}
      </Button>
    </DialogFooter>
  );
}

/**
 * Reviews one recipe document before anything is stored. A recipe with the same
 * id as an installed provider is an update: the diff is shown and must be
 * confirmed. Nothing installs until the user confirms.
 */
export function RecipeInstallDialog({
  open,
  onOpenChange,
  review,
  ready = true,
  isLoading,
  errorMessage,
  contentNoMatchNotice,
  onTrustKey,
  trustedKey,
  onReviewText,
  onReviewUrl,
  onReviewFile,
  onConfirm,
  onCancel,
  reinstall = null,
  labels,
}: RecipeInstallDialogProps) {
  const copy = withLabelDefaults(DEFAULT_RECIPE_INSTALL_DIALOG_LABELS, labels);
  const jsonRef = useRef<HTMLTextAreaElement | null>(null);
  const urlRef = useRef<HTMLInputElement | null>(null);
  const isUpdate = review?.state === 'update';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogContent size="lg" data-testid="recipe-install-dialog" closeLabel={copy.close}>
        <DialogHeader>
          <DialogTitle>{isUpdate ? copy.reviewUpdateTitle : copy.installRecipeTitle}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        <DialogBody data-testid="recipe-install-body">
          <RecipeBody
            errorMessage={errorMessage}
            review={review}
            trustedKey={trustedKey}
            jsonRef={jsonRef}
            urlRef={urlRef}
            ready={ready}
            isLoading={isLoading}
            {...(onTrustKey !== undefined ? { onTrustKey } : {})}
            contentNoMatchNotice={contentNoMatchNotice}
            reinstall={reinstall}
            onReviewFile={onReviewFile}
            onReviewUrl={onReviewUrl}
            labels={copy}
          />
        </DialogBody>

        <RecipeFooter
          review={review}
          ready={ready}
          isLoading={isLoading}
          isUpdate={isUpdate}
          jsonRef={jsonRef}
          onReviewText={onReviewText}
          onConfirm={onConfirm}
          onCancel={onCancel}
          labels={copy}
        />
      </DialogContent>
    </Dialog>
  );
}
