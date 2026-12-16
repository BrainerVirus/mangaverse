import { useMemo, useState } from 'react';
import { useLingui } from '@lingui/react/macro';
import {
  Alert,
  AlertTitle,
  buttonVariants,
  Button,
  Input,
  Label,
  DividedList,
  DividedRow,
  ListRow,
  SettingsSection,
  Tabs,
  TabsContent,
  TabsTrigger,
} from '@app/design-system';
import { TabsList } from '@/components/LocalizedChrome';
import type { ThemeOverrideToken } from '@app/shared';
import { linter, type Diagnostic } from '@codemirror/lint';
import { json } from '@codemirror/lang-json';
import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { LocaleScope } from '@/i18n/LocaleScope';

import { isCssColor } from '../color.js';
import { buildThemeCssVariablesForDefinition } from '../derive.js';
import type { ThemeAppearance, ThemeCssVariables } from '../tokens.js';
import {
  exportThemeCss,
  exportThemeJson,
  FIXED_THEME_TOKENS,
  findOutOfGamutThemeColors,
  importThemeJson,
  setThemeOverride,
  THEME_TOKEN_GROUPS,
  toHexColor,
  themeExportErrorMessage,
  validateThemeJsonText,
  type ThemeJsonDiagnostic,
  type ThemeTokenGroup,
} from './theme-advanced.js';
import type { ThemeEditorPanelProps } from './theme-editor-panel.js';

function jsonExtensions(label: string) {
  return [
    json(),
    linter(
      (view: EditorView): Diagnostic[] =>
        validateThemeJsonText(view.state.doc.toString()).diagnostics.map((diagnostic) => ({
          from: diagnostic.from,
          to: diagnostic.to,
          severity: 'error' as const,
          source: 'theme-json',
          message: diagnostic.message,
        })),
      { delay: 250 },
    ),
    EditorView.contentAttributes.of({ 'aria-label': label }),
  ];
}

function downloadHref(mime: string, content: string): string {
  return `data:${mime};charset=utf-8,${encodeURIComponent(content)}`;
}

function GamutNotice({
  path,
  value,
  srgbFallback,
}: {
  readonly path: string;
  readonly value: string;
  readonly srgbFallback: string;
}) {
  const { t } = useLingui();
  const srgbHex = toHexColor(srgbFallback);
  const p3Hex = toHexColor(value);
  return (
    <ListRow tone="warning" padding="sm" className="flex flex-col gap-1">
      <p className="type-micro text-foreground">
        {t({
          id: 'theme.advanced.gamut.notice',
          message: `${path} is outside sRGB. The draft keeps the authored Display P3 value and still saves.`,
        })}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-1 type-micro text-muted-foreground">
          <input
            type="color"
            readOnly
            value={srgbHex ?? '#000000'}
            aria-label={t({
              id: 'theme.advanced.gamut.srgbPreview',
              message: `sRGB fallback preview for ${path}`,
            })}
          />
          {t({ id: 'theme.advanced.gamut.srgb', message: `sRGB fallback ${srgbFallback}` })}
        </span>
        <span className="flex items-center gap-1 type-micro text-muted-foreground">
          <input
            type="color"
            readOnly
            value={p3Hex ?? '#000000'}
            aria-label={t({
              id: 'theme.advanced.gamut.p3Preview',
              message: `Display P3 preview for ${path}`,
            })}
          />
          {t({ id: 'theme.advanced.gamut.p3', message: `Display P3 ${value}` })}
        </span>
      </div>
    </ListRow>
  );
}

function TokenRow({
  definition,
  appearance,
  token,
  derived,
  disabled,
  onChange,
}: {
  readonly definition: ThemeEditorPanelProps['draft'];
  readonly appearance: ThemeAppearance;
  readonly token: ThemeOverrideToken;
  readonly derived: string;
  readonly disabled: boolean;
  readonly onChange: ThemeEditorPanelProps['onChange'];
}) {
  const { t } = useLingui();
  const id = `theme-override-${appearance}-${token}`;
  const override = definition[appearance].overrides?.[token];
  const value = override ?? '';
  const invalid = value.trim() !== '' && !isCssColor(value);

  return (
    <DividedRow layout="form" data-token={token}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id}>{token}</Label>
        <span className="type-micro text-muted-foreground">
          {override === undefined
            ? t({ id: 'theme.advanced.token.derived', message: 'Derived' })
            : t({ id: 'theme.advanced.token.override', message: 'Override' })}
        </span>
      </div>
      <Input
        id={id}
        value={value}
        placeholder={derived}
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={`${id}-help`}
        onChange={(event) =>
          onChange(setThemeOverride(definition, appearance, token, event.target.value))
        }
      />
      <p id={`${id}-help`} className="type-micro text-muted-foreground">
        {t({ id: 'theme.advanced.token.derivedValue', message: `Derived: ${derived}` })}
      </p>
      {invalid ? (
        <p role="alert" className="type-micro text-destructive">
          {t({
            id: 'theme.advanced.token.colorHint',
            message:
              'Must be a CSS Color 4 value: hex, rgb(), hsl(), hwb(), lab(), lch(), oklab(), oklch() or color(display-p3 …).',
          })}
        </p>
      ) : null}
      {override === undefined ? null : (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          disabled={disabled}
          aria-label={t({
            id: 'theme.advanced.token.resetLabel',
            message: `Reset ${token} to the derived color`,
          })}
          onClick={() => onChange(setThemeOverride(definition, appearance, token, undefined))}
        >
          {t({ id: 'theme.advanced.token.reset', message: 'Reset to derived' })}
        </Button>
      )}
    </DividedRow>
  );
}

function TokenEditor({ draft, disabled = false, onChange }: ThemeEditorPanelProps) {
  const { t } = useLingui();
  const groupTitle = (label: ThemeTokenGroup['label']): string => {
    switch (label) {
      case 'Surfaces':
        return t({ id: 'theme.advanced.group.surfaces', message: 'Surfaces' });
      case 'Text':
        return t({ id: 'theme.advanced.group.text', message: 'Text' });
      case 'Borders':
        return t({ id: 'theme.advanced.group.borders', message: 'Borders' });
      case 'Status':
        return t({ id: 'theme.advanced.group.status', message: 'Status' });
      case 'Reader':
        return t({ id: 'theme.advanced.group.reader', message: 'Reader' });
    }
  };
  // One derivation per appearance, not one per token row: every row reads this map.
  const variables = useMemo<Record<ThemeAppearance, ThemeCssVariables>>(
    () => ({
      light: buildThemeCssVariablesForDefinition(draft, 'light'),
      dark: buildThemeCssVariablesForDefinition(draft, 'dark'),
    }),
    [draft],
  );

  return (
    <Tabs defaultValue="light" className="flex flex-col gap-4">
      <TabsList
        aria-label={t({ id: 'theme.advanced.appearance', message: 'Theme appearance' })}
        className="self-start"
      >
        <TabsTrigger value="light">
          {t({ id: 'theme.advanced.light', message: 'Light' })}
        </TabsTrigger>
        <TabsTrigger value="dark">{t({ id: 'theme.advanced.dark', message: 'Dark' })}</TabsTrigger>
      </TabsList>
      {(['light', 'dark'] as const).map((appearance) => (
        <TabsContent key={appearance} value={appearance} className="flex flex-col gap-4">
          {THEME_TOKEN_GROUPS.map((group) => (
            <SettingsSection
              key={group.label}
              title={groupTitle(group.label)}
              description={t({
                id: 'theme.advanced.group.description',
                message: 'Override an allow-listed color token; blank restores the derived color.',
              })}
            >
              <DividedList>
                {group.tokens.map((token) => (
                  <TokenRow
                    key={token}
                    definition={draft}
                    appearance={appearance}
                    token={token}
                    derived={variables[appearance][token]}
                    disabled={disabled}
                    onChange={onChange}
                  />
                ))}
              </DividedList>
            </SettingsSection>
          ))}
        </TabsContent>
      ))}
      <SettingsSection
        title={t({ id: 'theme.advanced.fixed.title', message: 'Fixed by the design system' })}
        description={t({
          id: 'theme.advanced.fixed.description',
          message:
            'Glass tiers, sheen, inner shadow and radius are not themeable; overrides cannot set them.',
        })}
      >
        <DividedList data-testid="theme-fixed-tokens">
          {FIXED_THEME_TOKENS.map((token) => (
            <DividedRow key={token}>
              <span className="type-label text-foreground">{token}</span>
              <span className="type-micro text-muted-foreground">
                {t({ id: 'theme.advanced.fixed.readOnly', message: 'Read-only' })}
              </span>
            </DividedRow>
          ))}
        </DividedList>
      </SettingsSection>
    </Tabs>
  );
}

function DiagnosticList({ diagnostics }: { readonly diagnostics: readonly ThemeJsonDiagnostic[] }) {
  const { t } = useLingui();
  if (diagnostics.length === 0) {
    return (
      <output className="block type-micro text-muted-foreground">
        {t({
          id: 'theme.json.valid',
          message: 'Valid theme JSON. Nothing changes until you apply it.',
        })}
      </output>
    );
  }

  return (
    <Alert variant="destructive" aria-live="polite">
      <AlertTitle>{t({ id: 'theme.json.fix', message: 'Fix the theme JSON' })}</AlertTitle>
      <ul
        data-testid="theme-json-diagnostics"
        className="type-body list-disc flex flex-col gap-1 pl-4"
      >
        {diagnostics.map((diagnostic) => {
          const { line, column, message } = diagnostic;
          return (
            <li key={`${diagnostic.path}:${message}`}>
              {t({
                id: 'theme.json.diagnostic',
                message: `Line ${line}, column ${column}: ${message}`,
              })}
            </li>
          );
        })}
      </ul>
    </Alert>
  );
}

function JsonEditor({ draft, disabled = false, onChange }: ThemeEditorPanelProps) {
  const { t } = useLingui();
  const editorLabel = t({ id: 'theme.json.editorLabel', message: 'Theme definition JSON' });
  const extensions = useMemo(() => jsonExtensions(editorLabel), [editorLabel]);
  const [text, setText] = useState(() => exportThemeJson(draft));
  const validation = useMemo(() => validateThemeJsonText(text), [text]);
  const diagnostics = validation.ok ? [] : validation.diagnostics;
  const jsonExport = useMemo(() => exportThemeJson(draft), [draft]);
  const cssExport = useMemo(() => {
    try {
      return { css: exportThemeCss(draft), error: null };
    } catch (cause) {
      // A user-facing failure keeps its written message; a thrown Error is internal text.
      return {
        css: null,
        error: themeExportErrorMessage(cause),
      };
    }
  }, [draft]);
  const fileBase = draft.id.replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '') || 'theme';

  return (
    <div className="flex flex-col gap-3">
      <p className="type-body text-muted-foreground">
        {t({
          id: 'theme.json.description',
          message:
            'Edit the stored definition directly. Syntax errors and schema issues are marked at the exact token; import accepts JSON only, and CSS is export-only.',
        })}
      </p>
      <div className="overflow-hidden rounded-control border border-border">
        <CodeMirror
          value={text}
          height="320px"
          extensions={extensions}
          editable={!disabled}
          readOnly={disabled}
          basicSetup={{ foldGutter: false, highlightActiveLine: false }}
          onChange={(next) => setText(next)}
        />
      </div>
      <DiagnosticList diagnostics={diagnostics} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={disabled || !validation.ok}
          onClick={() => {
            if (validation.ok) {
              // The id is the edited theme's identity, never imported content.
              onChange({ ...validation.value, id: draft.id });
            }
          }}
        >
          {t({ id: 'theme.json.apply', message: 'Apply JSON' })}
        </Button>
        <a
          href={downloadHref('application/json', jsonExport)}
          download={`${fileBase}.json`}
          className={buttonVariants.outline}
        >
          {t({ id: 'theme.json.export', message: 'Export JSON' })}
        </a>
        {cssExport.css === null ? (
          <p role="note" className="type-micro text-destructive">
            {cssExport.error}
          </p>
        ) : (
          <a
            href={downloadHref('text/css', cssExport.css)}
            download={`${fileBase}.css`}
            className={buttonVariants.outline}
          >
            {t({ id: 'theme.json.exportCss', message: 'Export CSS' })}
          </a>
        )}
        <Label htmlFor="theme-json-import" className="type-micro text-muted-foreground">
          {t({ id: 'theme.json.import', message: 'Import JSON' })}
        </Label>
        <Input
          id="theme-json-import"
          type="file"
          accept="application/json,.json"
          disabled={disabled}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file === undefined) {
              return;
            }
            void file.text().then((next) => {
              setText(next);
              const result = importThemeJson(next);
              if (result.ok) {
                // Keep the theme being edited: an imported id must not retarget Save.
                onChange({ ...result.value, id: draft.id });
              }
            });
          }}
        />
      </div>
    </div>
  );
}

/**
 * Advanced panel for the theme editor: allow-listed token overrides grouped by role,
 * read-only glass/radius tokens, and a CodeMirror JSON view with schema diagnostics,
 * JSON import/export and resolved CSS export.
 */
export function ThemeAdvancedEditor(props: ThemeEditorPanelProps) {
  return (
    <LocaleScope>
      <LocalizedThemeAdvancedEditor {...props} />
    </LocaleScope>
  );
}

function LocalizedThemeAdvancedEditor({
  draft,
  onChange,
  disabled = false,
}: ThemeEditorPanelProps) {
  const { t } = useLingui();
  const gamutEntries = findOutOfGamutThemeColors(draft);

  return (
    <div data-testid="theme-advanced-editor" className="flex flex-col gap-4">
      <p className="type-body text-muted-foreground">
        {t({
          id: 'theme.advanced.description',
          message:
            'Every value accepts any CSS Color 4 syntax. Nothing in this draft is applied until you save.',
        })}
      </p>

      {gamutEntries.length === 0 ? null : (
        <Alert data-testid="theme-gamut-alert">
          <AlertTitle>
            {t({ id: 'theme.advanced.gamut.title', message: 'Outside sRGB' })}
          </AlertTitle>
          <div className="flex flex-col gap-2">
            <p className="type-body text-muted-foreground">
              {t({
                id: 'theme.advanced.gamut.description',
                message:
                  'These authored colors fall outside sRGB. The sRGB fallback is previewed beside the Display P3 color; saving keeps the authored value.',
              })}
            </p>
            <ul className="flex flex-col gap-2">
              {gamutEntries.map((entry) => (
                <li key={entry.path}>
                  <GamutNotice
                    path={entry.path}
                    value={entry.value}
                    srgbFallback={entry.srgbFallback}
                  />
                </li>
              ))}
            </ul>
          </div>
        </Alert>
      )}

      <Tabs defaultValue="tokens" className="flex flex-col gap-4">
        <TabsList
          aria-label={t({ id: 'theme.advanced.mode', message: 'Advanced editing mode' })}
          className="self-start"
        >
          <TabsTrigger value="tokens">
            {t({ id: 'theme.advanced.tokens', message: 'Tokens' })}
          </TabsTrigger>
          <TabsTrigger value="json">
            {t({ id: 'theme.advanced.json', message: 'JSON' })}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="tokens">
          <TokenEditor draft={draft} disabled={disabled} onChange={onChange} />
        </TabsContent>
        <TabsContent value="json">
          <JsonEditor
            key={exportThemeJson(draft)}
            draft={draft}
            disabled={disabled}
            onChange={onChange}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
