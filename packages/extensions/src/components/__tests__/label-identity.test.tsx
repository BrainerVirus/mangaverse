// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';
import type { ProviderDetailData } from '../../types.js';
import { ProviderDetailPage } from '../ProviderDetailPage.js';
import type * as ProviderSettingsFormModule from '../ProviderSettingsForm.js';
import {
  DEFAULT_PROVIDER_SETTINGS_FORM_LABELS,
  type ProviderSettingsFormLabels,
} from '../ProviderSettingsForm.js';

const captured = vi.hoisted(() => ({ labels: [] as unknown[] }));

vi.mock('../ProviderSettingsForm.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderSettingsFormModule>();
  return {
    ...actual,
    ProviderSettingsForm: (props: { labels?: unknown }) => {
      captured.labels.push(props.labels);
      return null;
    },
  };
});

afterEach(() => {
  cleanup();
  captured.labels = [];
});

const MANIFEST: ProviderManifest = {
  id: toProviderId('demo'),
  name: 'Demo',
  version: '1.0.0',
  source: { url: 'https://demo.example' },
  compatibility: { platforms: ['web'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

const DATA: ProviderDetailData = {
  provider: {
    id: toExtensionInstallId('demo'),
    manifest: MANIFEST,
    sourceUrl: 'https://demo.example',
    installedVersion: '1.0.0',
    enabled: true,
    installedAt: '2026-01-01T00:00:00.000Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  },
  capabilities: [],
  permissions: [],
  settings: {},
};

function page(labels?: Parameters<typeof ProviderDetailPage>[0]['labels']) {
  return (
    <ProviderDetailPage
      providerId="demo"
      data={DATA}
      isLoading={false}
      isError={false}
      onToggleEnabled={() => {}}
      onSaveSettings={() => {}}
      onRemove={() => {}}
      {...(labels === undefined ? {} : { labels })}
    />
  );
}

describe('ProviderDetailPage label identity', () => {
  it('keeps the nested merged labels stable across rerenders with the same labels object', () => {
    const custom: ProviderSettingsFormLabels = {
      ...DEFAULT_PROVIDER_SETTINGS_FORM_LABELS,
      saveSettings: 'Guardar ajustes',
    };
    const labels = { settingsForm: custom };
    const { rerender } = render(page(labels));
    const first = captured.labels.at(-1);
    expect(first).toBe(custom);

    rerender(page(labels));
    expect(captured.labels.at(-1)).toBe(first);

    const nextCustom: ProviderSettingsFormLabels = { ...custom };
    rerender(page({ settingsForm: nextCustom }));
    expect(captured.labels.at(-1)).toBe(nextCustom);
    expect(captured.labels.at(-1)).not.toBe(first);
  });

  it('keeps the default nested labels stable when no labels prop is passed', () => {
    const { rerender } = render(page());
    const first = captured.labels.at(-1);
    expect(first).toBe(DEFAULT_PROVIDER_SETTINGS_FORM_LABELS);
    rerender(page());
    expect(captured.labels.at(-1)).toBe(first);
  });
});
