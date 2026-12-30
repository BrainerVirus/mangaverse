import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
  Field,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '../components/ui/field.js';
import { Input } from '../components/ui/input.js';
import { Switch } from '../components/ui/switch.js';
import { SettingRow } from '../components/setting-row.js';

/** The ids an element's `aria-describedby` points at, resolved to their text. */
function describedBy(element: HTMLElement): string[] {
  const ids = (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? `<missing #${id}>`);
}

describe('Field', () => {
  afterEach(() => {
    cleanup();
  });

  it('names the DS Input by its label and describes it with the description', () => {
    render(
      <Field>
        <FieldLabel>Registry URL</FieldLabel>
        <Input />
        <FieldDescription>Providers are listed from this index.</FieldDescription>
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Registry URL' });
    expect(describedBy(input)).toEqual(['Providers are listed from this index.']);
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
    // The label and description carry the DS type scale; the field root adds no surface.
    expect(screen.getByText('Registry URL').closest('label')).toHaveClass('type-label');
    expect(screen.getByText('Providers are listed from this index.')).toHaveClass(
      'type-meta',
      'text-muted-foreground',
    );
    const root = input.closest('[data-slot="field"]');
    expect(root).not.toHaveClass('border');
    expect(root?.className).not.toMatch(/\bbg-/);
  });

  it('marks an invalid field aria-invalid and adds its error to aria-describedby', () => {
    const { rerender } = render(
      <Field invalid={false}>
        <FieldLabel>Cache limit</FieldLabel>
        <Input />
        <FieldDescription>In megabytes.</FieldDescription>
        <FieldError>Enter a number between 100 and 4000.</FieldError>
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Cache limit' });
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('Enter a number between 100 and 4000.')).toBeNull();
    expect(describedBy(input)).toEqual(['In megabytes.']);

    rerender(
      <Field invalid>
        <FieldLabel>Cache limit</FieldLabel>
        <Input />
        <FieldDescription>In megabytes.</FieldDescription>
        <FieldError>Enter a number between 100 and 4000.</FieldError>
      </Field>,
    );
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(describedBy(input)).toEqual(['In megabytes.', 'Enter a number between 100 and 4000.']);
    const error = screen
      .getByText('Enter a number between 100 and 4000.')
      .closest('[data-slot="field-error"]');
    expect(error).toHaveClass('type-meta', 'text-destructive');
    // The icon is a second, non-colour cue and stays out of the accessible text.
    expect(error?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows the error after a failed submit and focuses the invalid control', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(event: SubmitEvent) => void>((event) => event.preventDefault());
    render(
      <form
        onSubmit={(event) => {
          onSubmit(event.nativeEvent as SubmitEvent);
        }}
      >
        <Field name="email">
          <FieldLabel>Email</FieldLabel>
          <Input type="email" required />
          <FieldError match="valueMissing">Enter your email address.</FieldError>
        </Field>
        <button type="submit">Save</button>
      </form>,
    );
    const input = screen.getByRole('textbox', { name: /Email/ });
    expect(screen.queryByText('Enter your email address.')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(describedBy(input)).toContain('Enter your email address.');
    expect(input).toHaveFocus();
  });

  it('marks a required label with a hidden asterisk and keeps the accessible name clean', async () => {
    render(
      <Field>
        <FieldLabel>Display name</FieldLabel>
        <Input required />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Display name' });
    expect(input).toBeRequired();
    // The field reads `required` from the control once it registers, then re-renders the label.
    await waitFor(() => {
      expect(document.querySelector('[data-slot="field-required"]')).not.toBeNull();
    });
    const mark = document.querySelector('[data-slot="field-required"]');
    expect(mark).toHaveTextContent('*');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('textbox', { name: 'Display name' })).toBe(input);
  });

  it('disables its control and marks every part disabled', () => {
    render(
      <Field disabled>
        <FieldLabel>Server</FieldLabel>
        <Input />
        <FieldDescription>Locked by your administrator.</FieldDescription>
      </Field>,
    );
    expect(screen.getByRole('textbox', { name: 'Server' })).toBeDisabled();
    expect(screen.getByText('Server').closest('label')).toHaveAttribute('data-disabled');
    expect(screen.getByText('Locked by your administrator.')).toHaveAttribute('data-disabled');
  });

  it('wires a native control through FieldControl', () => {
    render(
      <Field>
        <FieldLabel>Department</FieldLabel>
        <FieldControl render={(props) => <select {...props} />} name="department">
          <option value="design">Design</option>
        </FieldControl>
        <FieldDescription>Where you work.</FieldDescription>
      </Field>,
    );
    const select = screen.getByRole('combobox', { name: 'Department' });
    expect(select.tagName).toBe('SELECT');
    expect(describedBy(select)).toEqual(['Where you work.']);
  });
});

describe('SettingRow', () => {
  afterEach(() => {
    cleanup();
  });

  it('labels and describes its switch, and the label toggles it', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn<(checked: boolean) => void>();
    render(
      <ul>
        <SettingRow
          as="li"
          label="Auto-check updates"
          description="Look for new chapters when the app opens."
        >
          <Switch onCheckedChange={onCheckedChange} />
        </SettingRow>
      </ul>,
    );
    const control = screen.getByRole('switch', { name: 'Auto-check updates' });
    expect(describedBy(control)).toEqual(['Look for new chapters when the app opens.']);
    expect(control.closest('li')).toHaveAttribute('data-setting-row');

    await user.click(screen.getByText('Auto-check updates'));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it('keeps the control inline beside the label at every width, wrapping only when it cannot fit, at least 52px tall', () => {
    render(
      <SettingRow label="Reading mode">
        <Input />
      </SettingRow>,
    );
    const root = document.querySelector('[data-setting-row]');
    expect(root).toHaveClass('@container');
    const layout = root?.firstElementChild;
    expect(layout).toHaveClass(
      'min-h-11',
      'flex-wrap',
      'items-center',
      'justify-between',
      'gap-x-4',
    );
    expect(layout).not.toHaveClass('flex-col');
    expect(root?.className).not.toMatch(/\b(border|bg-|shadow)/);
  });

  it('keeps a hidden description and a note for the control, and shows only the note', () => {
    render(
      <SettingRow
        label="Data saver"
        description="Loads smaller pages."
        hideDescription
        note="Fine lines look softer."
      >
        <Switch checked />
      </SettingRow>,
    );
    expect(describedBy(screen.getByRole('switch', { name: 'Data saver' }))).toEqual([
      'Loads smaller pages.',
      'Fine lines look softer.',
    ]);
    expect(screen.getByText('Loads smaller pages.')).toHaveClass('sr-only');
    expect(screen.getByText('Fine lines look softer.')).not.toHaveClass('sr-only');
  });

  it('shows its error and status, with the error describing the control', () => {
    render(
      <SettingRow
        label="Cache limit"
        invalid
        error="Enter at most 4000 MB."
        status={<span>Saved</span>}
      >
        <Input />
      </SettingRow>,
    );
    const input = screen.getByRole('textbox', { name: 'Cache limit' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(describedBy(input)).toEqual(['Enter at most 4000 MB.']);
    expect(screen.getByText('Saved')).toBeVisible();
  });
});
