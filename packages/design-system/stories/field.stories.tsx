import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { Button } from '../src/components/ui/button.js';
import { Input } from '../src/components/ui/input.js';
import {
  Field,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '../src/components/ui/field.js';
import { present } from './present.js';

/** The ids an element's `aria-describedby` points at, resolved to their text. */
function describedBy(element: HTMLElement): string[] {
  const ids = (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? `<missing #${id}>`);
}

const meta = {
  title: 'Forms/Field',
  component: Field,
  render: (args) => (
    <div className="max-w-sm">
      <Field {...args}>
        <FieldLabel>Registry URL</FieldLabel>
        <Input placeholder="https://registry.example.invalid" />
        <FieldDescription>Providers are listed from this index.</FieldDescription>
        <FieldError>Enter a URL that starts with https://.</FieldError>
      </Field>
    </div>
  ),
} satisfies Meta<typeof Field>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A label, a DS Input and its help text: the label names the control, the help describes it. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole('textbox', { name: 'Registry URL' });
    await expect(describedBy(input)).toEqual(['Providers are listed from this index.']);
    await expect(input).not.toHaveAttribute('aria-invalid', 'true');
    await expect(within(canvasElement).queryByText(/starts with https/)).toBeNull();
  },
};

/** `invalid` from your code (a server or a form library): the error shows and describes the control. */
export const Invalid: Story = {
  args: { invalid: true },
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole('textbox', { name: 'Registry URL' });
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(describedBy(input)).toEqual([
      'Providers are listed from this index.',
      'Enter a URL that starts with https://.',
    ]);
    const error = present(
      within(canvasElement)
        .getByText(/starts with https/)
        .closest('[data-slot="field-error"]'),
    );
    await expect(error).toBeVisible();
    await expect(error.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  },
};

/** A disabled field: the control is disabled and the label and help dim with it. */
export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('textbox', { name: 'Registry URL' }),
    ).toBeDisabled();
  },
};

/**
 * Native validation: errors stay hidden until a submit attempt, then the first invalid control
 * takes focus and its matching error describes it.
 */
export const States: Story = {
  render: () => (
    <form
      className="flex max-w-sm flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <Field name="email">
        <FieldLabel>Email</FieldLabel>
        <Input type="email" required />
        <FieldDescription>Used only to send the sign-in code.</FieldDescription>
        <FieldError match="valueMissing">Enter your email address.</FieldError>
        <FieldError match="typeMismatch">Enter an email address like ana@example.com.</FieldError>
      </Field>
      <Field name="department">
        <FieldLabel>Reading direction</FieldLabel>
        <FieldControl
          render={(props) => (
            <select
              {...props}
              className="h-10 rounded-control edge bg-surface px-3 text-base md:pointer-fine:text-sm"
            />
          )}
        >
          <option value="rtl">Right to left</option>
          <option value="ltr">Left to right</option>
        </FieldControl>
        <FieldDescription>A native control wired through FieldControl.</FieldDescription>
      </Field>
      <Button type="submit" className="self-start">
        Save
      </Button>
    </form>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const email = canvas.getByRole('textbox', { name: /Email/ });
    await expect(canvas.queryByText('Enter your email address.')).toBeNull();
    await expect(describedBy(canvas.getByRole('combobox', { name: 'Reading direction' }))).toEqual([
      'A native control wired through FieldControl.',
    ]);

    await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(email).toHaveAttribute('aria-invalid', 'true'));
    await expect(email).toHaveFocus();
    await expect(describedBy(email)).toEqual([
      'Used only to send the sign-in code.',
      'Enter your email address.',
    ]);

    await userEvent.type(email, 'ana');
    await waitFor(() =>
      expect(describedBy(email)).toContain('Enter an email address like ana@example.com.'),
    );
    await userEvent.type(email, '@example.com');
    await waitFor(() => expect(email).not.toHaveAttribute('aria-invalid', 'true'));
    // The required mark is decoration; the control's own `required` is announced.
    await expect(email).toBeRequired();
    await expect(
      present(canvasElement.querySelector('[data-slot="field-required"]')),
    ).toHaveAttribute('aria-hidden', 'true');
  },
};

/** A required label and an error under the dark token set. */
export const Dark: Story = { ...Invalid, globals: { theme: 'dark' } };

/** Long copy in a 390px column wraps under the label. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: { invalid: true },
  render: (args) => (
    <div className="max-w-xs">
      <Field {...args}>
        <FieldLabel>A very long label for a registry address that wraps</FieldLabel>
        <Input />
        <FieldDescription>
          https://registry.example.invalid/providers/with/a/very/long/path/that/keeps/going
        </FieldDescription>
        <FieldError>
          The registry answered with an error. Check the address, then try again.
        </FieldError>
      </Field>
    </div>
  ),
};
