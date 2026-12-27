import { afterEach, expect, it } from 'vitest';
import { activateLocale, i18n } from '@/i18n/runtime';
import {
  migrationBandLabel,
  migrationIssueText,
  migrationSeverityLabel,
} from './migration-copy.js';

afterEach(async () => {
  await activateLocale('en');
});

const collision = {
  code: 'migration.target_collision',
  message: 'Target provider manga id is already linked to a different title.',
  severity: 'error',
} as const;

it('renders preview issues by their stable code, in English and Spanish', async () => {
  expect(migrationIssueText(collision, i18n)).toBe(
    'Target shop title ID is already linked to a different title.',
  );

  await activateLocale('es');
  expect(migrationIssueText(collision, i18n)).toBe(
    'El ID de título de la tienda de destino ya está vinculado a otro título.',
  );
  expect(migrationSeverityLabel('warning', i18n)).toBe('aviso');
  expect(migrationBandLabel('exact', i18n)).toBe('exacta');
});

it('keeps the data layer text for a code the catalog does not know', async () => {
  await activateLocale('es');
  expect(
    migrationIssueText(
      { code: 'migration.future', message: 'A new data-layer finding.', severity: 'info' },
      i18n,
    ),
  ).toBe('A new data-layer finding.');
});
