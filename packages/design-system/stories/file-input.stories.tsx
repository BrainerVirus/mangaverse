import type { Meta, StoryObj } from '@storybook/react-vite';
import type * as React from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { FileInput } from '../src/components/ui/file-input.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

type FileInputStoryProps = React.ComponentProps<typeof FileInput> & { readonly label: string };

/** A picker in a named group, the way Backup and the theme editor ask for a file. */
function LabelledFileInput({ label, id, ...props }: FileInputStoryProps) {
  return (
    <fieldset className="flex min-w-0 max-w-md flex-col gap-2">
      <legend className="type-label pb-2">{label}</legend>
      <FileInput {...props} {...(id !== undefined ? { id } : {})} />
    </fieldset>
  );
}

function file(name: string, bytes: number, type: string): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

/** A real browser drag: a constructed DataTransfer carried by DragEvents, as a file drop sends. */
function drag(zone: Element, type: 'dragenter' | 'dragover' | 'dragleave' | 'drop', files: File[]) {
  const transfer = new DataTransfer();
  for (const entry of files) transfer.items.add(entry);
  zone.dispatchEvent(
    new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }),
  );
}

function zoneOf(canvasElement: HTMLElement): HTMLElement {
  const zone = canvasElement.querySelector<HTMLElement>('[data-slot="file-input-dropzone"]');
  if (zone === null) throw new Error('no dropzone');
  return zone;
}

const rejected = fn();
const changed = fn();

const meta = {
  title: 'Primitives/FileInput',
  component: LabelledFileInput,
  args: {
    label: 'Cover images',
    multiple: true,
    accept: ['image/*'],
    maxFiles: 3,
    maxSize: 2_000_000,
    hint: 'Drop PNG or JPEG covers, up to 2 MB each',
    onReject: rejected,
    onValueChange: changed,
  },
  argTypes: {
    variant: { control: 'select', options: ['dropzone', 'button'] },
    multiple: { control: 'boolean' },
    disabled: { control: 'boolean' },
    required: { control: 'boolean' },
    maxFiles: { control: 'number' },
  },
  beforeEach: () => {
    rejected.mockClear();
    changed.mockClear();
  },
} satisfies Meta<typeof LabelledFileInput>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Drop two covers and a script on the zone: the covers join the list with their sizes, the
 * script is rejected and named in the status line. The trigger opens the picker from the keyboard.
 */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const zone = zoneOf(canvasElement);
    const covers = [
      file('cover-01.png', 1536, 'image/png'),
      file('cover-02.jpg', 2048, 'image/jpeg'),
    ];

    drag(zone, 'dragenter', covers);
    drag(zone, 'dragover', covers);
    await waitFor(() => expect(zone).toHaveAttribute('data-drag-accept'));
    await expect(zone).toHaveTextContent('Release to add');
    drag(zone, 'drop', covers);

    const list = await canvas.findByRole('list', { name: 'Chosen files' });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    await expect(list).toHaveTextContent('1.5 kB');
    await expect(zone).not.toHaveAttribute('data-dragging');

    const script = [file('payload.js', 10, 'text/javascript')];
    drag(zone, 'dragenter', script);
    drag(zone, 'dragover', script);
    await waitFor(() => expect(zone).toHaveAttribute('data-drag-reject'));
    drag(zone, 'drop', script);
    await waitFor(() => expect(rejected).toHaveBeenCalled());
    await expect(canvasElement.querySelector('output')).toHaveTextContent(
      'payload.js (not an accepted type)',
    );

    // Keyboard: the trigger is the one tab stop in the zone; the list is one more.
    const trigger = canvas.getByRole('button', { name: 'Choose files' });
    await expect(trigger.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await userEvent.tab();
    await expect(trigger).toHaveFocus();
    await userEvent.tab();
    await expect(within(list).getAllByRole('listitem')[0]).toHaveFocus();
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
  },
};

/** The drop zone, and the trigger alone for a picker that reads the file and moves on. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-8">
      <LabelledFileInput {...args} label="Drop zone" />
      <LabelledFileInput
        {...args}
        label="Restore a backup"
        variant="button"
        multiple={false}
        accept=".json"
        triggerLabel="Choose backup file"
        defaultValue={[file('mangaverse-backup.json', 48_213, 'application/json')]}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('button', { name: 'Choose backup file' })).toBeVisible();
    await expect(canvas.getByRole('listitem')).toHaveTextContent('mangaverse-backup.json');
  },
};

/** Chosen files with remove buttons, a rejection, and disabled. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-8">
      <LabelledFileInput
        {...args}
        label="With files"
        defaultValue={[
          file('cover-01.png', 1536, 'image/png'),
          file('cover-02.png', 900_000, 'image/png'),
        ]}
      />
      <LabelledFileInput
        {...args}
        label="Disabled"
        disabled
        defaultValue={[file('locked.png', 4096, 'image/png')]}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const remove = canvas.getByRole('button', { name: 'Remove cover-01.png' });
    const box = remove.getBoundingClientRect();
    await expect(box.width).toBeGreaterThanOrEqual(44);
    await expect(box.height).toBeGreaterThanOrEqual(44);
    await expect(canvas.getAllByRole('button', { name: 'Choose files' })[1]).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Remove locked.png' })).toBeDisabled();

    await userEvent.click(remove);
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: 'Remove cover-01.png' })).toBeNull(),
    );
    await expect(changed).toHaveBeenCalled();
  },
};

/**
 * Idle and drag-over side by side: the zone rests on the theme's dashed edge; while a drag is
 * over it, the canvas texture shows and the edge takes the primary colour. The play leaves the
 * second zone mid-drag so the capture shows it.
 */
export const DragOver: Story = {
  render: (args) => (
    <div className="flex flex-col gap-8">
      <LabelledFileInput {...args} label="Idle" />
      <LabelledFileInput {...args} label="Dragging over" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const zones = [
      ...canvasElement.querySelectorAll<HTMLElement>('[data-slot="file-input-dropzone"]'),
    ];
    const [idle, over] = zones;
    if (idle === undefined || over === undefined) throw new Error('missing zones');
    await expect(getComputedStyle(idle).borderTopStyle).toBe('dashed');
    await expect(getComputedStyle(idle).backgroundImage).toBe('none');
    const covers = [file('cover-01.png', 1536, 'image/png')];
    drag(over, 'dragenter', covers);
    drag(over, 'dragover', covers);
    await waitFor(() => expect(over).toHaveAttribute('data-drag-accept'));
    await expect(over).toHaveTextContent('Release to add');
  },
};

/** Drag-over under the dark token set. */
export const DragOverDark: Story = { ...DragOver, globals: { theme: 'dark' } };

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...States,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the picker carries no glass, so it must read the same. */
export const CheapGlass: Story = {
  ...States,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...States,
  globals: { theme: 'dark', glass: 'solid' },
};

/** Reduced motion changes nothing: the picker has no motion beyond hover and drag colour. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** A very long file name in a 390px column truncates; the size and remove button stay in view. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    label: 'Covers for a series whose title runs well past the edge of a narrow phone column',
    defaultValue: [
      file(
        `${'an-extremely-long-scanlation-group-file-name-'.repeat(4)}cover.png`,
        123_456,
        'image/png',
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const item = within(canvasElement).getByRole('listitem');
    const list = item.parentElement?.getBoundingClientRect().right ?? 0;
    const remove = within(item).getByRole('button');
    await expect(remove.getBoundingClientRect().right).toBeLessThanOrEqual(list);
    await expect(item).toHaveTextContent('123 kB');
  },
};
