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
import type { PublisherKeyTrustInfo, RecipeInstallReview } from '../core/index.js';
import { ContentFlagsGrid } from './ContentFlagsGrid.js';
import { KeyTrustPrompt } from './KeyTrustPrompt.js';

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
): string {
  if (authenticity.status !== 'verified') return 'Unverified — unsigned manual recipe';
  const base = `Verified Ed25519 (key ${authenticity.keyId}, revision ${authenticity.revision})`;
  if (keyTrust === null || keyTrust.status === 'official') return base;
  if (keyTrust.status === 'trusted-custom') return `${base} · custom key trusted out of band`;
  return `Signature valid Ed25519 (key ${authenticity.keyId}, revision ${authenticity.revision}) · publisher key unverified`;
}

function ReviewPanel({
  review,
  trustedKey,
}: {
  review: RecipeInstallReview;
  trustedKey: PublisherKeyTrustInfo | null | undefined;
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
          {review.previousVersion !== null ? ` (was v${review.previousVersion})` : ''}
        </p>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <Field label="Source">{review.sourceUrl}</Field>
        <Field label="Publisher">
          {review.authenticity.status === 'verified'
            ? `${review.authenticity.publisherId} (${review.authenticity.keyId})`
            : 'Unverified'}
        </Field>
        <Field label="Signature">
          <span data-testid="recipe-signature">{signatureText(authenticity, keyTrust)}</span>
        </Field>
        <Field label="Permissions">{review.permissions.join(', ') || 'None declared'}</Field>
        <Field label="Updates">{review.manifestUrl ?? 'Manual (paste or file)'}</Field>
        <Field label="Version">
          {review.previousVersion !== null
            ? `${review.previousVersion} → ${review.version}`
            : review.version}
        </Field>
        <Field label="Languages">{review.languages.join(', ') || '—'}</Field>
        <Field label="Capabilities">{review.capabilities.join(', ') || '—'}</Field>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">Network domains</dt>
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
          <dt className="text-muted-foreground">Checksum (SHA-256, integrity only)</dt>
          <dd>
            <code className="break-all text-xs" data-testid="recipe-checksum">
              {review.checksum}
            </code>
          </dd>
        </div>
      </dl>
      <div>
        <p className="mb-2 text-sm text-muted-foreground">Content flags</p>
        <ContentFlagsGrid flags={review.contentFlags} />
      </div>
    </ListRow>
  );
}

function DiffPanel({ review }: { review: RecipeInstallReview }) {
  const diff = review.update;
  if (diff === null) return null;
  return (
    <div className="flex flex-col gap-3" data-testid="recipe-update-diff">
      {diff.domainChange ? (
        <Alert variant="destructive">
          <AlertTitle>Network domains changed</AlertTitle>
          <AlertDescription>
            Review the hosts this update can reach before applying it.
          </AlertDescription>
        </Alert>
      ) : null}
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {diff.version !== null ? (
          <Field label="Version">{`${diff.version.from} → ${diff.version.to}`}</Field>
        ) : null}
        {diff.domainsAdded.length > 0 ? (
          <Field label="Domains added">{diff.domainsAdded.join(', ')}</Field>
        ) : null}
        {diff.domainsRemoved.length > 0 ? (
          <Field label="Domains removed">{diff.domainsRemoved.join(', ')}</Field>
        ) : null}
        {diff.capabilitiesAdded.length > 0 ? (
          <Field label="Capabilities added">{diff.capabilitiesAdded.join(', ')}</Field>
        ) : null}
        {diff.capabilitiesRemoved.length > 0 ? (
          <Field label="Capabilities removed">{diff.capabilitiesRemoved.join(', ')}</Field>
        ) : null}
        {diff.languagesAdded.length > 0 ? (
          <Field label="Languages added">{diff.languagesAdded.join(', ')}</Field>
        ) : null}
        {diff.languagesRemoved.length > 0 ? (
          <Field label="Languages removed">{diff.languagesRemoved.join(', ')}</Field>
        ) : null}
        {diff.contentFlagChanges.length > 0 ? (
          <Field label="Content flags changed">
            {diff.contentFlagChanges
              .map(
                (change) =>
                  `${change.flag}: ${change.from ? 'yes' : 'no'} → ${change.to ? 'yes' : 'no'}`,
              )
              .join('; ')}
          </Field>
        ) : null}
      </dl>
      {!diff.changed ? (
        <p className="text-sm text-muted-foreground">
          No user-visible changes. Confirming still replaces the stored document.
        </p>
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
}: {
  readonly jsonRef: RefObject<HTMLTextAreaElement | null>;
  readonly urlRef: RefObject<HTMLInputElement | null>;
  readonly ready: boolean;
  readonly isLoading: boolean;
  readonly onReviewFile: (file: File) => void;
  readonly onReviewUrl: (url: string) => void;
}) {
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="recipe-json">Recipe JSON</Label>
        <Textarea
          id="recipe-json"
          ref={jsonRef}
          defaultValue=""
          variant="mono"
          placeholder='{"schemaVersion":1,"id":"my-recipe", …}'
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="recipe-file">Recipe file</Label>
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
        <Label htmlFor="recipe-url">Recipe URL</Label>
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
            Load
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
}: {
  readonly review: RecipeInstallReview;
  readonly trustedKey: PublisherKeyTrustInfo | null | undefined;
  readonly onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  readonly isLoading: boolean;
  readonly contentNoMatchNotice?: ReactNode;
}) {
  const keyTrust = resolvedKeyTrust(review, trustedKey);
  return (
    <>
      <ReviewPanel review={review} trustedKey={trustedKey} />
      {keyTrust !== null && keyTrust.status !== 'official' ? (
        <KeyTrustPrompt
          trust={keyTrust}
          {...(onTrustKey !== undefined ? { onTrustKey } : {})}
          isBusy={isLoading}
        />
      ) : null}
      <DiffPanel review={review} />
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
}) {
  return (
    <div className="flex flex-col gap-4 py-1.5">
      {reinstall !== null && reinstall !== undefined ? (
        <Alert data-testid="recipe-reinstall-notice">
          <AlertTitle>Reinstall {reinstall.providerName}</AlertTitle>
          <AlertDescription>
            Choose a signed recipe for this same provider. It must pass publisher verification,
            including a fingerprint check for a key this device has not seen. Nothing changes until
            you confirm.
          </AlertDescription>
        </Alert>
      ) : null}
      {errorMessage !== null ? (
        <Alert variant="destructive">
          <AlertTitle>Recipe rejected</AlertTitle>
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
        />
      ) : (
        <RecipeReviewExtras
          review={review}
          trustedKey={trustedKey}
          {...(onTrustKey !== undefined ? { onTrustKey } : {})}
          isLoading={isLoading}
          contentNoMatchNotice={contentNoMatchNotice}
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
}: {
  readonly review: RecipeInstallReview | null;
  readonly ready: boolean;
  readonly isLoading: boolean;
  readonly isUpdate: boolean;
  readonly jsonRef: RefObject<HTMLTextAreaElement | null>;
  readonly onReviewText: (text: string) => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  if (review === null) {
    return (
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={isLoading}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={() => onReviewText(jsonRef.current?.value ?? '')}
          disabled={isLoading || !ready}
        >
          {!ready ? 'Loading…' : isLoading ? 'Reviewing…' : 'Review recipe'}
        </Button>
      </DialogFooter>
    );
  }
  return (
    <DialogFooter>
      <Button type="button" variant="ghost" onClick={onCancel} disabled={isLoading}>
        Cancel
      </Button>
      <Button type="button" onClick={() => onConfirm()} disabled={isLoading}>
        {isLoading ? 'Applying…' : isUpdate ? 'Apply update' : 'Confirm install'}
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
}: RecipeInstallDialogProps) {
  const jsonRef = useRef<HTMLTextAreaElement | null>(null);
  const urlRef = useRef<HTMLInputElement | null>(null);
  const isUpdate = review?.state === 'update';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogContent size="lg" data-testid="recipe-install-dialog">
        <DialogHeader>
          <DialogTitle>{isUpdate ? 'Review recipe update' : 'Install recipe'}</DialogTitle>
          <DialogDescription>
            A recipe is validated data, never code. Review its name, source, version, domains,
            languages, content flags, capabilities and checksum before anything is installed.
          </DialogDescription>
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
        />
      </DialogContent>
    </Dialog>
  );
}
