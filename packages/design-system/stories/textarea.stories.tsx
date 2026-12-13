import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Label } from '../src/index.js';
import { Textarea } from '../src/components/ui/textarea.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

type TextareaStoryProps = React.ComponentProps<typeof Textarea> & { readonly label: string };

/** A labelled field, the way the extension dialogs ask for a registry note. */
function LabelledTextarea({ label, id, ...props }: TextareaStoryProps) {
  const fallbackId = React.useId();
  const fieldId = id ?? fallbackId;
  return (
    <div className="flex max-w-md flex-col gap-2">
      <Label htmlFor={fieldId}>{label}</Label>
      <Textarea {...props} id={fieldId} />
    </div>
  );
}

const meta = {
  title: 'Primitives/Textarea',
  component: LabelledTextarea,
  args: { label: 'Notes', placeholder: 'Why are you adding this source?', onKeyDown: fn() },
  argTypes: {
    autoResize: { control: 'boolean' },
    variant: { control: 'inline-radio', options: ['default', 'mono'] },
    submitShortcut: { control: 'select', options: [undefined, 'enter', 'mod+enter'] },
    disabled: { control: 'boolean' },
    readOnly: { control: 'boolean' },
    required: { control: 'boolean' },
  },
} satisfies Meta<typeof LabelledTextarea>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An empty field with a placeholder; Enter adds a line. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Notes' });
    await userEvent.type(field, 'one{Enter}two');
    await expect(field).toHaveValue('one\ntwo');
  },
};

/** Fixed height with a resize grip, and auto-resize between the min and max height tokens. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      <LabelledTextarea {...args} label="Fixed" />
      <LabelledTextarea {...args} autoResize label="Auto-resize" />
    </div>
  ),
};

const MANIFEST = `{
  "id": "example-source",
  "name": "Example Source",
  "version": "1.2.0",
  "languages": ["en"]
}`;

/**
 * `variant="mono"` for JSON: code type, a 192px floor and no spellcheck, so a manifest is not
 * underlined word by word.
 */
export const Mono: Story = {
  args: { label: 'Recipe JSON', variant: 'mono', defaultValue: MANIFEST, placeholder: '{ … }' },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Recipe JSON' });
    await expect(field).toHaveAttribute('spellcheck', 'false');
    await expect(field.getBoundingClientRect().height).toBeGreaterThanOrEqual(192);
    await expect(getComputedStyle(field).fontFamily).toMatch(/mono/i);
  },
};

/** Invalid JSON: the field is marked invalid and names the problem and the fix below it. */
export const MonoInvalid: Story = {
  render: () => <InvalidJson />,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Registry JSON' });
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription(/Line 3/);
  },
};

function InvalidJson() {
  const id = React.useId();
  const errorId = `${id}-error`;
  return (
    <div className="flex max-w-md flex-col gap-2">
      <Label htmlFor={id}>Registry JSON</Label>
      <Textarea
        id={id}
        variant="mono"
        aria-invalid="true"
        aria-describedby={errorId}
        defaultValue={'{\n  "sources": [\n    { "id": "example", }\n  ]\n}'}
      />
      <p id={errorId} className="type-meta text-destructive">
        Line 3: a trailing comma before the closing brace. Remove the comma and try again.
      </p>
    </div>
  );
}

/** Mono under the dark token set. */
export const MonoDark: Story = { ...Mono, globals: { theme: 'dark' } };

/** Filled, disabled, read-only and required. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      <LabelledTextarea
        {...args}
        label="Filled"
        defaultValue="Mirrors the official English release."
      />
      <LabelledTextarea
        {...args}
        label="Disabled"
        disabled
        defaultValue="Managed by the registry."
      />
      <LabelledTextarea {...args} label="Read-only" readOnly defaultValue="Signed by the author." />
      <LabelledTextarea {...args} label="Required" required />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('textbox', { name: 'Filled' })).toHaveAttribute('data-filled');
    await expect(canvas.getByRole('textbox', { name: 'Disabled' })).toBeDisabled();
    await expect(canvas.getByRole('textbox', { name: 'Read-only' })).toHaveAttribute('readonly');
    await expect(canvas.getByRole('textbox', { name: 'Required' })).toBeRequired();
  },
};

/** Auto-resize grows with each line from `min-h-20`, stops at `max-h-60` and then scrolls. */
export const AutoResize: Story = {
  args: { autoResize: true },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Notes' });
    const start = field.getBoundingClientRect().height;
    await expect(start).toBe(80);

    await userEvent.type(field, 'a{Enter}b{Enter}c{Enter}d{Enter}e');
    await waitFor(() => expect(field.getBoundingClientRect().height).toBeGreaterThan(start));

    await userEvent.type(field, '{Enter}f'.repeat(20));
    await waitFor(() => expect(field.getBoundingClientRect().height).toBe(240));
    await expect(field.scrollHeight).toBeGreaterThan(field.clientHeight);

    await userEvent.clear(field);
    await waitFor(() => expect(field.getBoundingClientRect().height).toBe(80));
  },
};

const submitted = fn<(value: string) => void>();
const keyDown = fn();

/** `submitShortcut="enter"`: Enter runs onSubmit, Shift+Enter adds a line; IME Enter never submits. */
export const SubmitOnEnter: Story = {
  beforeEach: () => {
    submitted.mockClear();
    keyDown.mockClear();
  },
  args: {
    submitShortcut: 'enter',
    onSubmit: (value: string) => submitted(value),
    onKeyDown: keyDown,
  },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Notes' });
    await userEvent.type(field, 'first{Shift>}{Enter}{/Shift}second');
    await expect(field).toHaveValue('first\nsecond');
    await expect(submitted).not.toHaveBeenCalled();

    // An IME confirms its conversion with Enter: neither the submit nor the consumer key
    // handler may see it.
    const keysBefore = keyDown.mock.calls.length;
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    field.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 229,
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }));
    await expect(submitted).not.toHaveBeenCalled();
    await expect(keyDown).toHaveBeenCalledTimes(keysBefore);

    await userEvent.keyboard('{Enter}');
    await expect(submitted).toHaveBeenCalledTimes(1);
    await expect(submitted).toHaveBeenLastCalledWith('first\nsecond');
  },
};

/** `submitShortcut="mod+enter"`: Enter adds a line, Ctrl or Cmd+Enter submits. */
export const SubmitOnModEnter: Story = {
  beforeEach: () => {
    submitted.mockClear();
  },
  args: { submitShortcut: 'mod+enter', onSubmit: (value: string) => submitted(value) },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Notes' });
    await userEvent.type(field, 'a{Enter}b');
    await expect(submitted).not.toHaveBeenCalled();
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}');
    await expect(submitted).toHaveBeenCalled();
    await expect(submitted).toHaveBeenLastCalledWith('a\nb');
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the field carries no glass, so it must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** Reduced motion changes nothing: the field has no motion of its own. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** A long unbroken value and label in a 390px column: the field never overflows its column. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    label: 'Why you trust this source enough to install its provider code on this device',
    autoResize: true,
    defaultValue: `https://registry.example.org/${'very-long-path-segment-'.repeat(12)}index.json`,
  },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox');
    const column = field.parentElement;
    await expect(field.getBoundingClientRect().width).toBeLessThanOrEqual(
      column?.getBoundingClientRect().width ?? 0,
    );
  },
};
