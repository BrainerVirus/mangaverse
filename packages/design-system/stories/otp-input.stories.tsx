import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Button } from '../src/components/ui/button.js';
import { Label } from '../src/components/ui/label.js';
import { OTPInput } from '../src/components/ui/otp-input.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

type OTPStoryProps = React.ComponentProps<typeof OTPInput> & {
  readonly label: string;
  readonly hint?: string;
};

/** A labelled code field with its hint, the way the sign-in form asks for the emailed code. */
function LabelledOTP({ label, hint, id, invalid, ...props }: OTPStoryProps) {
  const fallbackId = React.useId();
  const inputId = id ?? fallbackId;
  const hintId = `${inputId}-hint`;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={inputId}>{label}</Label>
      <OTPInput
        {...props}
        id={inputId}
        {...(invalid !== undefined ? { invalid } : {})}
        {...(hint !== undefined ? { 'aria-describedby': hintId } : {})}
      />
      {hint !== undefined ? (
        <p
          id={hintId}
          className={invalid ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const meta = {
  title: 'Primitives/OTPInput',
  component: LabelledOTP,
  args: {
    label: 'Sign-in code',
    hint: 'Enter the six-digit code we emailed you.',
    groupSize: 3,
    onValueChange: fn(),
    onValueCommit: fn(),
  },
  argTypes: {
    maxLength: { control: 'number' },
    groupSize: { control: 'number' },
    pattern: { control: 'select', options: ['digits', 'letters', 'alphanumeric'] },
    disabled: { control: 'boolean' },
    readOnly: { control: 'boolean' },
    invalid: { control: 'boolean' },
  },
} satisfies Meta<typeof LabelledOTP>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Six digits in two runs. Pasting `123-456` fills every slot and commits once. */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const input = within(canvasElement).getByRole('textbox', { name: 'Sign-in code' });
    await expect(input).toHaveAttribute('autocomplete', 'one-time-code');
    await expect(canvasElement.querySelectorAll('input')).toHaveLength(1);

    await userEvent.click(input);
    await userEvent.paste('123-456');
    await expect(input).toHaveValue('123456');
    await expect(canvasElement.querySelector('[data-slot="otp-input"]')).toHaveAttribute(
      'data-complete',
    );
    await expect(args.onValueCommit).toHaveBeenCalledTimes(1);
    await expect(args.onValueCommit).toHaveBeenCalledWith('123456');
  },
};

/** The shapes a code takes: grouped digits, a four-digit PIN and an alphanumeric recovery code. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      <LabelledOTP {...args} label="Six digits" />
      <LabelledOTP {...args} label="PIN" hint="Four digits." maxLength={4} groupSize={0} />
      <LabelledOTP
        {...args}
        label="Recovery code"
        hint="Letters and digits."
        maxLength={8}
        groupSize={4}
        pattern="alphanumeric"
      />
    </div>
  ),
};

/** Empty, partial, complete, rejected, disabled and read-only codes. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      <LabelledOTP {...args} label="Empty" />
      <LabelledOTP {...args} label="Partial" defaultValue="123" />
      <LabelledOTP {...args} label="Complete" defaultValue="123456" />
      <LabelledOTP
        {...args}
        label="Rejected"
        defaultValue="482913"
        invalid
        hint="That code has expired. Request a new one."
      />
      <LabelledOTP {...args} label="Disabled" defaultValue="123456" disabled />
      <LabelledOTP {...args} label="Read-only" defaultValue="654321" readOnly />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const roots = canvasElement.querySelectorAll('[data-slot="otp-input"]');
    await expect(roots[0]).not.toHaveAttribute('data-filled');
    await expect(roots[1]).toHaveAttribute('data-filled');
    await expect(roots[1]).not.toHaveAttribute('data-complete');
    await expect(roots[2]).toHaveAttribute('data-complete');
    await expect(canvas.getByRole('textbox', { name: 'Rejected' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(canvas.getByRole('textbox', { name: 'Disabled' })).toBeDisabled();
    await expect(canvas.getByRole('textbox', { name: 'Read-only' })).toHaveAttribute('readonly');
  },
};

/** Typing fills in order; ArrowLeft steps back a slot to retype it; Backspace clears the last. */
export const KeyboardNavigation: Story = {
  play: async ({ args, canvasElement }) => {
    const input = within(canvasElement).getByRole('textbox', { name: 'Sign-in code' });
    const slots = () => [
      ...canvasElement.querySelectorAll<HTMLElement>('[data-slot="otp-input-slot"]'),
    ];

    await userEvent.click(input);
    await expect(slots()[0]).toHaveAttribute('data-fake-caret');
    await userEvent.keyboard('12a34');
    await expect(input).toHaveValue('1234');
    await expect(slots()[4]).toHaveAttribute('data-active');
    await expect(args.onValueCommit).not.toHaveBeenCalled();

    await userEvent.keyboard('{ArrowLeft}');
    await expect(slots()[3]).toHaveAttribute('data-active');
    await userEvent.keyboard('9');
    await expect(input).toHaveValue('1239');

    await userEvent.keyboard('{End}{Backspace}');
    await expect(input).toHaveValue('123');
    await expect(slots()[3]).toHaveAttribute('data-fake-caret');
  },
};

const formSubmitted = fn();

/** A partial code fails the input's length check, so the form cannot submit it. */
export const PartialCannotSubmit: Story = {
  beforeEach: () => {
    formSubmitted.mockClear();
  },
  render: (args) => (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        formSubmitted(new FormData(event.currentTarget).get('code'));
      }}
    >
      <LabelledOTP {...args} name="code" required />
      <div>
        <Button type="submit">Verify</Button>
      </div>
    </form>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole('textbox', { name: 'Sign-in code' });
    await userEvent.click(input);
    await userEvent.keyboard('123');
    await userEvent.click(canvas.getByRole('button', { name: 'Verify' }));
    await expect(formSubmitted).not.toHaveBeenCalled();
    await expect(input).not.toBeValid();

    await userEvent.click(input);
    await userEvent.keyboard('456');
    await userEvent.click(canvas.getByRole('button', { name: 'Verify' }));
    await expect(formSubmitted).toHaveBeenCalledWith('123456');
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the slots carry no glass, so they must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, the fake caret holds still instead of blinking. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole('textbox', { name: 'Sign-in code' });
    await userEvent.click(input);
    const first = canvasElement.querySelector('[data-slot="otp-input-slot"]');
    await expect(first).toHaveAttribute('data-fake-caret');
    await expect(first).not.toHaveClass('data-fake-caret:after:animate-blink');
  },
};

/** An eight-slot code and a long hint in a 390px column: the slots keep 44px and the hint wraps. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    label: 'Recovery code from the printed sheet you saved when you turned on sign-in codes',
    hint: 'Each recovery code works once. Letters and digits, without the dash; we ignore it if you paste it.',
    maxLength: 8,
    groupSize: 4,
    pattern: 'alphanumeric',
  },
  render: (args) => (
    <div className="max-w-sm">
      <LabelledOTP {...args} />
    </div>
  ),
};
