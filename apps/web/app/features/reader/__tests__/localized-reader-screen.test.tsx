// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { activateLocale } from '@/i18n/runtime';
import { LocaleScope } from '@/i18n/LocaleScope';

const captured = vi.hoisted(() => ({ labels: [] as unknown[] }));

vi.mock('@app/reader/react', () => ({
  ReaderScreen: (props: Record<string, unknown>) => {
    captured.labels.push(props['labels']);
    return null;
  },
}));

import { LocalizedReaderScreen } from '../components/LocalizedReaderScreen.js';

const PROPS = {
  data: undefined,
  isLoading: false,
  isError: false,
  chromeVisible: false,
  onToggleChrome: () => {},
};

afterEach(async () => {
  cleanup();
  captured.labels = [];
  await activateLocale('en');
});

it('resolves stable label objects per locale and switches them when the catalog changes', async () => {
  await activateLocale('en');
  const { rerender } = render(
    <LocaleScope>
      <LocalizedReaderScreen {...PROPS} />
    </LocaleScope>,
  );
  rerender(
    <LocaleScope>
      <LocalizedReaderScreen {...PROPS} />
    </LocaleScope>,
  );
  expect(captured.labels).toHaveLength(2);
  expect(captured.labels[0]).toBe(captured.labels[1]);
  expect((captured.labels[0] as { controls: string }).controls).toBe('Reader controls');

  await activateLocale('es');
  rerender(
    <LocaleScope>
      <LocalizedReaderScreen {...PROPS} />
    </LocaleScope>,
  );
  const spanish = captured.labels.at(-1) as { controls: string; settingsTitle: string };
  expect(spanish.controls).toBe('Controles del lector');
  expect(spanish.settingsTitle).toBe('Ajustes del lector');
  expect(spanish).not.toBe(captured.labels[0]);
});
