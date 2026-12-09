import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  ListRow,
} from '@app/design-system';
import { useRef, type ReactNode, type RefObject } from 'react';
import type { RecipeInstallReview } from '../core/index.js';
import { ContentFlagsGrid } from './ContentFlagsGrid.js';

export interface RecipeInstallDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  review: RecipeInstallReview | null;
  /** False while the local database is still opening; review actions stay disabled. */
  ready?: boolean;
  isLoading: boolean;
  errorMessage: string | null;
  onReviewText: (text: string) => void;
  onReviewUrl: (url: string) => void;
  onReviewFile: (file: File) => void;
  onConfirm: (approvedForWeb: boolean) => void;
  onCancel: () => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function ReviewPanel({ review }: { review: RecipeInstallReview }) {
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
        <textarea
          id="recipe-json"
          ref={jsonRef}
          defaultValue=""
          spellCheck={false}
          placeholder='{"schemaVersion":1,"id":"my-recipe", …}'
          className="min-h-32 w-full rounded-control border border-border bg-background px-3 py-2 font-mono text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
  onReviewText,
  onReviewUrl,
  onReviewFile,
  onConfirm,
  onCancel,
}: RecipeInstallDialogProps) {
  const jsonRef = useRef<HTMLTextAreaElement | null>(null);
  const urlRef = useRef<HTMLInputElement | null>(null);
  const approveRef = useRef<HTMLInputElement | null>(null);

  const isUpdate = review?.state === 'update';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="recipe-install-dialog">
        <DialogHeader>
          <DialogTitle>{isUpdate ? 'Review recipe update' : 'Install recipe'}</DialogTitle>
          <DialogDescription>
            A recipe is validated data, never code. Review its name, source, version, domains,
            languages, content flags, capabilities and checksum before anything is installed.
          </DialogDescription>
        </DialogHeader>

        <div
          data-testid="recipe-install-body"
          className="scroll-fade-y flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-1.5 scroll-p-2"
        >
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
            <>
              <ReviewPanel review={review} />
              <DiffPanel review={review} />
              <label className="flex items-start gap-2 text-sm" htmlFor="recipe-approve-web">
                <input
                  id="recipe-approve-web"
                  ref={approveRef}
                  type="checkbox"
                  defaultChecked={review.approvedForWeb}
                  className="mt-0.5"
                />
                <span>
                  Allow this recipe to run on the web. Electron runs any installed recipe; on the
                  web an unapproved recipe stays unavailable until you allow it.
                </span>
              </label>
            </>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={isLoading}>
            Cancel
          </Button>
          {review === null ? (
            <Button
              type="button"
              onClick={() => onReviewText(jsonRef.current?.value ?? '')}
              disabled={isLoading || !ready}
            >
              {!ready ? 'Loading…' : isLoading ? 'Reviewing…' : 'Review recipe'}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={() => onConfirm(approveRef.current?.checked ?? false)}
              disabled={isLoading}
            >
              {isLoading ? 'Applying…' : isUpdate ? 'Apply update' : 'Confirm install'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
