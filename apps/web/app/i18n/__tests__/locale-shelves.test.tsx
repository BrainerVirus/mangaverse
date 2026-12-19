/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toLibraryViewId, validateLibraryShelfPredicate, type LibrarySavedView } from '@app/shared';
import { activateLocale } from '../runtime.js';
import { i18n } from '../runtime.js';
import { localizeSettingsNav } from '@/features/settings';
import { LibraryPage, ShelvesSettingsPage } from '@/features/library';
import { DEFAULT_LIBRARY_VIEW_STATE } from '@/features/library/view-state.js';

const shelf: LibrarySavedView = {
  id: toLibraryViewId('view-mine'),
  name: 'Mi estante',
  predicate: {
    version: 2,
    match: 'all',
    rules: [{ field: 'unreadCount', op: 'gte', value: 1 }],
  },
  position: 0,
};

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

describe('Spanish smart-shelf render probes', () => {
  it('localizes the settings nav entry and the shelves editor flow', async () => {
    await activateLocale('es');
    const sections = localizeSettingsNav((descriptor) => i18n._(descriptor));
    const items = sections.flatMap((section) => section.items);
    expect(items.find((item) => item.to === '/settings/shelves')).toMatchObject({
      label: 'Estantes inteligentes',
      value: 'Estantes de biblioteca basados en reglas',
    });

    const user = userEvent.setup();
    const created = vi.fn<(input: { name: string; predicate: unknown }) => Promise<void>>(
      async () => {},
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ShelvesSettingsPage
          shelves={[]}
          categories={[]}
          providers={[]}
          isLoading={false}
          isError={false}
          onCreate={created}
          onUpdate={async () => {}}
          onDelete={async () => {}}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Estantes inteligentes' })).toBeVisible();
    expect(screen.getByText('Aún no hay estantes inteligentes')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Nuevo estante' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Nuevo estante inteligente' });
    expect(dialog).toBeVisible();
    const name = screen.getByLabelText('Nombre de la vista');
    await user.click(screen.getByRole('button', { name: 'Crear estante' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El nombre de la vista no puede estar vacío.',
    );
    await user.type(name, 'Pendientes');
    await user.click(screen.getByRole('button', { name: 'Agregar regla' }));
    await user.click(screen.getByRole('button', { name: 'Crear estante' }));
    expect(created).toHaveBeenCalledTimes(1);
  });

  it('localizes the per-shelf empty state on the library page', async () => {
    await activateLocale('es');
    const predicate = validateLibraryShelfPredicate(shelf.predicate);
    expect(predicate.ok).toBe(true);
    render(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        savedViews={[shelf]}
        activeShelfId={shelf.id}
        onClearShelf={() => {}}
      />,
    );
    expect(screen.getByText('Ningún título coincide con «Mi estante»')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Quitar estante' })[0]).toBeVisible();
  });

  it('localizes plural shelf counts and the live preview', async () => {
    await activateLocale('es');
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ShelvesSettingsPage
          shelves={[shelf]}
          categories={[]}
          providers={[]}
          isLoading={false}
          isError={false}
          onCreate={async () => {}}
          onUpdate={async () => {}}
          onDelete={async () => {}}
          onPreview={async () => 2}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText('Todas las reglas · 1 regla')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Editar Mi estante' }));
    expect(await screen.findByText('Coinciden 2 títulos')).toBeVisible();
  });
});
