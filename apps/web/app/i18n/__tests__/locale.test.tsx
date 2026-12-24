import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { settingsQueryKeys } from '@/features/settings/query-keys';
import { LocaleBridge } from '../LocaleBridge.js';
import { getDefaultAppSettings, getDefaultReaderSettings } from '@app/shared';
import { AppSettingsPage } from '@/features/settings/components/AppSettingsPage';
import { OnboardingPage } from '@/features/onboarding/components/OnboardingPage';
import { getDefaultOnboardingState } from '@/features/onboarding/onboarding-state';
import { getDefaultThemeSettings } from '@/features/theme';
import { SignInForm } from '@/features/sync/components/SignInForm';
import { SyncStatusPanel } from '@/features/sync/components/SyncStatusPanel';
import { EMPTY_SYNC_OVERVIEW } from '@/features/sync/status';
import { formatters } from '../formatters.js';
import {
  cookieLocale,
  direction,
  LOCALE_COOKIE,
  resolveLocale,
  SUPPORTED_LOCALES,
} from '../locale.js';
import { activateLocale, followLocale, i18n } from '../runtime.js';
import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import { MangaCard } from '@/components/manga/manga-card.js';
import { DiscoverPage } from '@/features/search/components/DiscoverPage';
import {
  DEFAULT_LIBRARY_VIEW_STATE,
  LibraryPage,
  MangaChapterList,
  MangaDetailPage,
  MangaRelatedTitles,
} from '@/features/library';
import {
  KeyboardShortcutsEditor,
  ReaderSettingsPage,
} from '@/features/settings/components/ReaderSettingsPage';
import { StoragePage } from '@/features/storage/components/StoragePage';
import type { StorageSummary } from '@/features/storage/types';
import {
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  toProviderMappingId,
  type MangaIdentity,
} from '@app/shared';

vi.mock('@/providers/local-db-provider', () => ({
  useLocalDb: () => null,
  useLocalDbStatus: () => 'loading',
}));

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await activateLocale('en');
});

it('negotiates regional preferences and preserves the explicit fallback boundary', () => {
  // Exact tags win, and every supported locale maps to its canonical tag.
  expect(resolveLocale('pt-BR', ['es'])).toBe('pt-BR');
  expect(resolveLocale('pt-br', ['es'])).toBe('pt-BR');
  for (const locale of SUPPORTED_LOCALES) expect(resolveLocale(locale, [])).toBe(locale);

  // Region and script subtags resolve to an unambiguous single supported variant.
  expect(resolveLocale('system', ['ru', 'es-MX', 'en'])).toBe('es');
  expect(resolveLocale('system', [])).toBe('en');
  expect(resolveLocale('es-419', ['en'])).toBe('es');
  expect(resolveLocale('system', ['fr-CA', 'en'])).toBe('fr');
  expect(resolveLocale('system', ['de-AT'])).toBe('de');
  expect(resolveLocale('system', ['it-IT'])).toBe('it');
  expect(resolveLocale('system', ['en-GB'])).toBe('en');

  // Portuguese: bare `pt` picks the only Portuguese catalog (pt-BR), but an explicit
  // European/other-region preference is not silently served Brazilian Portuguese; it
  // falls through to the next browser preference and an explicit unsupported selection
  // falls back to English.
  expect(resolveLocale('system', ['pt'])).toBe('pt-BR');
  expect(resolveLocale('system', ['pt-PT', 'fr-CA'])).toBe('fr');
  expect(resolveLocale('system', ['pt-AO', 'es'])).toBe('es');
  expect(resolveLocale('pt-PT', [])).toBe('en');
  expect(resolveLocale('pt-PT', ['fr'])).toBe('en');

  // zh-Hans/zh-CN/zh-SG map to the Simplified catalog; zh-Hant/zh-TW/zh-HK/zh-MO never
  // resolve to it. A bare `zh` is ambiguous between the script families, so it is skipped
  // for the next browser preference or falls back to English.
  expect(resolveLocale('system', ['zh-Hans', 'en'])).toBe('zh-Hans');
  expect(resolveLocale('zh-Hans', ['es'])).toBe('zh-Hans');
  expect(resolveLocale('zh-hans', [])).toBe('zh-Hans');
  expect(resolveLocale('ZH-CN', ['es'])).toBe('zh-Hans');
  expect(resolveLocale('system', ['zh-CN', 'en'])).toBe('zh-Hans');
  expect(resolveLocale('system', ['zh-SG'])).toBe('zh-Hans');
  expect(resolveLocale('system', ['zh-Hant'])).toBe('en');
  expect(resolveLocale('system', ['zh-TW', 'de'])).toBe('de');
  expect(resolveLocale('system', ['zh-HK'])).toBe('en');
  expect(resolveLocale('system', ['zh-MO'])).toBe('en');
  expect(resolveLocale('system', ['zh'])).toBe('en');
  expect(resolveLocale('system', ['zh', 'ja'])).toBe('ja');
  expect(resolveLocale('zh-TW', [])).toBe('en');
  expect(resolveLocale('zh-Hant', ['ja'])).toBe('en');

  // Indonesian, Japanese and Korean resolve from their bare tags and unambiguous regions,
  // including case-insensitive input.
  expect(resolveLocale('system', ['id-ID'])).toBe('id');
  expect(resolveLocale('system', ['id'])).toBe('id');
  expect(resolveLocale('ID-id', [])).toBe('id');
  expect(resolveLocale('system', ['ja-JP', 'en'])).toBe('ja');
  expect(resolveLocale('system', ['ja'])).toBe('ja');
  expect(resolveLocale('JA-jp', [])).toBe('ja');
  expect(resolveLocale('system', ['ko-KR'])).toBe('ko');
  expect(resolveLocale('system', ['ko'])).toBe('ko');
  expect(resolveLocale('KO-kr', [])).toBe('ko');
  expect(resolveLocale('system', ['id-ID', 'en'])).toBe('id');
  expect(resolveLocale('system', ['zz-ZZ', 'ko-KR'])).toBe('ko');

  expect(cookieLocale('es')).toBe('es');
  expect(cookieLocale('pt-BR')).toBe('pt-BR');
  expect(cookieLocale('pt-br')).toBe('pt-BR');
  expect(cookieLocale('fr')).toBe('fr');
  expect(cookieLocale('de')).toBe('de');
  expect(cookieLocale('it')).toBe('it');
  expect(cookieLocale('id')).toBe('id');
  expect(cookieLocale('ja')).toBe('ja');
  expect(cookieLocale('zh-Hans')).toBe('zh-Hans');
  expect(cookieLocale('zh-hans')).toBe('zh-Hans');
  expect(cookieLocale('ko')).toBe('ko');
  expect(cookieLocale('ar')).toBe('en');
  expect(cookieLocale('zh-TW')).toBe('en');
  expect(cookieLocale('en-XA')).toBe('en');
  expect(cookieLocale(undefined)).toBe('en');
  expect(direction('ar-EG')).toBe('rtl');
  expect(direction('pt-BR')).toBe('ltr');
  expect(direction('ja')).toBe('ltr');
  expect(direction('zh-Hans')).toBe('ltr');
});

it('loads each added locale catalog and writes the resolved tag to document.lang and cookie', async () => {
  const expected = [
    ['pt-BR', 'Padrão do sistema'],
    ['fr', 'Langue par défaut du système'],
    ['de', 'Systemstandard'],
    ['it', 'Predefinito del sistema'],
    ['id', 'Bawaan sistem'],
    ['ja', 'システムの既定'],
    ['zh-Hans', '系统默认'],
    ['ko', '시스템 기본값'],
  ] as const;
  // Built at runtime so the catalog extractor does not add a test source reference.
  const systemLabelId = ['locale', 'system'].join('.');
  for (const [locale, systemLabel] of expected) {
    await activateLocale(locale);
    expect(document.documentElement.lang).toBe(locale);
    expect(document.cookie).toContain(`${LOCALE_COOKIE}=${locale}`);
    expect(i18n._(systemLabelId)).toBe(systemLabel);
  }
});

it('lists every supported locale in the picker with labels localized to the active catalog', async () => {
  await activateLocale('fr');
  const noop = vi.fn<() => void>();
  const user = userEvent.setup();
  render(
    <AppSettingsPage
      settings={{ ...getDefaultAppSettings(), locale: 'fr' }}
      isLoading={false}
      isError={false}
      onChange={noop}
    />,
  );
  const trigger = document.getElementById('locale');
  expect(trigger).not.toBeNull();
  expect(trigger).toHaveTextContent('Français');
  await user.click(trigger!);
  const optionNames = (await screen.findAllByRole('option')).map((option) => option.textContent);
  expect(optionNames).toEqual([
    'Langue par défaut du système',
    'Anglais',
    'Espagnol',
    'Portugais (Brésil)',
    'Français',
    'Allemand',
    'Italien',
    'Indonésien',
    'Japonais',
    'Chinois simplifié',
    'Coréen',
  ]);
});

it('lists the batch-2 locales in the picker with labels localized to each new catalog', async () => {
  const expected = [
    [
      'id',
      [
        'Bawaan sistem',
        'Bahasa Inggris',
        'Bahasa Spanyol',
        'Bahasa Portugis (Brasil)',
        'Bahasa Prancis',
        'Bahasa Jerman',
        'Bahasa Italia',
        'Bahasa Indonesia',
        'Bahasa Jepang',
        'Bahasa Mandarin (Sederhana)',
        'Bahasa Korea',
      ],
    ],
    [
      'ja',
      [
        'システムの既定',
        '英語',
        'スペイン語',
        'ポルトガル語（ブラジル）',
        'フランス語',
        'ドイツ語',
        'イタリア語',
        'インドネシア語',
        '日本語',
        '中国語（簡体字）',
        '韓国語',
      ],
    ],
    [
      'zh-Hans',
      [
        '系统默认',
        '英语',
        '西班牙语',
        '葡萄牙语（巴西）',
        '法语',
        '德语',
        '意大利语',
        '印度尼西亚语',
        '日语',
        '简体中文',
        '韩语',
      ],
    ],
    [
      'ko',
      [
        '시스템 기본값',
        '영어',
        '스페인어',
        '포르투갈어(브라질)',
        '프랑스어',
        '독일어',
        '이탈리아어',
        '인도네시아어',
        '일본어',
        '중국어(간체)',
        '한국어',
      ],
    ],
  ] as const;
  const noop = vi.fn<() => void>();
  const user = userEvent.setup();
  for (const [locale, optionNames] of expected) {
    await activateLocale(locale);
    render(
      <AppSettingsPage
        settings={{ ...getDefaultAppSettings(), locale }}
        isLoading={false}
        isError={false}
        onChange={noop}
      />,
    );
    await user.click(document.getElementById('locale')!);
    const rendered = (await screen.findAllByRole('option')).map((option) => option.textContent);
    expect(rendered).toEqual([...optionNames]);
    cleanup();
  }
});

it('follows browser changes only while system is selected', async () => {
  const languages = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['es-ES']);
  const stop = followLocale('system');
  await waitFor(() => expect(document.documentElement.lang).toBe('es'));
  expect(document.cookie).toContain(`${LOCALE_COOKIE}=es`);
  languages.mockReturnValue(['en']);
  window.dispatchEvent(new Event('languagechange'));
  await waitFor(() => expect(document.documentElement.lang).toBe('en'));
  stop();
  const end = followLocale('es');
  await waitFor(() => expect(document.documentElement.lang).toBe('es'));
  window.dispatchEvent(new Event('languagechange'));
  await Promise.resolve();
  expect(document.documentElement.lang).toBe('es');
  end();
});

it('formats with the active catalog and orders titles numerically', async () => {
  await activateLocale('es');
  const f = formatters();
  expect(formatters()).toBe(f);
  expect(f.date.format(new Date(2026, 0, 2))).toContain('ene');
  expect(f.number.format(1.5)).toBe('1,5');
  expect(f.relative.format(-2, 'day')).toBe('hace 2 días');
  expect(f.list.format(['A', 'B'])).toBe('A y B');
  expect(f.plural.select(1)).toBe('one');
  expect(['Tomo 10', 'Tomo 2'].sort(f.collator.compare)).toEqual(['Tomo 2', 'Tomo 10']);
  expect(f.collator.compare('ñ', 'nz')).toBeGreaterThan(0);
});

it('renders the typed content-selection no-match warning from the Spanish catalog', async () => {
  await activateLocale('es');
  render(
    <ContentSelectionNoMatchAlert
      testId="no-match"
      context="search-filter"
      temporaryFilter="haw"
      sources={[{ label: 'MangaDex', available: ['en', 'ja'] }]}
    />,
  );
  expect(screen.getByTestId('no-match')).toHaveTextContent(
    'Ningún resultado coincide con el filtro de idioma',
  );
  expect(screen.getByTestId('no-match')).toHaveTextContent('MangaDex ofrece: en, ja.');
  expect(screen.getByTestId('no-match')).toHaveTextContent(
    'El filtro temporal haw solo se aplica a esta búsqueda',
  );
});

it('renders the Discover surface from the Spanish catalog', async () => {
  await activateLocale('es');
  const manga: MangaIdentity = {
    id: toMangaId('m1'),
    canonicalTitle: 'Uno',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [],
    defaultProviderMappingId: toProviderMappingId('map-1'),
    merged: false,
  };
  const noop = vi.fn<() => void>();
  render(
    <DiscoverPage
      data={{
        providers: [
          {
            providerId: 'p',
            providerName: 'MangaDex',
            sections: [
              {
                id: 'trending',
                title: 'Tendencias',
                capability: 'discovery.browse',
                results: [manga],
                status: 'ok',
              },
              {
                id: 'popular',
                title: 'Popular',
                capability: 'discovery.popular',
                results: [],
                status: 'empty',
              },
            ],
          },
        ],
      }}
      selectedProviderId="p"
      expandedSection={null}
      isLoading={false}
      onSelectProvider={noop}
      onOpenManga={noop}
      onSeeAllSection={noop}
      onBackFromSection={noop}
    />,
  );
  expect(screen.getByRole('region', { name: 'Descubrir' })).toBeInTheDocument();
  expect(
    screen.getByText(
      'Explora tendencias, populares, novedades y más de tus proveedores activados.',
    ),
  ).toBeVisible();
  expect(screen.getByRole('tablist', { name: 'Proveedores de Descubrir' })).toBeInTheDocument();
  expect(screen.getByTestId('discover-spotlight')).toHaveTextContent('Destacado · Tendencias');
  expect(screen.getByRole('button', { name: 'Abrir' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Añadir a la biblioteca' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Ver todo' })).toBeVisible();
  expect(screen.getByTestId('discover-section-popular-empty')).toHaveTextContent(
    'Todavía no hay nada aquí.',
  );
});

it('switches pilot messages in place while retaining a pending code and its error', async () => {
  const noop = vi.fn<() => void>();
  const user = userEvent.setup();
  const client = new QueryClient();
  const settings = { ...getDefaultAppSettings(), locale: 'ar' };
  render(
    <QueryClientProvider client={client}>
      <LocaleBridge initial="en" />
      <AppSettingsPage
        settings={settings}
        isLoading={false}
        isError={false}
        onChange={(next) => client.setQueryData(settingsQueryKeys.app(), { settings: next })}
      />
      <SignInForm
        codeSent
        error="That code is not valid or has expired. Request a new code."
        isRequesting={false}
        isSubmitting={false}
        onRequestCode={noop}
        onSubmit={noop}
        onEditEmail={noop}
      />
      <SyncStatusPanel
        overview={{ ...EMPTY_SYNC_OVERVIEW, pending: 2 }}
        syncMessage={null}
        syncFailed={false}
        isSyncing={false}
        isUploadingAgain={false}
        onSyncNow={noop}
        onSignOut={noop}
        onDelete={noop}
        onRemove={noop}
        onUploadAgain={noop}
      />
    </QueryClientProvider>,
  );
  const field = screen.getByLabelText('One-time code');
  fireEvent.change(field, { target: { value: '123' } });
  expect(screen.getByText('2 changes waiting')).toBeVisible();
  const trigger = screen.getByRole('combobox', { name: 'Locale' });
  expect(trigger).toHaveTextContent('ar (using English)');
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: 'Spanish' }));
  expect(await screen.findByLabelText('Código de un solo uso')).toBe(field);
  expect(field).toHaveValue('123');
  expect(screen.getByRole('alert')).toHaveTextContent('ha caducado');
  expect(screen.getByText('2 cambios pendientes')).toBeVisible();
  expect(screen.getByText('Ajustes de la aplicación')).toBeVisible();
  await act(() => activateLocale('en-XA'));
  expect(document.documentElement.lang).toBe('en-XA');
  expect(document.querySelector('label[for="sync-otp-code"]')?.textContent.length).toBeGreaterThan(
    'One-time code'.length,
  );
});

it('localizes the onboarding language step and switches it in place', async () => {
  const noop = vi.fn<() => void>();
  const user = userEvent.setup();
  const client = new QueryClient();
  const state = { ...getDefaultOnboardingState(), currentStep: 'languages' as const };
  render(
    <QueryClientProvider client={client}>
      <LocaleBridge initial="en" />
      <OnboardingPage
        state={state}
        themeSettings={getDefaultThemeSettings()}
        appSettings={getDefaultAppSettings()}
        readerSettings={getDefaultReaderSettings()}
        isLoading={false}
        isError={false}
        onThemeChange={noop}
        onAppSettingsChange={(next) =>
          client.setQueryData(settingsQueryKeys.app(), { settings: next })
        }
        onReaderSettingsChange={noop}
        onBack={noop}
        onNext={noop}
        onFinish={noop}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();
  const trigger = screen.getByRole('combobox', { name: 'App language' });
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: 'Spanish' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Idiomas' })).toBeVisible();
  expect(screen.getByText('Mostrar contenido para adultos')).toBeVisible();
});

it('renders the library surface from the Spanish catalog', async () => {
  await activateLocale('es');
  const manga: MangaIdentity = {
    id: toMangaId('m1'),
    canonicalTitle: 'Uno',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [],
    defaultProviderMappingId: toProviderMappingId('map-1'),
    merged: false,
  };
  const noop = vi.fn<() => void>();
  render(
    <LibraryPage
      data={{
        items: [
          {
            manga,
            entry: {
              id: toLibraryEntryId('entry-1'),
              mangaId: manga.id,
              favorite: false,
              categoryIds: [],
              status: 'reading',
              unreadCount: 2,
            },
          },
        ],
        total: 1,
        categories: [],
        viewState: DEFAULT_LIBRARY_VIEW_STATE,
      }}
      isLoading={false}
      isError={false}
      viewState={DEFAULT_LIBRARY_VIEW_STATE}
      onViewStateChange={noop}
      onOpenManga={noop}
    />,
  );
  expect(screen.getByRole('region', { name: 'Biblioteca' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Biblioteca' })).toBeVisible();
  expect(screen.getByText('Tu manga, cómics y webtoons guardados')).toBeVisible();
  expect(screen.getByText('1 título')).toBeVisible();
  const search = screen.getByRole('searchbox', { name: 'Buscar en la biblioteca' });
  expect(search).toHaveAttribute('placeholder', 'Buscar en la biblioteca…');
  expect(screen.getByRole('radiogroup', { name: 'Diseño de la biblioteca' })).toBeVisible();
  expect(screen.getByRole('radio', { name: 'Cuadrícula' })).toBeChecked();
  expect(screen.getByRole('button', { name: 'Ordenar biblioteca' })).toBeVisible();
  expect(screen.getByRole('region', { name: 'Títulos de la biblioteca' })).toBeVisible();
  expect(screen.getByText('Leyendo')).toBeVisible();
  expect(screen.getByText('2 sin leer')).toBeVisible();
});

it('renders the detail surface from the Spanish catalog', async () => {
  await activateLocale('es');
  const manga: MangaIdentity = {
    id: toMangaId('m1'),
    canonicalTitle: 'Uno',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'explicit',
    providerMappings: [],
    defaultProviderMappingId: toProviderMappingId('map-1'),
    merged: false,
  };
  render(
    <MangaDetailPage
      mangaId={manga.id}
      data={{
        manga,
        chapters: [],
        libraryEntry: undefined,
        continueChapterId: undefined,
      }}
      isLoading={false}
      isError={false}
      onOpenChapter={() => {}}
      onAddToLibrary={() => {}}
    />,
  );
  expect(screen.getByRole('region', { name: 'Detalles del manga' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Capítulos' })).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Acerca de' })).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Fuentes' })).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Relacionados' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Añadir a la biblioteca' })).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Acerca de' }));
  expect(screen.getByText('Explícito')).toBeVisible();
});

it('keys the content-rating caution glyph by the stored rating under Spanish copy', async () => {
  await activateLocale('es');
  const manga: MangaIdentity = {
    id: toMangaId('m1'),
    canonicalTitle: 'Uno',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'explicit',
    providerMappings: [],
    defaultProviderMappingId: toProviderMappingId('map-1'),
    merged: false,
  };
  const { container } = render(<MangaCard manga={manga} />);
  expect(screen.getByText('Explícito')).toBeVisible();
  expect(container.querySelector('.lucide-shield-alert')).not.toBeNull();
  expect(container.querySelector('.lucide-eye-off')).toBeNull();
});

it('derives related-title copy from the stable kind under Spanish copy', async () => {
  await activateLocale('es');
  const noop = vi.fn<() => void>();
  const { rerender } = render(
    <MangaRelatedTitles kind="recommendations" items={[]} onOpenManga={noop} />,
  );
  expect(screen.getByRole('heading', { name: 'Recomendaciones' })).toBeVisible();
  expect(screen.getByText('No hay recomendaciones de este proveedor.')).toBeVisible();
  rerender(<MangaRelatedTitles kind="related" error="Fallo del proveedor." onOpenManga={noop} />);
  expect(screen.getByRole('heading', { name: 'Títulos relacionados' })).toBeVisible();
  expect(screen.getByText('No se pudieron cargar los títulos relacionados')).toBeVisible();
});

it('keeps the resume play glyph on a paused download under Spanish copy', async () => {
  await activateLocale('es');
  const user = userEvent.setup({ delay: null });
  const mangaId = toMangaId('m1');
  const mappingId = toProviderMappingId('map-1');
  const chapterId = toChapterId('c1');
  render(
    <MangaChapterList
      chapters={[
        {
          id: chapterId,
          mangaId,
          providerMappingId: mappingId,
          title: 'Chapter 1',
          index: 1,
          pages: [],
        },
      ]}
      downloads={[
        {
          chapterId,
          status: 'cancelled',
          pageCount: 2,
          completedPages: 1,
          failedPages: 0,
        },
      ]}
      mappingId={mappingId}
      onOpenChapter={() => {}}
      onDownloadCommand={() => {}}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Más acciones para el capítulo 1' }));
  const resume = await screen.findByRole('menuitem', { name: 'Reanudar' });
  expect(resume.querySelector('.lucide-play')).not.toBeNull();
});

it('renders the reader settings controls and shortcut actions from the Spanish catalog', async () => {
  await activateLocale('es');
  render(
    <ReaderSettingsPage
      settings={{
        ...getDefaultReaderSettings(),
        readingMode: 'rtl',
        pageLayout: 'double',
        fitMode: 'width',
      }}
      isLoading={false}
      isError={false}
      onChange={() => {}}
    />,
  );
  expect(screen.getByText('Ajustes del lector')).toBeVisible();
  expect(screen.getByText('Lectura', { exact: true })).toBeVisible();
  expect(screen.getByText('Modo de lectura')).toBeVisible();
  expect(
    screen.getByText(
      'Automático usa la elección del título, la forma de las páginas, las etiquetas del proveedor y luego el valor global predeterminado.',
    ),
  ).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Modo de lectura' })).toHaveTextContent(
    'De derecha a izquierda',
  );
  expect(screen.getByRole('combobox', { name: 'Disposición de página' })).toHaveTextContent(
    'Página doble',
  );
  expect(screen.getByRole('combobox', { name: 'Ajuste de página' })).toHaveTextContent(
    'Ajustar al ancho',
  );
  expect(
    screen.getByRole('button', { name: 'Cambiar el atajo de Página siguiente' }),
  ).toBeVisible();
  expect(screen.getByText('Página siguiente')).toBeVisible();
});

it('resolves shortcut conflict action names from the Spanish catalog', async () => {
  await activateLocale('es');
  render(
    <KeyboardShortcutsEditor
      settings={{
        ...getDefaultReaderSettings(),
        keyboardShortcuts: [
          { action: 'nextPage', key: 'n' },
          { action: 'prevPage', key: 'p' },
        ],
      }}
      onChange={() => {}}
    />,
  );
  const prev = screen.getByRole('button', { name: 'Cambiar el atajo de Página anterior' });
  fireEvent.click(prev);
  fireEvent.keyDown(prev, { key: 'n' });
  expect(screen.getByRole('alert')).toHaveTextContent('N ya se usa para Página siguiente.');
});

it('renders the storage downloads surface from the Spanish catalog', async () => {
  await activateLocale('es');
  const summary: StorageSummary = {
    generatedAt: '2026-01-01T00:00:00.000Z',
    platformEstimate: { quota: 1024, usage: 512, persisted: true },
    cacheEntryCount: 4,
    cacheTotalBytes: 40,
    cacheEvictableBytes: 10,
    cacheByProvider: [{ providerId: 'mangadex', count: 4, bytes: 40 }],
    downloads: {
      count: 2,
      pageCount: 30,
      bytes: 30,
      excludedBySelectionCount: 1,
      items: [
        {
          chapterId: 'chapter-1',
          mangaId: 'manga-1',
          providerId: 'mangadex',
          status: 'complete',
          pageCount: 20,
          completedPages: 20,
          failedPages: 0,
          bytes: 20,
          title: 'Capítulo 1',
          chapterIndex: 1,
          mangaTitle: 'Una obra',
          outsideSelection: true,
        },
        {
          chapterId: 'chapter-2',
          mangaId: 'manga-1',
          providerId: 'mangadex',
          status: 'partial',
          pageCount: 10,
          completedPages: 8,
          failedPages: 2,
          bytes: 10,
          title: 'Capítulo 2',
          chapterIndex: 2,
          outsideSelection: false,
        },
      ],
    },
    offline: {
      readyTitles: 2,
      partialTitles: 1,
      failedPages: 2,
      retryChapterIds: ['chapter-2'],
    },
    searchHistoryCount: 0,
    savedSearchCount: 0,
  };
  render(
    <StoragePage
      isLoading={false}
      isError={false}
      summary={summary}
      onRetryMissingPages={() => {}}
      capabilities={{
        runtime: 'web',
        storageEstimate: true,
        clipboardRead: false,
        clipboardWrite: false,
        nativeFileOpen: false,
        nativeFileSave: false,
        nativeFullscreen: false,
        protocolInstallHandoff: false,
        installPrompt: false,
        externalLinks: true,
        secureStorage: false,
        persistentStorage: false,
        diagnostics: false,
        localService: false,
        sqliteRuntime: false,
      }}
      onRefresh={() => {}}
      onClear={() => {}}
      onRequestPersistentStorage={() => {}}
      onRetryDownload={() => {}}
      onRemoveDownload={() => {}}
      onDismissActionStatus={() => {}}
    />,
  );
  expect(screen.getByRole('region', { name: 'Almacenamiento' })).toBeInTheDocument();
  expect(screen.getByText('Descargas', { exact: true })).toBeVisible();
  expect(screen.getByText('Tamaño de las descargas')).toBeVisible();
  expect(screen.getByText('Una obra · Descargado · 20 B')).toBeVisible();
  expect(screen.getByText('Parcial 8/10 · 10 B')).toBeVisible();
  expect(screen.getByText('sí')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Reintentar descarga: Capítulo 2' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Quitar descarga: Capítulo 1' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Borrar caché de proveedores' })).toBeVisible();
  expect(screen.getByTestId('download-selection-notice')).toHaveTextContent(
    'Descargas fuera de tus idiomas de contenido',
  );
  expect(screen.getByTestId('storage-ready-offline')).toHaveTextContent('Listos sin conexión');
  expect(screen.getByTestId('storage-ready-offline')).toHaveTextContent('2 títulos · 1 parcial');
  expect(screen.getByRole('button', { name: 'Reintentar páginas faltantes' })).toBeVisible();
});
