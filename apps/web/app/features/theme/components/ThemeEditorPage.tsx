import { lazy, Suspense, useState, type CSSProperties } from 'react';
import { useLingui } from '@lingui/react/macro';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Input,
  Label,
  ListRow,
  Tabs,
  TabsContent,
  TabsTrigger,
  LoadingState,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
} from '@app/design-system';
import { TabsList } from '@/components/LocalizedChrome';
import type { ThemeDefinition } from '@app/shared';
import { LocaleScope } from '@/i18n/LocaleScope';

import { buildThemeCssVariables } from '../apply-theme.js';
import type { ThemeValidationIssue } from '../theme-definition.js';
import { themeIssueText } from '../theme-issue-copy.js';
import { ConfirmDeleteThemeDialog } from './ConfirmDeleteThemeDialog.js';
import { ThemeGuidedEditor } from './ThemeGuidedEditor.js';

// The advanced panel carries CodeMirror; keep it out of the eager theme bundle.
const ThemeAdvancedEditor = lazy(() =>
  import('./ThemeAdvancedEditor.js').then((module) => ({ default: module.ThemeAdvancedEditor })),
);

type ThemeVariableStyle = CSSProperties & Record<`--${string}`, string>;

const NO_ISSUES: readonly ThemeValidationIssue[] = [];

/** `action` picks the alert title, so a failed delete is never labelled a save. */
export interface ThemeEditorError {
  readonly action: 'save' | 'delete';
  readonly message: string;
}

export interface ThemeEditorPageProps {
  readonly draft: ThemeDefinition;
  /** The draft exists in the themes table; a fresh draft can only be saved. */
  readonly isSaved: boolean;
  readonly isSaving?: boolean;
  readonly isDeleting?: boolean;
  readonly issues?: readonly ThemeValidationIssue[];
  readonly error?: ThemeEditorError | null;
  onChange: (next: ThemeDefinition) => void;
  onSave: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onCancel: () => void;
}

function EditorSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="type-heading text-foreground">{title}</h2>
        {description === undefined ? null : (
          <p className="type-body text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

function ThemePreviewPane({ definition, dark }: { definition: ThemeDefinition; dark: boolean }) {
  const { t } = useLingui();
  const label = dark
    ? t({ id: 'theme.editor.preview.dark', message: 'Dark preview' })
    : t({ id: 'theme.editor.preview.light', message: 'Light preview' });
  // Scoped paint only: the same variable writer `applyThemeToRoot` uses, rendered on
  // this wrapper so nothing reaches the document root before Save.
  const variables = buildThemeCssVariables({ themeId: definition.id, dark }, definition);
  const scope: ThemeVariableStyle = {
    '--background': variables['--background'],
    '--foreground': variables['--foreground'],
    '--muted': variables['--muted'],
    '--muted-foreground': variables['--muted-foreground'],
    '--popover': variables['--popover'],
    '--popover-foreground': variables['--popover-foreground'],
    '--card': variables['--card'],
    '--card-foreground': variables['--card-foreground'],
    '--border': variables['--border'],
    '--input': variables['--input'],
    '--primary': variables['--primary'],
    '--primary-foreground': variables['--primary-foreground'],
    '--secondary': variables['--secondary'],
    '--secondary-foreground': variables['--secondary-foreground'],
    '--accent': variables['--accent'],
    '--accent-foreground': variables['--accent-foreground'],
    '--destructive': variables['--destructive'],
    '--destructive-glass': variables['--destructive-glass'],
    '--destructive-foreground': variables['--destructive-foreground'],
    '--success': variables['--success'],
    '--success-glass': variables['--success-glass'],
    '--warning': variables['--warning'],
    '--warning-glass': variables['--warning-glass'],
    '--ring': variables['--ring'],
    '--reader-background': variables['--reader-background'],
    '--sidebar': variables['--sidebar'],
    '--sidebar-foreground': variables['--sidebar-foreground'],
    '--sidebar-border': variables['--sidebar-border'],
    '--sidebar-accent': variables['--sidebar-accent'],
    '--sidebar-accent-foreground': variables['--sidebar-accent-foreground'],
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="type-label text-muted-foreground">{label}</p>
      <figure
        aria-label={label}
        data-appearance={dark ? 'dark' : 'light'}
        style={scope}
        className="m-0 flex flex-col gap-3 rounded-box bg-background p-4 text-foreground shadow-sm"
      >
        <div className="flex items-center justify-between gap-3">
          <span className="type-label">
            {t({ id: 'theme.editor.sample.heading', message: 'Sample heading' })}
          </span>
          <span className="rounded-full bg-primary px-3 py-1 type-label text-primary-foreground">
            {t({ id: 'theme.editor.sample.primary', message: 'Primary' })}
          </span>
        </div>
        <p className="type-body text-muted-foreground">
          {t({ id: 'theme.editor.sample.body', message: 'Muted body text on the canvas.' })}
        </p>
        <ListRow tone="card" padding="md" className="flex flex-col gap-1">
          <p className="type-label">
            {t({ id: 'theme.editor.sample.card', message: 'Card surface' })}
          </p>
          <p className="type-body text-muted-foreground">
            {t({ id: 'theme.editor.sample.cardLine', message: 'Secondary line on a card.' })}
          </p>
        </ListRow>
        <div className="rounded-control bg-reader-background p-3">
          <div className="flex gap-2">
            <span className="h-10 flex-1 rounded-control bg-card" />
            <span className="h-10 flex-1 rounded-control bg-card" />
          </div>
        </div>
        <div className="flex gap-2">
          <span className="h-2 flex-1 rounded-full bg-success" />
          <span className="h-2 flex-1 rounded-full bg-warning" />
          <span className="h-2 flex-1 rounded-full bg-destructive" />
        </div>
      </figure>
    </div>
  );
}

function ThemeEditorHeading() {
  const { t } = useLingui();
  return (
    <PageHeader
      title={t({ id: 'theme.editor.title', message: 'Theme editor' })}
      description={t({
        id: 'theme.editor.description',
        message:
          'Name the theme and preview both appearances. Nothing reaches the app shell until you save.',
      })}
      className="min-w-0 flex-1"
    />
  );
}

/** The heading and the action row are static; the editor's sections wait for the draft. */
export function ThemeEditorLoading(props: { readonly onCancel: () => void }) {
  return (
    <LocaleScope>
      <LocalizedThemeEditorLoading {...props} />
    </LocaleScope>
  );
}

function LocalizedThemeEditorLoading({ onCancel }: { readonly onCancel: () => void }) {
  const { t } = useLingui();
  return (
    <PageContainer variant="read" columns={2}>
      <section
        aria-label={t({ id: 'theme.editor.title', message: 'Theme editor' })}
        className="flex flex-col gap-8"
      >
        <header className="flex flex-wrap items-start justify-between gap-4">
          <ThemeEditorHeading />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onCancel}>
              {t({ id: 'theme.editor.cancel', message: 'Cancel' })}
            </Button>
            <Button variant="outline" disabled>
              {t({ id: 'theme.editor.duplicate', message: 'Duplicate' })}
            </Button>
            <Button disabled>{t({ id: 'theme.editor.save', message: 'Save theme' })}</Button>
          </div>
        </header>
        <LoadingState type="sections" count={2} />
      </section>
    </PageContainer>
  );
}

export function ThemeEditorPage(props: ThemeEditorPageProps) {
  return (
    <LocaleScope>
      <LocalizedThemeEditorPage {...props} />
    </LocaleScope>
  );
}

function LocalizedThemeEditorPage({
  draft,
  isSaved,
  isSaving = false,
  isDeleting = false,
  issues = NO_ISSUES,
  error = null,
  onChange,
  onSave,
  onDelete,
  onDuplicate,
  onCancel,
}: ThemeEditorPageProps) {
  const { t, i18n } = useLingui();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const busy = isSaving || isDeleting;
  const name = draft.name;
  const basedOn = draft.basedOn;

  return (
    <PageContainer variant="read" columns={2}>
      <section
        aria-label={t({ id: 'theme.editor.title', message: 'Theme editor' })}
        className="flex flex-col gap-8"
      >
        <header className="flex flex-wrap items-start justify-between gap-4">
          <ThemeEditorHeading />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onCancel} disabled={busy}>
              {t({ id: 'theme.editor.cancel', message: 'Cancel' })}
            </Button>
            <Button
              variant="outline"
              onClick={onDuplicate}
              disabled={busy}
              aria-label={t({ id: 'theme.editor.duplicateLabel', message: `Duplicate ${name}` })}
            >
              {t({ id: 'theme.editor.duplicate', message: 'Duplicate' })}
            </Button>
            {isSaved ? (
              <Button
                variant="destructive"
                onClick={() => setConfirmingDelete(true)}
                disabled={busy}
                aria-label={t({ id: 'theme.editor.deleteLabel', message: `Delete ${name}` })}
              >
                {t({ id: 'theme.editor.delete', message: 'Delete theme' })}
              </Button>
            ) : null}
            <Button onClick={onSave} disabled={busy}>
              {t({ id: 'theme.editor.save', message: 'Save theme' })}
            </Button>
          </div>
        </header>

        {issues.length > 0 ? (
          <Alert variant="destructive">
            <AlertTitle>
              {t({ id: 'theme.editor.issues', message: 'Check the theme before saving' })}
            </AlertTitle>
            <div className="type-body">
              <ul className="list-disc flex flex-col gap-1 pl-4">
                {issues.map((issue) => (
                  <li key={`${issue.path}:${issue.message}`}>{themeIssueText(issue)}</li>
                ))}
              </ul>
            </div>
          </Alert>
        ) : null}

        {error === null ? null : (
          <Alert variant="destructive" role="alert">
            <AlertTitle>
              {error.action === 'save'
                ? t({ id: 'theme.editor.saveFailed', message: 'Could not save the theme' })
                : t({ id: 'theme.editor.deleteFailed', message: 'Could not delete the theme' })}
            </AlertTitle>
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        )}

        <PageColumns gap="loose">
          <PageColumn sticky>
            <EditorSection
              title={t({ id: 'theme.editor.name.title', message: 'Name' })}
              description={t({
                id: 'theme.editor.name.description',
                message: 'Shown in the theme gallery and on theme cards.',
              })}
            >
              <div className="max-w-md flex flex-col gap-2">
                <Label htmlFor="theme-name">
                  {t({ id: 'theme.editor.name.label', message: 'Theme name' })}
                </Label>
                <Input
                  id="theme-name"
                  value={draft.name}
                  disabled={busy}
                  onChange={(event) => onChange({ ...draft, name: event.target.value })}
                />
              </div>
            </EditorSection>

            <EditorSection
              title={t({ id: 'theme.editor.preview.title', message: 'Preview' })}
              description={t({
                id: 'theme.editor.preview.description',
                message:
                  'Light and dark share the same seeds; each preview paints its own scoped variables.',
              })}
            >
              <div className="@container">
                <div className="grid gap-6 @xl:grid-cols-2">
                  <ThemePreviewPane definition={draft} dark={false} />
                  <ThemePreviewPane definition={draft} dark />
                </div>
              </div>
            </EditorSection>
          </PageColumn>
          <PageColumn>
            <Tabs defaultValue="guided" className="flex flex-col gap-4">
              <TabsList
                aria-label={t({ id: 'theme.editor.mode', message: 'Editing mode' })}
                className="self-start"
              >
                <TabsTrigger value="guided">
                  {t({ id: 'theme.editor.mode.guided', message: 'Guided' })}
                </TabsTrigger>
                <TabsTrigger value="advanced">
                  {t({ id: 'theme.editor.mode.advanced', message: 'Advanced' })}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="guided">
                {/* The guided panel stays hook-free and reads the catalog directly: a
                language change remounts it, which holds no state of its own. */}
                <ThemeGuidedEditor
                  key={i18n.locale}
                  draft={draft}
                  onChange={onChange}
                  disabled={isSaving || isDeleting}
                />
              </TabsContent>
              <TabsContent value="advanced">
                <Suspense
                  fallback={
                    <p className="type-body text-muted-foreground">
                      {t({
                        id: 'theme.editor.advancedLoading',
                        message: 'Loading advanced editor…',
                      })}
                    </p>
                  }
                >
                  <ThemeAdvancedEditor
                    draft={draft}
                    onChange={onChange}
                    disabled={isSaving || isDeleting}
                  />
                </Suspense>
              </TabsContent>
            </Tabs>
          </PageColumn>
        </PageColumns>

        {draft.basedOn === undefined ? null : (
          <p className="type-body text-muted-foreground">
            {t({ id: 'theme.editor.basedOn', message: `Based on ${basedOn}.` })}
          </p>
        )}

        <ConfirmDeleteThemeDialog
          open={confirmingDelete}
          themeName={draft.name}
          isDeleting={isDeleting}
          onOpenChange={setConfirmingDelete}
          onConfirm={() => {
            setConfirmingDelete(false);
            onDelete();
          }}
        />
      </section>
    </PageContainer>
  );
}
