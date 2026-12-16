/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toProviderId } from '@app/shared';
import type { ProviderManifest, ProviderSettingsValues } from '@app/shared';

import { ProviderSettingsForm } from '../ProviderSettingsForm.js';

const manifest: ProviderManifest = {
  id: toProviderId('p'),
  name: 'P',
  version: '1',
  source: { url: 'https://p.example' },
  compatibility: { platforms: ['web'] },
  capabilities: {
    'discovery.search': true,
    'metadata.languages': true,
    'content.nsfw': true,
    'content.ratingFilter': true,
    'content.tagFilter': true,
  },
  capabilityDetails: [{ key: 'ops.officialApi', supported: true, rateLimitRpm: 40 }],
  settingsSupport: {
    defaultSorts: ['latest', 'popular'],
    providerOptionKeys: ['quality'],
  },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: true, suggestive: true, violence: false },
};

function renderForm(
  settings: ProviderSettingsValues = {},
  overrides: Partial<Parameters<typeof ProviderSettingsForm>[0]> = {},
) {
  const onSave = vi.fn<(value: ProviderSettingsValues) => void>();
  render(
    <ProviderSettingsForm
      manifest={manifest}
      settings={settings}
      isSaving={false}
      isSaved={false}
      errorMessage={null}
      onSave={onSave}
      {...overrides}
    />,
  );
  return { onSave };
}

describe('ProviderSettingsForm', () => {
  it('Given a pending save, Then the button keeps its label so a fast save cannot flash', () => {
    renderForm({}, { isSaving: true });

    expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
    expect(screen.queryByText('Saving…')).toBeNull();
  });

  it('Given a provider without declared settings, Then no settings form renders', () => {
    render(
      <ProviderSettingsForm
        manifest={{
          ...manifest,
          capabilities: { 'discovery.search': true },
          capabilityDetails: [],
          settingsSupport: {},
        }}
        settings={{}}
        isSaving={false}
        isSaved={false}
        errorMessage={null}
        onSave={() => {}}
      />,
    );
    expect(screen.queryByTestId('provider-settings-form')).not.toBeInTheDocument();
  });

  it('Given a provider with settings capabilities, Then only declared fields render', () => {
    renderForm();
    expect(screen.getByLabelText('Content languages')).toBeInTheDocument();
    // The list only appears once the override is explicit; inheriting shows none.
    expect(screen.queryByLabelText('Selected languages')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Allow mature content')).toBeInTheDocument();
    expect(screen.getByLabelText('Safe')).toBeInTheDocument();
    expect(screen.getByLabelText('Included tags')).toBeInTheDocument();
    expect(screen.getByLabelText('Excluded tags')).toBeInTheDocument();
    expect(screen.getByLabelText('Default sort')).toBeInTheDocument();
    expect(screen.getByLabelText('Rate limit override (requests per minute)')).toBeInTheDocument();
    expect(screen.getByLabelText('quality')).toBeInTheDocument();
    expect(screen.queryByLabelText('Region / locale')).not.toBeInTheDocument();
  });

  it('Given edited fields, When Save is pressed, Then normalized declared settings are sent', async () => {
    const user = userEvent.setup();
    const { onSave } = renderForm();

    await user.click(screen.getByLabelText('Content languages'));
    await user.click(await screen.findByRole('option', { name: 'Selected languages' }));
    await user.type(screen.getByRole('textbox', { name: 'Selected languages' }), 'en, ja');
    await user.type(screen.getByLabelText('Included tags'), 'tag-a');
    await user.click(screen.getByLabelText('Allow mature content'));
    await user.type(screen.getByLabelText('Rate limit override (requests per minute)'), '60');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(onSave).toHaveBeenCalledWith({
      contentSelection: { kind: 'only', tags: ['en', 'ja'] },
      nsfwAllowed: true,
      includedTags: ['tag-a'],
      rateLimitOverrideRpm: 60,
    });
  });

  it('Given invalid rate text, Then the form reports it and saves nothing', async () => {
    const user = userEvent.setup();
    const { onSave } = renderForm();

    await user.type(screen.getByLabelText('Rate limit override (requests per minute)'), '-1');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText('Rate limit must be a non-negative number.')).toBeInTheDocument();
  });

  it('Given an empty selected-language list, Then the default English validation copy is unchanged', async () => {
    const user = userEvent.setup();
    const { onSave } = renderForm();

    await user.click(screen.getByLabelText('Content languages'));
    await user.click(await screen.findByRole('option', { name: 'Selected languages' }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Enter at least one language for a language list, or choose another language option.',
      ),
    ).toBeInTheDocument();
  });

  it('Given localized validation copy, Then both draft validation errors render by code', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    const { onSave } = renderForm(
      {},
      {
        labels: {
          validationError: (code, fallbackMessage) => {
            seen.push(code);
            if (code === 'extensions.core.settings.bad_languages') {
              return 'Introduce al menos un idioma o elige otra opción de idioma.';
            }
            if (code === 'extensions.core.settings.bad_rate_limit') {
              return 'El límite de peticiones debe ser un número no negativo.';
            }
            return fallbackMessage;
          },
        },
      },
    );

    await user.type(screen.getByLabelText('Rate limit override (requests per minute)'), '-1');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(seen).toEqual(['extensions.core.settings.bad_rate_limit']);
    expect(
      screen.getByText('El límite de peticiones debe ser un número no negativo.'),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    await user.click(screen.getByLabelText('Content languages'));
    await user.click(await screen.findByRole('option', { name: 'Selected languages' }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(seen).toEqual([
      'extensions.core.settings.bad_rate_limit',
      'extensions.core.settings.bad_languages',
    ]);
    expect(
      screen.getByText('Introduce al menos un idioma o elige otra opción de idioma.'),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('Given saved settings, Then the draft is prefilled and can be reset', async () => {
    const user = userEvent.setup();
    renderForm({ contentSelection: { kind: 'only', tags: ['en', 'ja'] } });
    const input = screen.getByRole('textbox', { name: 'Selected languages' });
    expect(input).toHaveValue('en, ja');

    await user.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(screen.queryByLabelText('Selected languages')).not.toBeInTheDocument();
  });

  it('Given a no-match draft, Then the inline notice lists available choices, keeps focus and never blocks saving other fields', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(value: ProviderSettingsValues) => void>();
    const { rerender } = render(
      <ProviderSettingsForm
        manifest={{ ...manifest, languages: ['en', 'ja'] }}
        settings={{}}
        isSaving={false}
        isSaved={false}
        errorMessage={null}
        onSave={onSave}
        appContentSelection={{ kind: 'all' }}
        renderContentNoMatch={({ available, onUseAvailable }) => (
          <div data-testid="provider-no-match">
            <span>{available.join(',')}</span>
            <button type="button" onClick={onUseAvailable}>
              Use available
            </button>
          </div>
        )}
      />,
    );
    await user.click(screen.getByLabelText('Content languages'));
    await user.click(await screen.findByRole('option', { name: 'Selected languages' }));
    const input = screen.getByRole('textbox', { name: 'Selected languages' });
    await user.type(input, 'ko');

    expect(screen.getByTestId('provider-no-match')).toHaveTextContent('en,ja');
    expect(input).toHaveFocus();
    // Other fields stay editable and save still submits the explicit no-match.
    await user.type(screen.getByLabelText('Included tags'), 'tag-a');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        contentSelection: { kind: 'only', tags: ['ko'] },
        includedTags: ['tag-a'],
      }),
    );

    rerender(
      <ProviderSettingsForm
        manifest={{ ...manifest, languages: ['en', 'ja'] }}
        settings={{}}
        isSaving={false}
        isSaved={false}
        errorMessage={null}
        onSave={onSave}
        appContentSelection={{ kind: 'all' }}
        renderContentNoMatch={({ available, onUseAvailable }) => (
          <div data-testid="provider-no-match">
            <span>{available.join(',')}</span>
            <button type="button" onClick={onUseAvailable}>
              Use available
            </button>
          </div>
        )}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Use available' }));
    expect(screen.getByRole('textbox', { name: 'Selected languages' })).toHaveValue('en, ja');
  });

  it('Given an inherited app selection with no overlap, Then the preview warns before save', () => {
    renderForm(
      {},
      {
        manifest: { ...manifest, languages: ['en', 'ja'] },
        appContentSelection: { kind: 'only', tags: ['ko'] },
        renderContentNoMatch: ({ available }) => (
          <div data-testid="provider-no-match">{available.join(',')}</div>
        ),
      },
    );
    expect(screen.getByTestId('provider-no-match')).toHaveTextContent('en,ja');
  });

  it('Given a save error, Then it is shown', () => {
    renderForm({}, { errorMessage: 'Provider settings.contentSelection: invalid' });
    expect(screen.getByText('Settings not saved')).toBeInTheDocument();
    expect(screen.getByText('Provider settings.contentSelection: invalid')).toBeInTheDocument();
  });

  it('Given a completed save, Then the saved confirmation is shown', () => {
    renderForm({}, { isSaved: true });
    expect(screen.getByText('Settings saved.')).toBeVisible();
  });

  it('Given only auth support, Then a stored session is explained and undeclared settings stay hidden', () => {
    const authManifest: ProviderManifest = {
      ...manifest,
      capabilities: { 'auth.login': true },
      capabilityDetails: [],
      settingsSupport: {},
    };
    renderForm({ authStatePlaceholder: 'session' }, { manifest: authManifest });

    expect(
      screen.getByText('The provider reports an active session on this device.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Content languages')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Allow mature content')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Safe')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Included tags')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Region / locale')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Default sort')).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Rate limit override (requests per minute)'),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('quality')).not.toBeInTheDocument();
  });

  it('Given auth support without a stored session, Then the sign-in placeholder explains the build limitation', () => {
    const authManifest: ProviderManifest = {
      ...manifest,
      capabilities: { 'auth.login': true },
      capabilityDetails: [],
      settingsSupport: {},
    };
    renderForm({}, { manifest: authManifest });

    expect(
      screen.getByText(
        'Provider sign-in is not available in this build. This placeholder is saved for when it is.',
      ),
    ).toBeInTheDocument();
  });

  it('Given saved region and sort values, Then selects change, clear and fall back to raw sort labels', async () => {
    const user = userEvent.setup();
    const regionManifest: ProviderManifest = {
      ...manifest,
      capabilities: { 'discovery.search': true },
      capabilityDetails: [],
      settingsSupport: {
        regionLocales: ['en-US', 'ja-JP'],
        defaultSorts: ['latest', 'relevance'],
      },
    };
    const { onSave } = renderForm(
      { regionLocale: 'ja-JP', defaultSort: 'relevance' },
      { manifest: regionManifest },
    );

    expect(screen.getByLabelText('Default sort')).toHaveTextContent('relevance');
    expect(screen.getByLabelText('Region / locale')).toHaveTextContent('ja-JP');

    await user.click(screen.getByLabelText('Default sort'));
    await user.click(await screen.findByRole('option', { name: 'Provider default' }));
    await user.click(screen.getByLabelText('Region / locale'));
    await user.click(await screen.findByRole('option', { name: 'en-US' }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(onSave).toHaveBeenLastCalledWith({ regionLocale: 'en-US' });

    await user.click(screen.getByLabelText('Default sort'));
    await user.click(await screen.findByRole('option', { name: 'Latest updates' }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(onSave).toHaveBeenLastCalledWith({
      regionLocale: 'en-US',
      defaultSort: 'latest',
    });
  });

  it('Given the language select, Then all and inherit choices are saved without an explicit list', async () => {
    const user = userEvent.setup();
    const { onSave } = renderForm();

    await user.click(screen.getByLabelText('Content languages'));
    await user.click(await screen.findByRole('option', { name: 'All languages' }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(onSave).toHaveBeenLastCalledWith({
      contentSelection: { kind: 'all' },
      nsfwAllowed: false,
    });

    await user.click(screen.getByLabelText('Content languages'));
    await user.click(await screen.findByRole('option', { name: 'Use app setting' }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(onSave).toHaveBeenLastCalledWith({ nsfwAllowed: false });
  });

  it('Given a rating filter, Then toggling it on saves it and toggling it off drops it', async () => {
    const user = userEvent.setup();
    const { onSave } = renderForm();

    await user.click(screen.getByLabelText('Safe'));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ contentRatingFilters: ['safe'] }),
    );

    await user.click(screen.getByLabelText('Safe'));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(onSave).toHaveBeenLastCalledWith({ nsfwAllowed: false });
  });
});
