import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test';
import { Label } from '../src/components/ui/label.js';
import { TokenInput } from '../src/components/ui/token-input.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

type TokenStoryProps = Omit<React.ComponentProps<typeof TokenInput>, 'value'> & {
  readonly label: string;
  readonly initial?: readonly string[];
};

/** A labelled chip field that owns its committed list, the way the tag filters hold theirs. */
const NO_TOKENS: readonly string[] = [];

function LabelledTokens({
  label,
  initial = NO_TOKENS,
  onValueChange,
  id,
  ...props
}: TokenStoryProps) {
  const [tokens, setTokens] = React.useReducer(
    (_: readonly string[], next: readonly string[]) => next,
    initial,
  );
  const labelId = React.useId();
  return (
    <div className="flex flex-col gap-2">
      <Label id={labelId} {...(id !== undefined ? { htmlFor: id } : {})}>
        {label}
      </Label>
      <TokenInput
        {...props}
        {...(id !== undefined ? { id } : {})}
        aria-labelledby={labelId}
        value={tokens}
        onValueChange={(next) => {
          setTokens(next);
          onValueChange(next);
        }}
      />
    </div>
  );
}

/** Puts the caret after the last chip. user-event's End counts characters and cannot see chips. */
function caretAtEnd(field: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(field);
  range.collapse(false);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** Two-letter language codes, lowercased; anything else is rejected. */
function languageCode(fragment: string): string | null {
  const code = fragment.trim().toLowerCase();
  return /^[a-z]{2}$/.test(code) ? code : null;
}

const meta = {
  title: 'Primitives/TokenInput',
  component: LabelledTokens,
  args: {
    label: 'Include tags',
    placeholder: 'action, romance',
    initial: ['action', 'drama'],
    onValueChange: fn(),
  },
  argTypes: {
    disabled: { control: 'boolean' },
    readOnly: { control: 'boolean' },
  },
} satisfies Meta<typeof LabelledTokens>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Committed tags as chips. Enter commits the draft; each chip has its own remove control. */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole('textbox', { name: 'Include tags' });
    const chips = () =>
      [...canvasElement.querySelectorAll('[data-slot="token-input-token"]')].map(
        (chip) => chip.textContent,
      );

    await userEvent.click(field);
    caretAtEnd(field);
    await userEvent.keyboard('romance{Enter}');
    await expect(args.onValueChange).toHaveBeenLastCalledWith(['action', 'drama', 'romance']);
    await expect(chips()).toEqual(['action', 'drama', 'romance']);

    // Backspace from an empty draft takes the last chip.
    await userEvent.keyboard('{Backspace}');
    await expect(args.onValueChange).toHaveBeenLastCalledWith(['action', 'drama']);

    const remove = canvasElement.querySelector('[data-slot="token-input-token-remove"]');
    if (!(remove instanceof HTMLElement)) throw new Error('no remove control');
    await userEvent.click(remove);
    await expect(args.onValueChange).toHaveBeenLastCalledWith(['drama']);
  },
};

/** A pasted list splits on commas and whitespace into several chips. */
export const PasteList: Story = {
  args: { initial: [] },
  play: async ({ args, canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Include tags' });
    await userEvent.click(field);
    await userEvent.paste('isekai, slice-of-life\nshoujo');
    await expect(args.onValueChange).toHaveBeenLastCalledWith([
      'isekai',
      'slice-of-life',
      'shoujo',
    ]);
  },
};

/** Invalid fragments are dropped and announced through a status line the field points to. */
export const RejectedFragments: Story = {
  args: {
    label: 'Preferred languages',
    placeholder: 'en, ja',
    initial: ['en'],
    normalize: languageCode,
    describeRejected: (fragments) =>
      `Not added: ${fragments.join(', ')}. Use two-letter language codes.`,
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole('textbox', { name: 'Preferred languages' });
    await userEvent.click(field);
    caretAtEnd(field);
    await userEvent.paste('JA, japanese, ko');
    await expect(args.onValueChange).toHaveBeenLastCalledWith(['en', 'ja', 'ko']);
    const status = canvas.getByRole('status');
    await expect(status).toHaveTextContent('Not added: japanese. Use two-letter language codes.');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field.getAttribute('aria-describedby')).toContain(status.id);
  },
};

/** Enter while an input method composes is the IME's own confirm, not a commit. */
export const CompositionEnter: Story = {
  args: { initial: [] },
  play: async ({ args, canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Include tags' });
    await userEvent.click(field);
    await userEvent.keyboard('shoujo');
    await fireEvent.compositionStart(field);
    await fireEvent.keyDown(field, { key: 'Enter', isComposing: true, keyCode: 229 });
    await expect(args.onValueChange).not.toHaveBeenCalled();
    await fireEvent.compositionEnd(field);
    await userEvent.keyboard('{Enter}');
    await expect(args.onValueChange).toHaveBeenLastCalledWith(['shoujo']);
  },
};

/** An empty field with its placeholder, one with tags, and the tag and language flavours. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      <LabelledTokens {...args} label="Empty" initial={[]} />
      <LabelledTokens {...args} label="Include tags" />
      <LabelledTokens
        {...args}
        label="Preferred languages"
        placeholder="en, ja"
        initial={['en', 'ja']}
        normalize={languageCode}
      />
    </div>
  ),
};

/** Resting, disabled and read-only; the rejected state is proven by `RejectedFragments`. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      <LabelledTokens {...args} label="Resting" />
      <LabelledTokens {...args} label="Disabled" disabled />
      <LabelledTokens {...args} label="Read-only" readOnly />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('textbox', { name: 'Disabled' })).toHaveAttribute(
      'data-disabled',
    );
    await expect(canvas.getByRole('textbox', { name: 'Read-only' })).toHaveAttribute(
      'data-readonly',
    );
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

/** With reduced motion on, chips and the field change state without a colour transition. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** Many long tags in a 390px column: chips wrap onto new lines and the field grows. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    initial: [
      'reincarnated-as-a-vending-machine',
      'slice-of-life',
      'psychological-thriller',
      'time-travel',
      'found-family',
    ],
  },
  render: (args) => (
    <div className="max-w-sm">
      <LabelledTokens {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Include tags' });
    await waitFor(() => expect(field.scrollWidth).toBeLessThanOrEqual(field.clientWidth + 1));
  },
};
