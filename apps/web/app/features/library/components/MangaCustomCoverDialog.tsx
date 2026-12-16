import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';

export interface MangaCustomCoverDialogProps {
  readonly open: boolean;
  readonly initialUrl?: string;
  readonly hasCustomCover: boolean;
  readonly isSaving?: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (url: string) => Promise<void> | void;
  onReset: () => Promise<void> | void;
}

function validateCoverUrl(value: string, i18n: I18n): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return i18n._(msg({ id: 'detail.cover.emptyUrl', message: 'Enter an image URL.' }));
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return i18n._(
        msg({
          id: 'detail.cover.protocol',
          message: 'Cover image URL must start with http:// or https://.',
        }),
      );
    }
    return undefined;
  } catch {
    return i18n._(
      msg({ id: 'detail.cover.invalidUrl', message: 'Enter a valid cover image URL.' }),
    );
  }
}

export function MangaCustomCoverDialog(props: MangaCustomCoverDialogProps) {
  return (
    <LocaleScope>
      <LocalizedMangaCustomCoverDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedMangaCustomCoverDialog({
  open,
  initialUrl,
  hasCustomCover,
  isSaving = false,
  onOpenChange,
  onSave,
  onReset,
}: MangaCustomCoverDialogProps) {
  const { t, i18n } = useLingui();
  const [value, setValue] = useState(initialUrl ?? '');
  const [error, setError] = useState<string | undefined>();

  if (!open) return null;

  /**
   * Saving or resetting the cover is a user's save: the caller's mutation reports
   * a failure with its toast, so a rejection keeps the dialog open and shows
   * nothing here. Only a URL that fails validation is explained inline.
   */
  function run(action: () => Promise<void> | void): void {
    setError(undefined);
    void Promise.resolve(action()).catch(() => undefined);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{t({ id: 'detail.customCover', message: 'Custom cover' })}</DialogTitle>
          <DialogDescription>
            {t({
              id: 'detail.cover.description',
              message:
                'Paste an image URL to use your own cover. The override stays on this device.',
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <Label htmlFor="custom-cover-url">
            {t({ id: 'detail.cover.urlLabel', message: 'Cover image URL' })}
          </Label>
          <Input
            id="custom-cover-url"
            type="url"
            inputMode="url"
            placeholder="https://example.com/cover.jpg"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(undefined);
            }}
          />
          {error !== undefined ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          {hasCustomCover ? (
            <Button type="button" variant="ghost" disabled={isSaving} onClick={() => run(onReset)}>
              {t({ id: 'detail.cover.reset', message: 'Reset to provider cover' })}
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t({ id: 'sync.cancel', message: 'Cancel' })}
          </Button>
          <Button
            type="button"
            disabled={isSaving}
            onClick={() => {
              const validationError = validateCoverUrl(value, i18n);
              if (validationError !== undefined) {
                setError(validationError);
                return;
              }
              run(() => onSave(value.trim()));
            }}
          >
            {t({ id: 'detail.cover.save', message: 'Save cover' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
