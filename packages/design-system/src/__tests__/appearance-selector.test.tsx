import * as React from 'react';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AppearanceSelector,
  type AppearanceOptionDefinition,
} from '../components/appearance-option.js';
import type { ThemeDefinition } from '../components/theme-preview.js';

const light: ThemeDefinition = {
  id: 'test-light',
  name: 'Test light',
  background: '#fff6e5',
  foreground: '#121010',
  surface: '#ffffff',
  accent: '#f1e2c6',
  border: '#ecdcbc',
  readerBackground: '#faf8f5',
  primary: '#c8261b',
  destructive: '#c81e1e',
  success: '#15803d',
  warning: '#b45309',
};
const dark: ThemeDefinition = {
  ...light,
  id: 'test-dark',
  name: 'Test dark',
  background: '#16110e',
  foreground: '#fff3e0',
  surface: '#211a16',
  border: '#3b322b',
  primary: '#ff5a47',
};

const options: readonly AppearanceOptionDefinition[] = [
  { value: 'light', label: 'Light', description: 'Bright pages, dark ink' },
  { value: 'dark', label: 'Dark', description: 'Low-glare surfaces for night reading' },
  { value: 'system', label: 'System', description: "Follows your device's light or dark setting" },
];

function Harness({
  initial = 'light',
  disabled,
  onChange,
}: {
  initial?: 'light' | 'dark' | 'system';
  disabled?: boolean;
  onChange?: (value: 'light' | 'dark' | 'system') => void;
}) {
  const [value, setValue] = React.useReducer(
    (_previous: 'light' | 'dark' | 'system', next: 'light' | 'dark' | 'system') => next,
    initial,
  );
  return (
    <AppearanceSelector
      label="Color mode"
      value={value}
      options={options}
      lightTheme={light}
      darkTheme={dark}
      disabled={disabled}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe('AppearanceSelector', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders a radiogroup of three rows with names, descriptions and swatches', () => {
    render(<Harness initial="dark" />);

    const group = screen.getByRole('radiogroup', { name: 'Color mode' });
    expect(group).toBeVisible();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual([
      'Light',
      'Dark',
      'System',
    ]);
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAccessibleDescription(
      'Low-glare surfaces for night reading',
    );
    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveClass('selection-tint');
    const darkRow = screen.getByRole('radio', { name: 'Dark' });
    expect(darkRow.querySelector('[data-appearance-swatch="dark"]')).not.toBeNull();
    expect(darkRow.querySelector('[data-appearance-radio]')).toHaveClass(
      'appearance-radio-selected',
    );
    expect(
      screen.getByRole('radio', { name: 'Light' }).querySelector('[data-appearance-radio]'),
    ).toHaveClass('appearance-radio');
    expect(document.querySelectorAll('[data-appearance-swatch]')).toHaveLength(3);
  });

  it('chooses a row on click', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    render(<Harness onChange={onChange} />);

    await user.click(screen.getByRole('radio', { name: 'System' }));
    expect(onChange).toHaveBeenLastCalledWith('system');
    expect(screen.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'System' })).toHaveFocus();
  });

  it('is one tab stop and moves selection with arrow keys, Home and End', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    render(
      <>
        <Harness onChange={onChange} />
        <button type="button">After</button>
      </>,
    );

    const lightRow = screen.getByRole('radio', { name: 'Light' });
    expect(lightRow).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('tabindex', '-1');

    await user.tab();
    expect(lightRow).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveFocus();
    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
    expect(onChange).toHaveBeenLastCalledWith('dark');

    await user.keyboard('{ArrowUp}');
    expect(lightRow).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('radio', { name: 'System' })).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith('system');
    await user.keyboard('{Home}');
    expect(lightRow).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith('light');

    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('disables every row as one group', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    render(<Harness disabled onChange={onChange} />);

    for (const name of ['Light', 'Dark', 'System']) {
      const radio = screen.getByRole('radio', { name });
      expect(radio).toHaveAttribute('aria-disabled', 'true');
      expect(radio).toHaveAttribute('tabindex', '-1');
      expect(radio).not.toHaveAttribute('disabled');
    }
    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
  });
});
