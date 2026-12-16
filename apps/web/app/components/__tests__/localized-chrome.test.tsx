import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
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
    TabsList: recorded('TabsList', original.TabsList),
  };
});
import {
  Combobox,
  Dialog,
  DialogTitle,
  Sheet,
  SheetTitle,
  Tabs,
  TabsTrigger,
  createRailController,
} from '@app/design-system';
import { activateLocale } from '@/i18n/runtime';
import {
  ComboboxContent,
  ComboboxInput,
  DialogContent,
  ExpandableText,
  FileInput,
  RailControls,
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
