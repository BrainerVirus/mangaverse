import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ThemeDefinition } from '@app/shared';
import { activateLocale } from '@/i18n/runtime';

import { presetToThemeDefinition } from '../../built-in-themes.js';
import { getThemePreset } from '../../presets.js';
import { validateThemeDefinition } from '../../theme-definition.js';
import { themeIssueText } from '../../theme-issue-copy.js';
import { buildContrastPairs } from '../theme-guided.js';
import { themeExportErrorMessage, validateThemeJsonText } from '../theme-advanced.js';
import { ThemeEditorPage } from '../ThemeEditorPage.js';

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

function customDefinition(): ThemeDefinition {
  return {
    ...presetToThemeDefinition(getThemePreset('default')),
    id: 'custom:demo',
    name: 'Demo',
    basedOn: 'default',
  };
}

function withBadAccent(): ThemeDefinition {
  const draft = customDefinition();
  return { ...draft, light: { ...draft.light, seeds: { ...draft.light.seeds, accent: 'nope' } } };
}

it('tags validation issues with stable codes and keeps the English source message', () => {
  const result = validateThemeDefinition({ ...withBadAccent(), name: '' });
  if (result.ok) throw new Error('expected issues');

  expect(result.issues).toContainEqual({
    path: 'light.seeds.accent',
    message: 'Must be a CSS Color 4 value.',
    code: 'css-color',
  });
  // A structural issue the editor does not word itself keeps the validator's text.
  const name = result.issues.find((issue) => issue.path === 'name');
  expect(name?.code).toBe('schema');
  expect(themeIssueText(name ?? { path: '', message: '' })).toBe(`name: ${name?.message ?? ''}`);
});

it('words and hints an issue by its code, not by its text', async () => {
  await activateLocale('es');
  // English-looking text under another code is not treated as an unknown key.
  expect(themeIssueText({ path: 'name', message: 'Unrecognized key: name', code: 'schema' })).toBe(
    'name: Unrecognized key: name',
  );
  expect(
    themeIssueText({
      path: 'light.seeds.accent',
      message: 'Must be a CSS Color 4 value.',
      code: 'css-color',
    }),
  ).toBe('light.seeds.accent: Debe ser un valor de CSS Color 4.');
  // `custom:<id>` is literal text, not a tag.
  expect(
    themeIssueText({ path: 'id', message: '', code: 'built-in-id', subject: 'warm-paper' }),
  ).toBe('id: El id de tema integrado "warm-paper" no se puede importar; usa un id custom:<id>.');
});

it('Given Spanish, Then JSON diagnostics, hints and the export fallback are Spanish', async () => {
  await activateLocale('es');
  const text = JSON.stringify({ ...withBadAccent(), extra: true }, null, 2);
  const validation = validateThemeJsonText(text);
  if (validation.ok) throw new Error('expected diagnostics');
  const messages = validation.diagnostics.map((diagnostic) => diagnostic.message);

  expect(messages).toContain(
    'extra: Clave no reconocida: extra. Claves aceptadas: schemaVersion, id, name, basedOn, geometry, light, dark.',
  );
  expect(messages).toContain(
    'light.seeds.accent: Debe ser un valor de CSS Color 4. Se acepta: cualquier valor de CSS Color 4, como #1a1a1a, rgb(0 0 0), hsl(0 0% 0%), oklch(0.5 0.1 200) o color(display-p3 1 0 0).',
  );
  // The unknown key is still marked at its key, not its value.
  const extra = validation.diagnostics.find((diagnostic) => diagnostic.path === 'extra');
  expect(text.slice(extra?.from, extra?.to)).toBe('"extra"');

  const syntax = validateThemeJsonText('{ "id": ');
  expect(syntax.diagnostics[0]?.message).toMatch(/^Error de sintaxis JSON en la línea 1, columna/);

  expect(themeExportErrorMessage(new Error('Cannot export an invalid theme: detail'))).toBe(
    'No se puede exportar un tema no válido',
  );
  expect(buildContrastPairs(customDefinition(), 'light')[0]?.label).toBe('Texto sobre el lienzo');
});

it('Given Spanish, Then the editor chrome and its issue list are Spanish; theme names stay as written', async () => {
  await activateLocale('es');
  render(
    <ThemeEditorPage
      draft={customDefinition()}
      isSaved
      issues={[
        { path: 'light.seeds.accent', message: 'Must be a CSS Color 4 value.', code: 'css-color' },
      ]}
      error={{ action: 'delete', message: 'Fallo de prueba.' }}
      onChange={vi.fn<(next: ThemeDefinition) => void>()}
      onSave={vi.fn<() => void>()}
      onDelete={vi.fn<() => void>()}
      onDuplicate={vi.fn<() => void>()}
      onCancel={vi.fn<() => void>()}
    />,
  );

  expect(screen.getByRole('heading', { level: 1, name: 'Editor de temas' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Guardar tema' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Duplicar Demo' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Eliminar Demo' })).toBeInTheDocument();
  expect(screen.getByText('Revisa el tema antes de guardar')).toBeInTheDocument();
  expect(
    screen.getByText('light.seeds.accent: Debe ser un valor de CSS Color 4.'),
  ).toBeInTheDocument();
  expect(screen.getByText('No se pudo eliminar el tema')).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Guiado' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Aspecto claro' })).toBeInTheDocument();
  expect(screen.getByText('Basado en default.')).toBeInTheDocument();
  expect(screen.getByLabelText('Nombre del tema')).toHaveValue('Demo');
});
