import { useLingui } from '@lingui/react/macro';
import { msg } from '@lingui/core/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { Button, Input, Label, SettingsSection, useStateReducer } from '@app/design-system';
import { SaveStatus } from '@/components/LocalizedChrome';
import { clearanceHelperSettingsSchema, type ClearanceHelperSettings } from '@app/shared';

function helperError(draft: string): string | undefined {
  const parsed = clearanceHelperSettingsSchema.safeParse({ clearanceHelperUrl: draft });
  if (parsed.success) return undefined;
  return parsed.error.issues[0]?.message;
}

type ClearanceHelperSectionProps = Parameters<typeof LocalizedClearanceHelperSection>[0];

export function ClearanceHelperSection(props: ClearanceHelperSectionProps) {
  return (
    <LocaleScope>
      <LocalizedClearanceHelperSection {...props} />
    </LocaleScope>
  );
}

function LocalizedClearanceHelperSection({
  saved,
  saving,
  saveError = false,
  onApply,
  onRetryApply,
}: {
  saved: ClearanceHelperSettings;
  saving: boolean;
  saveError?: boolean;
  onApply: (settings: ClearanceHelperSettings) => void;
  onRetryApply?: () => void;
}) {
  const [draft, setDraft] = useStateReducer(
    (_previous: string, next: string) => next,
    saved.clearanceHelperUrl,
  );
  const { t, i18n } = useLingui();
  const parsed = clearanceHelperSettingsSchema.safeParse({ clearanceHelperUrl: draft });
  const normalized = parsed.success ? parsed.data.clearanceHelperUrl : '';
  const error = helperError(draft);
  const ready =
    parsed.success && normalized !== saved.clearanceHelperUrl && !saving
      ? { clearanceHelperUrl: normalized }
      : undefined;
  const status = saving
    ? i18n._(msg({ id: 'clearanceHelper.saving', message: `Applying helper setting…` }))
    : saved.clearanceHelperUrl !== ''
      ? i18n._(msg({ id: 'clearanceHelper.active', message: `Clearance helper active.` }))
      : i18n._(
          msg({
            id: 'clearanceHelper.off',
            message: `Clearance helper is off. Verification uses the built-in desktop window.`,
          }),
        );

  return (
    <SettingsSection
      title={t({ id: 'clearanceHelper.title', message: `Clearance helper` })}
      description={t({
        id: 'clearanceHelper.description',
        message: `Optional desktop-only. Use a FlareSolverr/Byparr-compatible helper for source verification instead of the built-in window. It receives only the original request URL and is never required.`,
      })}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready !== undefined) onApply(ready);
        }}
        className="flex flex-col gap-3"
      >
        <div className="grid gap-2">
          <Label htmlFor="clearance-helper-url">
            {t({ id: 'clearanceHelper.urlLabel', message: `Helper URL` })}
          </Label>
          <Input
            id="clearance-helper-url"
            type="url"
            value={draft}
            placeholder="http://127.0.0.1:8191"
            disabled={saving}
            aria-invalid={error !== undefined}
            aria-describedby={error === undefined ? undefined : 'clearance-helper-url-error'}
            onChange={(event) => setDraft(event.target.value)}
            className="w-full min-w-0 wrap-anywhere"
          />
          {error !== undefined ? (
            <p id="clearance-helper-url-error" className="text-sm wrap-anywhere text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="outline" disabled={ready === undefined}>
            {t({ id: 'clearanceHelper.apply', message: `Save helper URL` })}
          </Button>
          {saved.clearanceHelperUrl !== '' ? (
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => onApply({ clearanceHelperUrl: '' })}
            >
              {t({ id: 'clearanceHelper.disable', message: `Disable helper` })}
            </Button>
          ) : null}
          <SaveStatus
            state={saving ? 'saving' : saveError ? 'error' : 'idle'}
            {...(saveError && onRetryApply !== undefined ? { onRetry: onRetryApply } : {})}
          />
          <output title={status} className="min-w-0 text-sm wrap-anywhere text-muted-foreground">
            {status}
          </output>
        </div>
      </form>
    </SettingsSection>
  );
}
