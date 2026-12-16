import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { FileInput } from '../components/ui/file-input.js';
import { Label } from '../components/ui/label.js';

function file(name: string, bytes: number, type: string): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

function hiddenInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('no file input');
  return input;
}

function dropzone(container: HTMLElement): HTMLElement {
  const zone = container.querySelector<HTMLElement>('[data-slot="file-input-dropzone"]');
  if (zone === null) throw new Error('no dropzone');
  return zone;
}

/** The component's own rejection line, which the trigger is described by (the SDK has its own status region). */
function status(container: HTMLElement): HTMLElement {
  const trigger = container.querySelector('[data-slot="file-input-trigger"]');
  const line = document.getElementById(trigger?.getAttribute('aria-describedby') ?? '');
  if (line === null) throw new Error('the trigger is not described by a status line');
  return line;
}

/** A drag carrying files, the way the browser exposes it before a drop: kinds and types only. */
function dataTransfer(files: readonly File[]) {
  return {
    files,
    types: ['Files'],
    items: files.map((entry) => ({
      kind: 'file',
      type: entry.type,
      getAsFile: () => entry,
      webkitGetAsEntry: () => null,
    })),
    dropEffect: 'none',
    effectAllowed: 'all',
  };
}

describe('FileInput', () => {
  it('names its trigger from a Label, keeps the native input out of the tab order, and opens the picker on Enter', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <>
        <Label htmlFor="backup">Backup file</Label>
        <FileInput id="backup" accept=".json" triggerLabel="Choose backup" />
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Backup file' });
    const input = hiddenInput(container);
    expect(input).toHaveAttribute('tabindex', '-1');
    expect(input).toHaveAttribute('accept', '.json');

    const click = vi.spyOn(input, 'click');
    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(click).toHaveBeenCalled();
  });

  it('lists chosen files with formatted sizes and removes one through its named remove button', async () => {
    const user = userEvent.setup({ applyAccept: false, pointerEventsCheck: 0 });
    const onValueChange = vi.fn<(value: File[]) => void>();
    const { container } = render(
      <FileInput multiple onValueChange={(value) => onValueChange(value)} />,
    );
    await user.upload(hiddenInput(container), [
      file('cover.png', 1536, 'image/png'),
      file('notes.txt', 20, 'text/plain'),
    ]);

    const list = screen.getByRole('list', { name: 'Chosen files' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('cover.png');
    expect(items[0]).toHaveTextContent('1.5 kB');
    expect(onValueChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ name: 'cover.png' }),
      expect.objectContaining({ name: 'notes.txt' }),
    ]);

    const remove = screen.getByRole('button', { name: 'Remove cover.png' });
    expect(remove).toHaveClass('size-11');
    await user.click(remove);
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(onValueChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ name: 'notes.txt' }),
    ]);
  });

  it('rejects by type, size, count and validate; calls onReject and fills the live status line', async () => {
    const user = userEvent.setup({ applyAccept: false, pointerEventsCheck: 0 });
    const onReject = vi.fn<(rejected: { file: File; reasons: string[] }[]) => void>();
    const { container } = render(
      <FileInput
        multiple
        accept={['image/*']}
        maxFiles={2}
        maxSize={1000}
        minSize={10}
        validate={(candidate) => (candidate.name.startsWith('dupe') ? 'duplicate' : null)}
        onReject={(rejected) => onReject(rejected)}
      />,
    );
    await user.upload(hiddenInput(container), [
      file('a.png', 100, 'image/png'),
      file('tool.exe', 100, 'application/octet-stream'),
      file('huge.png', 5000, 'image/png'),
      file('tiny.png', 1, 'image/png'),
      file('dupe.png', 100, 'image/png'),
      file('b.png', 100, 'image/png'),
      file('c.png', 100, 'image/png'),
    ]);

    const reasons = Object.fromEntries(
      (onReject.mock.calls.at(-1)?.[0] ?? []).map(({ file: f, reasons: r }) => [f.name, r]),
    );
    expect(reasons).toEqual({
      'tool.exe': ['file-type'],
      'huge.png': ['file-too-large'],
      'tiny.png': ['file-too-small'],
      'dupe.png': ['duplicate'],
      'c.png': ['too-many-files'],
    });
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(2);

    const line = status(container);
    expect(line).toHaveAttribute('aria-live', 'polite');
    expect(line).toHaveTextContent('tool.exe (not an accepted type)');
    expect(line).toHaveTextContent('huge.png (larger than 1 kB)');
    expect(line).toHaveTextContent('tiny.png (smaller than 10 bytes)');
    expect(line).toHaveTextContent('dupe.png (duplicate)');
    expect(line).toHaveTextContent('c.png (more than 2 files)');
    // The SDK's polite region says what joined; the rejections are heard once, from the line.
    const announcer = document.querySelector('[data-ui-sdk-announcer]');
    await waitFor(() => expect(announcer).toHaveTextContent('Added a.png, b.png.'));
    expect(announcer).not.toHaveTextContent('tool.exe');
  });

  it('clears the status line once a later choice is all accepted, and lets a consumer word it', async () => {
    const user = userEvent.setup({ applyAccept: false, pointerEventsCheck: 0 });
    const { container } = render(
      <FileInput
        accept=".json"
        describeRejected={(rejected) => `${rejected.length} file is not a backup.`}
      />,
    );
    await user.upload(hiddenInput(container), file('photo.png', 10, 'image/png'));
    expect(status(container)).toHaveTextContent('1 file is not a backup.');

    await user.upload(hiddenInput(container), file('backup.json', 10, 'application/json'));
    expect(status(container)).toBeEmptyDOMElement();
    expect(screen.getByRole('listitem')).toHaveTextContent('backup.json');
  });

  it('replaces the single file without multiple', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { container } = render(<FileInput />);
    await user.upload(hiddenInput(container), file('one.json', 10, 'application/json'));
    await user.upload(hiddenInput(container), file('two.json', 10, 'application/json'));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('listitem')).toHaveTextContent('two.json');
  });

  it('sets directory and multiple on the native input for a folder picker', () => {
    const { container } = render(<FileInput directory />);
    const input = hiddenInput(container);
    expect(input).toHaveAttribute('webkitdirectory');
    expect(input.multiple).toBe(true);
  });

  it('shows the drag state on the drop zone and takes dropped files', async () => {
    const { container } = render(<FileInput multiple accept="image/*" maxFiles={3} />);
    const zone = dropzone(container);

    const accepted = dataTransfer([file('page.png', 10, 'image/png')]);
    fireEvent.dragEnter(zone, { dataTransfer: accepted });
    fireEvent.dragOver(zone, { dataTransfer: accepted });
    await waitFor(() => expect(zone).toHaveAttribute('data-dragging'));
    expect(zone).toHaveAttribute('data-drag-accept');
    expect(zone).not.toHaveAttribute('data-drag-reject');
    expect(zone).toHaveTextContent('Release to add');
    fireEvent.drop(zone, { dataTransfer: accepted });
    await waitFor(() => expect(screen.getByRole('listitem')).toHaveTextContent('page.png'));
    expect(zone).not.toHaveAttribute('data-dragging');

    const rejected = dataTransfer([file('script.js', 10, 'text/javascript')]);
    fireEvent.dragEnter(zone, { dataTransfer: rejected });
    fireEvent.dragOver(zone, { dataTransfer: rejected });
    await waitFor(() => expect(zone).toHaveAttribute('data-drag-reject'));
    expect(zone).toHaveTextContent('These files can’t be added');
    expect(zone.className).toContain('data-drag-reject:border-destructive');
    // The zone is an interactive boundary: the theme's edge, dashed; the canvas texture only
    // while a drag is over it.
    expect(zone).toHaveClass(
      'border-(length:--edge-width)',
      'border-dashed',
      'border-edge',
      'data-dragging:texture-canvas',
    );
    expect(zone).not.toHaveClass('border-border');
    expect(zone).not.toHaveClass('texture-canvas');
    act(() => {
      fireEvent.dragLeave(zone, { dataTransfer: rejected });
    });
  });

  it('takes every built-in string from labels, keeping English for any left out', async () => {
    const user = userEvent.setup({ applyAccept: false, pointerEventsCheck: 0 });
    const { container, unmount } = render(
      <FileInput
        multiple
        accept={['image/*']}
        maxFiles={1}
        maxSize={1000}
        labels={{
          chooseFiles: 'Elegir archivos',
          dropFiles: 'Suelta archivos aquí',
          releaseToAdd: 'Suelta para añadir',
          remove: (name) => `Quitar ${name}`,
          added: (names) => `Añadido: ${names}.`,
          notAdded: (files) => `No añadido: ${files}.`,
          reason: (reason) =>
            reason.kind === 'file-too-large' ? `mayor que ${reason.limit ?? '?'}` : reason.kind,
        }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Elegir archivos' })).toBeInTheDocument();
    expect(dropzone(container)).toHaveTextContent('Suelta archivos aquí');

    await user.upload(hiddenInput(container), [
      file('a.png', 100, 'image/png'),
      file('huge.png', 5000, 'image/png'),
      file('b.png', 100, 'image/png'),
    ]);
    expect(screen.getByRole('button', { name: 'Quitar a.png' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove a.png' })).toBeNull();
    expect(status(container)).toHaveTextContent(
      'No añadido: huge.png (mayor que 1 kB); b.png (too-many-files).',
    );
    const announcer = document.querySelector('[data-ui-sdk-announcer]');
    await waitFor(() => expect(announcer).toHaveTextContent('Añadido: a.png.'));
    unmount();

    const fresh = render(
      <FileInput multiple accept="image/*" labels={{ releaseToAdd: 'Suelta para añadir' }} />,
    );
    const zone = dropzone(fresh.container);
    const accepted = dataTransfer([file('page.png', 10, 'image/png')]);
    fireEvent.dragEnter(zone, { dataTransfer: accepted });
    fireEvent.dragOver(zone, { dataTransfer: accepted });
    await waitFor(() => expect(zone).toHaveTextContent('Suelta para añadir'));
    // A label left out keeps its English default.
    const rejected = dataTransfer([file('script.js', 10, 'text/javascript')]);
    fireEvent.dragEnter(zone, { dataTransfer: rejected });
    fireEvent.dragOver(zone, { dataTransfer: rejected });
    await waitFor(() => expect(zone).toHaveTextContent('These files can’t be added'));
    act(() => {
      fireEvent.dragLeave(zone, { dataTransfer: rejected });
    });
  });

  it('when disabled, disables the trigger and the remove buttons and takes no drops', async () => {
    const { container } = render(
      <FileInput disabled multiple defaultValue={[file('kept.png', 10, 'image/png')]} />,
    );
    expect(screen.getByRole('button', { name: /Choose files/ })).toBeDisabled();
    expect(container.querySelector('[data-slot="file-input"]')).toHaveAttribute('data-disabled');
    const zone = dropzone(container);
    const transfer = dataTransfer([file('new.png', 10, 'image/png')]);
    fireEvent.dragEnter(zone, { dataTransfer: transfer });
    fireEvent.drop(zone, { dataTransfer: transfer });
    expect(zone).not.toHaveAttribute('data-dragging');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('renders the trigger alone in the button variant', () => {
    const { container } = render(<FileInput variant="button" triggerLabel="Import theme" />);
    expect(container.querySelector('[data-slot="file-input-dropzone"]')).toBeNull();
    expect(screen.getByRole('button', { name: /Import theme/ })).toHaveClass('h-11');
  });
});
