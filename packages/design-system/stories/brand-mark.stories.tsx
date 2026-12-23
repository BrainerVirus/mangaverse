import type { Meta, StoryObj } from '@storybook/react-vite';
import { BrandMark, THEME_PET_IDS } from '../src/index.js';

const meta = {
  title: 'Primitives/Brand mark',
  component: BrandMark,
  args: { pet: 'sumi', size: 'lg' },
  argTypes: {
    pet: { control: 'select', options: THEME_PET_IDS },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'] },
  },
} satisfies Meta<typeof BrandMark>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The brand face, Sumi, at the sidebar size. */
export const Default: Story = {};

/** One head per theme pet; the eyes and the book never move. */
export const Pets: Story = {
  render: () => (
    <ul className="flex flex-wrap gap-6">
      {THEME_PET_IDS.map((pet) => (
        <li key={pet} className="flex flex-col items-center gap-2">
          <BrandMark pet={pet} size="lg" />
          <span className="type-label">{pet}</span>
        </li>
      ))}
    </ul>
  ),
};
