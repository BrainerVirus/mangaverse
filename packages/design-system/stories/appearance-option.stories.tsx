import type { Meta, StoryObj } from '@storybook/react-vite';
import { useReducer } from 'react';
import { fn } from 'storybook/test';
import { AppearanceSelector, type AppearanceMode } from '../src/index.js';
import { INVERTED_THEME, TOKEN_THEME } from './theme-fixtures.js';

const onSelect = fn();

function Harness({ initial = 'light' }: { initial?: AppearanceMode }) {
  const [value, setValue] = useReducer((_: AppearanceMode, next: AppearanceMode) => next, initial);
  return (
    <div className="max-w-md">
      <AppearanceSelector
        label="Color mode"
        value={value}
        lightTheme={TOKEN_THEME}
        darkTheme={INVERTED_THEME}
        options={[
          { value: 'light', label: 'Light', description: 'Bright pages, dark ink' },
          { value: 'dark', label: 'Dark', description: 'Low-glare surfaces for night reading' },
          {
            value: 'system',
            label: 'System',
            description: "Follows your device's light or dark setting",
          },
        ]}
        onChange={setValue}
      />
    </div>
  );
}

const meta = {
  title: 'Patterns/AppearanceSelector',
  component: AppearanceSelector,
  args: {
    label: 'Color mode',
    value: 'light',
    lightTheme: TOKEN_THEME,
    darkTheme: INVERTED_THEME,
    options: [
      { value: 'light', label: 'Light', description: 'Bright pages, dark ink' },
      { value: 'dark', label: 'Dark', description: 'Low-glare surfaces for night reading' },
      {
        value: 'system',
        label: 'System',
        description: "Follows your device's light or dark setting",
      },
    ],
    onChange: onSelect,
  },
} satisfies Meta<typeof AppearanceSelector>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The working Light / Dark / System radio-row panel (Option C). */
export const Default: Story = { render: () => <Harness /> };

/** The dark token set with each row swatch still showing its own light/dark palette. */
export const Dark: Story = { ...Default, globals: { theme: 'dark' } };

/** Flat in a settings card (`framed={false}`), as Settings → Theme renders it. */
export const Flat: Story = {
  render: () => (
    <div className="max-w-md rounded-box border border-border bg-card p-4">
      <Harness initial="dark" />
    </div>
  ),
};

/** In a 390px column the rows keep their swatch, copy and seal without overflow. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => <Harness />,
};
