import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType } from 'react';
import type * as DesignSystem from '@app/design-system';

// Rail controls, scroll-tab overflow and the expandable toggle only render once
// layout reports overflow, which jsdom cannot measure: record the labels they get.
const { received } = vi.hoisted(() => ({ received: new Map<string, Record<string, unknown>>() }));

vi.mock('@app/design-system', async (importOriginal) => {
  const original = await importOriginal<typeof DesignSystem>();
  const { createElement } = await import('react');
  const recorded =
    <P extends object>(name: string, Component: ComponentType<P>) =>
    (props: P) => {
      received.set(name, props as Record<string, unknown>);
      return createElement(Component, props);
    };
  return {
    ...original,
    ExpandableText: recorded('ExpandableText', original.ExpandableText),
    RailControls: recorded('RailControls', original.RailControls),
    Select: recorded('Select', original.Select),
    TabsList: recorded('TabsList', original.TabsList),
  };
});
import {
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogTitle,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetTitle,
  Tabs,
  TabsTrigger,
  createRailController,
} from '@app/design-system';
import { activateLocale } from '@/i18n/runtime';
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  Command,
  DialogContent,
  ExpandableText,
  FileInput,
  RailControls,
  SaveStatus,
  Select,
  SheetContent,
  TabsList,
  TokenInput,
} from '../LocalizedChrome.js';

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

function Overlays() {
  return (
    <>
      <Dialog open>
        <DialogContent size="md">
          <DialogTitle>Diálogo</DialogTitle>
        </DialogContent>
      </Dialog>
      <Sheet open>
        <SheetContent side="right">
          <SheetTitle>Panel</SheetTitle>
        </SheetContent>
      </Sheet>
    </>
  );
}

it('Given Spanish, Then dialog and sheet close buttons read Cerrar; English keeps Close', async () => {
  const english = render(<Overlays />);
  expect(await screen.findAllByRole('button', { name: 'Close' })).toHaveLength(2);
  english.unmount();

  await activateLocale('es');
  render(<Overlays />);
  expect(await screen.findAllByRole('button', { name: 'Cerrar' })).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
});

it('Given Spanish, Then the file input, token input and combobox chrome is Spanish', async () => {
  await activateLocale('es');
  const user = userEvent.setup({ applyAccept: false, pointerEventsCheck: 0 });
  const { container } = render(
    <>
      <FileInput accept="application/json,.json" />
      <TokenInput
        aria-label="Etiquetas"
        value={['acción']}
        onValueChange={vi.fn<(next: readonly string[]) => void>()}
      />
      <Combobox items={[{ value: 'es', label: 'Español' }]}>
        <ComboboxInput aria-label="Idioma" />
        <ComboboxContent />
      </Combobox>
    </>,
  );

  expect(screen.getByRole('button', { name: 'Elegir un archivo' })).toBeInTheDocument();
  expect(screen.getByText('Suelta un archivo aquí')).toBeInTheDocument();
  expect(document.querySelector('[data-slot="token-input-token-remove"]')).toHaveAttribute(
    'title',
    'Quitar acción',
  );
  expect(container.querySelector('[data-slot="combobox-field"] button')).toHaveAttribute(
    'aria-label',
    'Mostrar opciones',
  );

  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('no file input');
  await user.upload(input, [new File(['{}'], 'copia.json', { type: 'application/json' })]);
  expect(screen.getByRole('list', { name: 'Archivos elegidos' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Quitar copia.json' })).toBeInTheDocument();

  await user.upload(input, [new File(['x'], 'nota.txt', { type: 'text/plain' })]);
  expect(
    await screen.findByText('No añadido: nota.txt (no es un tipo aceptado).'),
  ).toBeInTheDocument();
});

it('Given a caller label, Then it wins over the catalog copy', async () => {
  await activateLocale('es');
  render(
    <Dialog open>
      <DialogContent size="md" closeLabel="Salir del editor">
        <DialogTitle>Diálogo</DialogTitle>
      </DialogContent>
    </Dialog>,
  );
  expect(await screen.findByRole('button', { name: 'Salir del editor' })).toBeInTheDocument();
});

it('Given Spanish, Then the expandable text, rail controls and scroll tabs get Spanish labels', async () => {
  await activateLocale('es');
  render(
    <>
      <ExpandableText>Texto</ExpandableText>
      <RailControls controller={createRailController()} />
      <Tabs defaultValue="a">
        <TabsList aria-label="Pestañas" overflow="scroll">
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
      </Tabs>
    </>,
  );

  expect(received.get('ExpandableText')).toMatchObject({
    moreLabel: 'Mostrar más',
    lessLabel: 'Mostrar menos',
  });
  expect(received.get('RailControls')).toMatchObject({
    previousLabel: 'Anterior',
    nextLabel: 'Siguiente',
  });
  expect(screen.getByRole('tablist', { name: 'Pestañas' })).toBeInTheDocument();
  const overflowLabel = received.get('TabsList')?.['overflowLabel'] as (count: number) => string;
  expect(overflowLabel(3)).toBe('3 más');
});

function announcer(): HTMLElement {
  const region = document.querySelector<HTMLElement>('[data-ui-sdk-announcer]');
  if (region === null) throw new Error('missing UI SDK announcer');
  return region;
}

it('Given Spanish, Then combobox, command and select announcements come from the catalog', async () => {
  await activateLocale('es');
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  const region = document.querySelector<HTMLElement>('[data-ui-sdk-announcer]');
  if (region !== null) region.textContent = '';
  render(
    <>
      <Combobox
        items={[
          { value: 'a', label: 'Alfa' },
          { value: 'b', label: 'Beta' },
        ]}
      >
        <ComboboxInput aria-label="Idioma" />
        <ComboboxContent />
      </Combobox>
      <Command autoHighlight>
        <CommandInput aria-label="Comandos" placeholder="Buscar comandos" />
        <CommandList>
          <CommandItem value="a" label="Alfa">
            Alfa
          </CommandItem>
          <CommandItem value="b" label="Beta">
            Beta
          </CommandItem>
        </CommandList>
      </Command>
      <Select defaultValue="a">
        <SelectTrigger aria-label="Nivel">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="a">Alfa</SelectItem>
          <SelectItem value="b">Beta</SelectItem>
        </SelectContent>
      </Select>
    </>,
  );

  await user.type(screen.getByRole('combobox', { name: 'Idioma' }), 'a');
  await waitFor(() => expect(announcer()).toHaveTextContent('2 resultados'), { timeout: 2000 });
  await user.clear(screen.getByRole('combobox', { name: 'Idioma' }));
  await user.type(screen.getByRole('combobox', { name: 'Comandos' }), 'a');
  await waitFor(() => expect(announcer()).toHaveTextContent('2 resultados'), { timeout: 2000 });

  const labels = received.get('Select')?.['labels'] as
    | {
        loading: string;
        noResults: string;
        results: (count: number) => string;
        removed: (label: string) => string;
      }
    | undefined;
  expect(labels).toMatchObject({ loading: 'Cargando', noResults: 'Sin resultados' });
  expect(labels?.results(1)).toBe('1 resultado');
  expect(labels?.results(2)).toBe('2 resultados');
  expect(labels?.removed('Alfa')).toBe('Quitado: Alfa');
});

it('Given Spanish, Then the save status live region and retry come from the catalog', async () => {
  await activateLocale('es');
  const { container } = render(
    <>
      <SaveStatus state="saved" />
      <SaveStatus state="error" onRetry={vi.fn<() => void>()} />
    </>,
  );
  expect(
    [...container.querySelectorAll('[data-slot="save-status"] output')].map(
      (region) => region.textContent,
    ),
  ).toEqual(['Guardado', 'No se pudo guardar']);
  expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
});

it('Given Japanese, Then the plural list announcement uses the Japanese catalog', async () => {
  await activateLocale('ja');
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  const region = document.querySelector<HTMLElement>('[data-ui-sdk-announcer]');
  if (region !== null) region.textContent = '';
  render(
    <Combobox
      items={[
        { value: 'a', label: 'Alfa' },
        { value: 'b', label: 'Beta' },
      ]}
    >
      <ComboboxInput aria-label="文字" />
      <ComboboxContent />
    </Combobox>,
  );
  await user.type(screen.getByRole('combobox', { name: '文字' }), 'a');
  await waitFor(() => expect(announcer()).toHaveTextContent('2 件の結果'), { timeout: 2000 });
});
