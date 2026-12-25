import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { PageColumn, PageColumns, SettingsSection } from '../src/index.js';

const card = (title: string) => (
  <SettingsSection title={title}>
    <p className="type-body text-muted-foreground">Settings that belong together.</p>
  </SettingsSection>
);

const meta = {
  title: 'Layout/PageColumns',
  component: PageColumns,
  args: { children: null },
  parameters: { layout: 'fullscreen' },
  render: () => (
    <PageColumns>
      <PageColumn>
        {card('Appearance')}
        {card('Accessibility')}
      </PageColumn>
      <PageColumn>{card('Content')}</PageColumn>
      <PageColumn>{card('Storage')}</PageColumn>
    </PageColumns>
  ),
} satisfies Meta<typeof PageColumns>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One column, then two from 896px of room and three from 1536px. */
export const Default: Story = {};

/** A phone gets one column, in reading order. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile390' } },
  play: async ({ canvasElement }) => {
    const columns = [...canvasElement.querySelectorAll('[data-slot="page-column"]')];
    const boxes = columns.map((column) => column.getBoundingClientRect());
    await expect(new Set(boxes.map((box) => box.left)).size).toBe(1);
    const tops = boxes.map((box) => box.top);
    await expect(tops).toEqual([...tops].sort((a, b) => a - b));
  },
};

/** The dark token set. */
export const Dark: Story = { globals: { theme: 'dark' } };
