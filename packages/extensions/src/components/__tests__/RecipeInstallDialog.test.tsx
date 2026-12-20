/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { RecipeInstallDialog } from '../RecipeInstallDialog.js';
import type { PublisherKeyTrustInfo, RecipeInstallReview } from '../../core/index.js';

const OFFICIAL_KEY_TRUST: PublisherKeyTrustInfo = {
  publisherId: 'mangaverse',
  keyId: 'mangaverse-slice13-reference',
  algorithm: 'Ed25519',
  publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
  fingerprint: 'A'.repeat(43),
  displayFingerprint: 'AAAA AAAA AAAA AAAA AAAA AA',
  status: 'official',
  trusted: true,
  record: {
    keyId: 'mangaverse-slice13-reference',
    publisherId: 'mangaverse',
    algorithm: 'Ed25519',
    publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
    status: 'active',
  },
};

const CUSTOM_FIRST_USE_KEY_TRUST: PublisherKeyTrustInfo = {
  publisherId: 'custom-publisher',
  keyId: 'custom-key-1',
  algorithm: 'Ed25519',
  publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
  fingerprint: 'dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo',
  displayFingerprint: 'dBGr IDHr iRri GJrs BWMU 8Q',
  status: 'first-use',
  trusted: false,
  firstSeenAt: '2026-06-01T00:00:00.000Z',
  record: {
    keyId: 'custom-key-1',
    publisherId: 'custom-publisher',
    algorithm: 'Ed25519',
    publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
    status: 'active',
  },
};

const CUSTOM_TRUSTED_KEY_TRUST: PublisherKeyTrustInfo = {
  ...CUSTOM_FIRST_USE_KEY_TRUST,
  status: 'trusted-custom',
  trusted: true,
  verifiedAt: '2026-06-01T00:00:05.000Z',
};

const REVIEW: RecipeInstallReview = {
  state: 'install',
  recipe: { id: 'comick-recipe' } as RecipeInstallReview['recipe'],
  providerId: 'comick-recipe',
  name: 'Comick (recipe)',
  version: '1.0.0',
  previousVersion: null,
  sourceUrl: 'https://comick.dev',
  checksum: 'a'.repeat(64),
  domains: ['api.comick.dev', 'meo.comick.pictures'],
  permissions: ['network.http', 'storage.local'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: true, violence: false },
  capabilities: ['search'],
  manifestUrl: null,
  update: null,
  authenticity: { status: 'unverified', reason: 'unsigned-manual' },
};

const UPDATE: RecipeInstallReview = {
  ...REVIEW,
  state: 'update',
  version: '1.1.0',
  previousVersion: '1.0.0',
  update: {
    changed: true,
    version: { from: '1.0.0', to: '1.1.0' },
    domainsAdded: ['cdn.comick.dev'],
    domainsRemoved: [],
    capabilitiesAdded: [],
    capabilitiesRemoved: [],
    languagesAdded: [],
    languagesRemoved: [],
    contentFlagChanges: [],
    domainChange: true,
  },
};

function noop() {}

function renderDialog(overrides: Partial<Parameters<typeof RecipeInstallDialog>[0]> = {}) {
  render(
    <RecipeInstallDialog
      open
      onOpenChange={noop}
      review={null}
      isLoading={false}
      errorMessage={null}
      onReviewText={noop}
      onReviewUrl={noop}
      onReviewFile={noop}
      onConfirm={noop}
      onCancel={noop}
      {...overrides}
    />,
  );
}

describe('RecipeInstallDialog', () => {
  it('Given a reviewed recipe with a no-match selection, Then the notice shows and confirm stays available', () => {
    const onConfirm = vi.fn<() => void>();
    renderDialog({
      review: REVIEW,
      contentNoMatchNotice: <div data-testid="recipe-no-match">en</div>,
      onConfirm,
    });
    expect(screen.getByTestId('recipe-no-match')).toHaveTextContent('en');
    screen.getByRole('button', { name: 'Confirm install' }).click();
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('Given pasted JSON, When reviewed, Then the exact text reaches the prepare handler', async () => {
    const user = userEvent.setup();
    const onReviewText = vi.fn<() => void>();
    renderDialog({ onReviewText });
    const dialog = screen.getByTestId('recipe-install-dialog');
    const textarea = dialog.querySelector('textarea')!;
    await user.click(textarea);
    await user.paste('{"schemaVersion":1}');
    await user.click(screen.getByRole('button', { name: 'Review recipe' }));
    expect(onReviewText).toHaveBeenCalledWith('{"schemaVersion":1}');
  });

  it('Given the database is still opening, Then review actions stay disabled', () => {
    renderDialog({ ready: false });
    expect(screen.getByRole('button', { name: 'Loading…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Load' })).toBeDisabled();
  });

  it('Given a valid recipe review, Then name, version, source, domains, languages and checksum show', () => {
    renderDialog({ review: REVIEW });
    const dialog = screen.getByTestId('recipe-install-dialog');
    expect(dialog).toHaveTextContent('Comick (recipe)');
    expect(dialog).toHaveTextContent('comick-recipe · v1.0.0');
    expect(dialog).toHaveTextContent('https://comick.dev');
    expect(dialog).toHaveTextContent('api.comick.dev');
    expect(dialog).toHaveTextContent('en');
    expect(screen.getByTestId('recipe-checksum')).toHaveTextContent('a'.repeat(64));
    expect(screen.getByRole('button', { name: 'Confirm install' })).toBeEnabled();
  });

  it('confirms a reviewed recipe without offering or sending web approval', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn<() => void>();
    renderDialog({ review: REVIEW, onConfirm });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm install' }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith();
  });

  it('Given an invalid recipe, Then the path-specific error shows and nothing is confirmable', () => {
    renderDialog({ errorMessage: 'Recipe is invalid at operations.search.map.title: required' });
    expect(screen.getByText(/Recipe is invalid at operations.search.map.title/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Confirm install' })).toBeNull();
  });

  it('Given an update with a new domain, Then the diff calls out the domain change before applying', () => {
    renderDialog({ review: UPDATE });
    expect(screen.getByTestId('recipe-update-diff')).toHaveTextContent('1.0.0 → 1.1.0');
    expect(screen.getByTestId('recipe-update-diff')).toHaveTextContent('cdn.comick.dev');
    expect(screen.getByText('Network domains changed')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Apply update' })).toBeEnabled();
  });

  it('shows the URL to be used for future updates during review', () => {
    renderDialog({ review: { ...UPDATE, manifestUrl: 'https://example.org/recipe.json' } });
    expect(screen.getByText('https://example.org/recipe.json')).toBeVisible();
  });

  it('Given a reviewed recipe update, Then source, capabilities, content flags and digest stay visible before consent', () => {
    renderDialog({ review: UPDATE });
    const dialog = screen.getByTestId('recipe-install-dialog');

    expect(dialog).toHaveTextContent('Source');
    expect(dialog).toHaveTextContent('Permissions');
    expect(dialog).toHaveTextContent('HTTP network, Local storage');
    expect(dialog).toHaveTextContent('Capabilities');
    expect(dialog).toHaveTextContent('Content flags');
    expect(dialog).toHaveTextContent('Suggestive');
    expect(screen.getByTestId('recipe-checksum')).toHaveTextContent('a'.repeat(64));
    expect(dialog).toHaveTextContent('Network domains changed');
    expect(dialog).toHaveTextContent('1.0.0 → 1.1.0');
  });

  it('shows verified publisher proof before confirmation and marks unsigned manual recipes unverified', () => {
    renderDialog({
      review: {
        ...REVIEW,
        authenticity: {
          status: 'verified',
          registryId: 'official',
          publisherId: 'mangaverse',
          keyId: 'mangaverse-slice13-reference',
          revision: 1,
          keyTrust: OFFICIAL_KEY_TRUST,
        },
      },
    });
    const dialog = screen.getByTestId('recipe-install-dialog');
    expect(dialog).toHaveTextContent('mangaverse (mangaverse-slice13-reference)');
    expect(screen.getByTestId('recipe-signature')).toHaveTextContent(
      'Verified Ed25519 (key mangaverse-slice13-reference, revision 1)',
    );
    expect(screen.getByRole('button', { name: 'Confirm install' })).toBeEnabled();
  });

  it('labels an unsigned manual desktop review as unverified', () => {
    renderDialog({ review: REVIEW });
    expect(screen.getByTestId('recipe-signature')).toHaveTextContent(
      'Unverified — unsigned manual recipe',
    );
    expect(screen.queryByTestId('key-trust-prompt')).not.toBeInTheDocument();
  });

  it('shows custom-key fingerprint and requires explicit trust separate from install confirmation', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn<() => void>();
    const onTrustKey = vi.fn<(trust: PublisherKeyTrustInfo) => void>();
    renderDialog({
      review: {
        ...REVIEW,
        authenticity: {
          status: 'verified',
          registryId: 'official',
          publisherId: 'custom-publisher',
          keyId: 'custom-key-1',
          revision: 1,
          keyTrust: CUSTOM_FIRST_USE_KEY_TRUST,
        },
      },
      onConfirm,
      onTrustKey,
    });

    const prompt = screen.getByTestId('key-trust-prompt');
    expect(prompt).toBeVisible();
    expect(prompt).toHaveTextContent('custom-publisher');
    expect(prompt).toHaveTextContent('custom-key-1');
    expect(screen.getByTestId('key-trust-fingerprint')).toHaveTextContent(
      'dBGr IDHr iRri GJrs BWMU 8Q',
    );
    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('First use (unverified)');
    expect(screen.getByTestId('recipe-signature')).toHaveTextContent('publisher key unverified');

    // Trusting the key is a separate decision from installing the recipe.
    await user.click(screen.getByRole('button', { name: 'Trust this key' }));
    expect(onTrustKey).toHaveBeenCalledExactlyOnceWith(CUSTOM_FIRST_USE_KEY_TRUST);
    expect(onConfirm).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Confirm install' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onTrustKey).toHaveBeenCalledOnce();
  });

  it('reflects out-of-band trust without changing the install button or auto-confirming', () => {
    const onConfirm = vi.fn<() => void>();
    renderDialog({
      review: {
        ...REVIEW,
        authenticity: {
          status: 'verified',
          registryId: 'official',
          publisherId: 'custom-publisher',
          keyId: 'custom-key-1',
          revision: 1,
          keyTrust: CUSTOM_FIRST_USE_KEY_TRUST,
        },
      },
      trustedKey: CUSTOM_TRUSTED_KEY_TRUST,
      onConfirm,
    });
    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('Trusted');
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
    expect(screen.getByTestId('recipe-signature')).toHaveTextContent(
      'custom key trusted out of band',
    );
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('never shows a TOFU key prompt for the official root key', () => {
    renderDialog({
      review: {
        ...REVIEW,
        authenticity: {
          status: 'verified',
          registryId: 'official',
          publisherId: 'mangaverse',
          keyId: 'mangaverse-slice13-reference',
          revision: 1,
          keyTrust: OFFICIAL_KEY_TRUST,
        },
      },
    });
    expect(screen.queryByTestId('key-trust-prompt')).not.toBeInTheDocument();
  });

  it('Given empty permissions, languages and capabilities, Then the review labels each absent list', () => {
    renderDialog({
      review: { ...REVIEW, permissions: [], languages: [], capabilities: [], domains: [] },
    });

    const dialog = screen.getByTestId('recipe-install-dialog');
    expect(dialog).toHaveTextContent('None declared');
    expect(screen.getAllByText('—')).toHaveLength(2);
  });

  it('Given an update touching every compared field, Then the diff lists all changes and content flag transitions', () => {
    const richUpdate: RecipeInstallReview = {
      ...UPDATE,
      update: {
        changed: true,
        version: { from: '1.0.0', to: '1.1.0' },
        domainsAdded: ['new.example'],
        domainsRemoved: ['old.example'],
        capabilitiesAdded: ['search'],
        capabilitiesRemoved: ['browseLatest'],
        languagesAdded: ['ja'],
        languagesRemoved: ['fr'],
        contentFlagChanges: [
          { flag: 'nsfw', from: true, to: false },
          { flag: 'violence', from: false, to: true },
        ],
        domainChange: true,
      },
    };
    renderDialog({ review: richUpdate });

    const diff = screen.getByTestId('recipe-update-diff');
    expect(diff).toHaveTextContent('Network domains changed');
    for (const label of [
      'Version',
      'Domains added',
      'Domains removed',
      'Capabilities added',
      'Capabilities removed',
      'Languages added',
      'Languages removed',
      'Content flags changed',
    ]) {
      expect(diff).toHaveTextContent(label);
    }
    expect(diff).toHaveTextContent('new.example');
    expect(diff).toHaveTextContent('old.example');
    expect(diff).toHaveTextContent('Search');
    expect(diff).toHaveTextContent('Latest updates');
    expect(diff).toHaveTextContent('ja');
    expect(diff).toHaveTextContent('fr');
    expect(diff).toHaveTextContent('nsfw: yes → no; violence: no → yes');
  });

  it('Given an update with no user-visible changes, Then the diff says confirming still replaces the document', () => {
    renderDialog({
      review: {
        ...UPDATE,
        update: {
          changed: false,
          version: null,
          domainsAdded: [],
          domainsRemoved: [],
          capabilitiesAdded: [],
          capabilitiesRemoved: [],
          languagesAdded: [],
          languagesRemoved: [],
          contentFlagChanges: [],
          domainChange: false,
        },
      },
    });

    const diff = screen.getByTestId('recipe-update-diff');
    expect(diff).not.toHaveTextContent('Network domains changed');
    expect(diff).not.toHaveTextContent('Domains added');
    expect(diff).toHaveTextContent(
      'No user-visible changes. Confirming still replaces the stored document.',
    );
  });

  it('Given a trusted key that does not match the review, Then the review keeps showing its own key trust', () => {
    renderDialog({
      review: {
        ...REVIEW,
        authenticity: {
          status: 'verified',
          registryId: 'official',
          publisherId: 'custom-publisher',
          keyId: 'custom-key-1',
          revision: 1,
          keyTrust: CUSTOM_FIRST_USE_KEY_TRUST,
        },
      },
      trustedKey: { ...CUSTOM_TRUSTED_KEY_TRUST, fingerprint: 'other-fingerprint' },
    });

    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('First use (unverified)');
    expect(screen.getByTestId('key-trust-fingerprint')).toHaveTextContent(
      'dBGr IDHr iRri GJrs BWMU 8Q',
    );
    expect(screen.getByTestId('recipe-signature')).toHaveTextContent('publisher key unverified');
  });
});

describe('RecipeInstallDialog input and footer states', () => {
  it('Given the recipe URL field, When Load is pressed, Then the trimmed URL reaches the handler', async () => {
    const user = userEvent.setup();
    const onReviewUrl = vi.fn<(url: string) => void>();
    const onCancel = vi.fn<() => void>();
    renderDialog({ onReviewUrl, onCancel });

    await user.type(screen.getByLabelText('Recipe URL'), '  https://example.com/recipe.json  ');
    await user.click(screen.getByRole('button', { name: 'Load' }));

    expect(onReviewUrl).toHaveBeenCalledExactlyOnceWith('https://example.com/recipe.json');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('Given a chosen recipe file, Then the file reaches the handler; an empty selection does nothing', async () => {
    const user = userEvent.setup();
    const onReviewFile = vi.fn<(file: File) => void>();
    renderDialog({ onReviewFile });

    const input = screen.getByLabelText('Recipe file');
    const file = new File(['{"schemaVersion":1}'], 'recipe.json', { type: 'application/json' });
    await user.upload(input, file);
    expect(onReviewFile).toHaveBeenCalledExactlyOnceWith(file);

    onReviewFile.mockClear();
    Object.defineProperty(input, 'files', { value: [], configurable: true });
    fireEvent.change(input);
    expect(onReviewFile).not.toHaveBeenCalled();
  });

  it('Given a loading review request, Then the inputs and actions lock with reviewing copy', () => {
    renderDialog({ isLoading: true });

    expect(screen.getByRole('button', { name: 'Reviewing…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Load' })).toBeDisabled();
    expect(screen.getByLabelText('Recipe file')).toBeDisabled();
    expect(screen.getByLabelText('Recipe URL')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('Given a review being applied, Then the confirmation locks with applying copy', () => {
    renderDialog({ review: UPDATE, isLoading: true });

    expect(screen.getByRole('button', { name: 'Applying…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});
