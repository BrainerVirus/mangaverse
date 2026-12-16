import { lazy, Suspense, useState, type CSSProperties } from 'react';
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
  PageContainer,
  PageHeader,
} from '@app/design-system';
import { TabsList } from '@/components/LocalizedChrome';
import type { ThemeDefinition, ThemeDefinitionIssue } from '@app/shared';

import { buildThemeCssVariables } from '../apply-theme.js';
import { ConfirmDeleteThemeDialog } from './ConfirmDeleteThemeDialog.js';
import { ThemeGuidedEditor } from './ThemeGuidedEditor.js';

// The advanced panel carries CodeMirror; keep it out of the eager theme bundle.
const ThemeAdvancedEditor = lazy(() =>
  import('./ThemeAdvancedEditor.js').then((module) => ({ default: module.ThemeAdvancedEditor })),
);

type ThemeVariableStyle = CSSProperties & Record<`--${string}`, string>;

const NO_ISSUES: readonly ThemeDefinitionIssue[] = [];

/** `action` picks the alert title, so a failed delete is never labelled a save. */
export interface ThemeEditorError {
  readonly action: 'save' | 'delete';
  readonly message: string;
}

const ERROR_TITLES: Record<ThemeEditorError['action'], string> = {
  save: 'Could not save the theme',
  delete: 'Could not delete the theme',
};

export interface ThemeEditorPageProps {
  readonly draft: ThemeDefinition;
  /** The draft exists in the themes table; a fresh draft can only be saved. */
  readonly isSaved: boolean;
  readonly isSaving?: boolean;
  readonly isDeleting?: boolean;
  readonly issues?: readonly ThemeDefinitionIssue[];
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
  const label = dark ? 'Dark preview' : 'Light preview';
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
          <span className="type-label">Sample heading</span>
          <span className="rounded-full bg-primary px-3 py-1 type-label text-primary-foreground">
            Primary
          </span>
        </div>
        <p className="type-body text-muted-foreground">Muted body text on the canvas.</p>
        <ListRow tone="card" padding="md" className="flex flex-col gap-1">
          <p className="type-label">Card surface</p>
          <p className="type-body text-muted-foreground">Secondary line on a card.</p>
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
  return (
    <PageHeader
      title="Theme editor"
      description="Name the theme and preview both appearances. Nothing reaches the app shell until you save."
      className="min-w-0 flex-1"
    />
  );
}

/** The heading and the action row are static; the editor's sections wait for the draft. */
export function ThemeEditorLoading({ onCancel }: { readonly onCancel: () => void }) {
  return (
    <PageContainer variant="read" className="max-w-5xl">
      <section aria-label="Theme editor" className="flex flex-col gap-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <ThemeEditorHeading />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button variant="outline" disabled>
              Duplicate
            </Button>
            <Button disabled>Save theme</Button>
          </div>
        </header>
        <LoadingState type="sections" count={2} />
      </section>
    </PageContainer>
  );
}

export function ThemeEditorPage({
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
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const busy = isSaving || isDeleting;

  return (
    <PageContainer variant="read" className="max-w-5xl">
      <section aria-label="Theme editor" className="flex flex-col gap-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <ThemeEditorHeading />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="outline"
              onClick={onDuplicate}
              disabled={busy}
              aria-label={`Duplicate ${draft.name}`}
            >
              Duplicate
            </Button>
            {isSaved ? (
              <Button
                variant="destructive"
                onClick={() => setConfirmingDelete(true)}
                disabled={busy}
                aria-label={`Delete ${draft.name}`}
              >
                Delete theme
              </Button>
            ) : null}
            <Button onClick={onSave} disabled={busy}>
              Save theme
            </Button>
          </div>
        </header>

        {issues.length > 0 ? (
          <Alert variant="destructive">
            <AlertTitle>Check the theme before saving</AlertTitle>
            <div className="type-body">
              <ul className="list-disc flex flex-col gap-1 pl-4">
                {issues.map((issue) => (
                  <li key={`${issue.path}:${issue.message}`}>
                    {issue.path === '' ? issue.message : `${issue.path}: ${issue.message}`}
                  </li>
                ))}
              </ul>
            </div>
          </Alert>
        ) : null}

        {error === null ? null : (
          <Alert variant="destructive" role="alert">
            <AlertTitle>{ERROR_TITLES[error.action]}</AlertTitle>
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        )}

        <EditorSection title="Name" description="Shown in the theme gallery and on theme cards.">
          <div className="max-w-md flex flex-col gap-2">
            <Label htmlFor="theme-name">Theme name</Label>
            <Input
              id="theme-name"
              value={draft.name}
              disabled={busy}
              onChange={(event) => onChange({ ...draft, name: event.target.value })}
            />
          </div>
        </EditorSection>

        <EditorSection
          title="Preview"
          description="Light and dark share the same seeds; each preview paints its own scoped variables."
        >
          <div className="grid gap-6 lg:grid-cols-2">
            <ThemePreviewPane definition={draft} dark={false} />
            <ThemePreviewPane definition={draft} dark />
          </div>
        </EditorSection>

        <Tabs defaultValue="guided" className="flex flex-col gap-4">
          <TabsList aria-label="Editing mode" className="self-start">
            <TabsTrigger value="guided">Guided</TabsTrigger>
            <TabsTrigger value="advanced">Advanced</TabsTrigger>
          </TabsList>
          <TabsContent value="guided">
            <ThemeGuidedEditor
              draft={draft}
              onChange={onChange}
              disabled={isSaving || isDeleting}
            />
          </TabsContent>
          <TabsContent value="advanced">
            <Suspense
              fallback={<p className="type-body text-muted-foreground">Loading advanced editor…</p>}
            >
              <ThemeAdvancedEditor
                draft={draft}
                onChange={onChange}
                disabled={isSaving || isDeleting}
              />
            </Suspense>
          </TabsContent>
        </Tabs>

        {draft.basedOn === undefined ? null : (
          <p className="type-body text-muted-foreground">Based on {draft.basedOn}.</p>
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
