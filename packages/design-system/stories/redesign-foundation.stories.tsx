import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import {
  ActionBar,
  ActionBarButton,
  ActionBarGroup,
  CoverPlaceholder,
  RadioCard,
  RadioGroup,
  SegmentedControl,
  Separator,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ThemePet,
  THEME_PET_IDS,
  type ThemePetScene,
} from '../src/index.js';

function PetGallery() {
  return (
    <div className="grid grid-cols-2 gap-6 lg:grid-cols-4">
      {THEME_PET_IDS.map((pet) => (
        <figure key={pet} className="flex flex-col items-center gap-2">
          <ThemePet pet={pet} scene="empty" animated={false} size={280} />
          <figcaption className="type-label">{pet}</figcaption>
        </figure>
      ))}
    </div>
  );
}

function SceneGallery({ themeId }: { themeId: string }) {
  const scenes: ThemePetScene[] = ['error', 'crash', 'notfound', 'empty', 'noresults', 'invite'];
  return (
    <div className="grid grid-cols-2 gap-6 lg:grid-cols-3">
      {scenes.map((scene) => (
        <figure key={scene} className="flex flex-col items-center gap-2">
          <ThemePet themeId={themeId} scene={scene} size={280} />
          <figcaption className="type-meta">{scene}</figcaption>
        </figure>
      ))}
    </div>
  );
}

const meta = {
  title: 'Primitives/Redesign foundation',
  component: ThemePet,
  args: {
    scene: 'pet' as const,
    size: 280 as const,
  },
} satisfies Meta<typeof ThemePet>;

export default meta;
type Story = StoryObj<typeof meta>;

/** All 7 theme pets (Pon, Sumi, Kiri, Onimaru, Momo, Kon, Kiko). */
export const Pets: Story = {
  render: () => <PetGallery />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole('img')).toHaveLength(7);
  },
};

/** Every status scene with Sumi; switch the theme to see the pet swap. */
export const Scenes: Story = {
  render: () => <SceneGallery themeId="sumi-tone" />,
};

/** Onboarding Welcome and Ready art (decorative, aria-hidden). */
export const OnboardingPets: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-8">
      <ThemePet scene="welcome" pet="sumi" size={280} decorative />
      <ThemePet scene="ready" pet="pon" size={280} decorative />
    </div>
  ),
};

/** Line tabs, stage segmented control and stage radio cards. */
export const ReaderPrimitives: Story = {
  render: () => (
    <div className="flex flex-col gap-8">
      <Tabs defaultValue="chapters" variant="line">
        <TabsList aria-label="Manga sections">
          <TabsTrigger value="chapters">Chapters</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
        </TabsList>
        <TabsContent value="chapters">142 chapters</TabsContent>
        <TabsContent value="details">Ongoing · 3 sources</TabsContent>
      </Tabs>
      <div className="dark rounded-control bg-background p-4">
        <SegmentedControl
          label="Settings scope"
          value="title"
          tone="stage"
          fill
          options={[
            { value: 'title', label: 'This title' },
            { value: 'all', label: 'All titles' },
          ]}
          onChange={fn()}
        />
        <Separator tone="stage" className="my-4" />
        <RadioGroup aria-label="Background" defaultValue="ink">
          <div className="grid grid-cols-2 gap-2">
            <RadioCard value="ink" tone="stage">
              <span className="type-label">Ink</span>
            </RadioCard>
            <RadioCard value="paper" tone="stage">
              <span className="type-label">Paper</span>
            </RadioCard>
          </div>
        </RadioGroup>
      </div>
    </div>
  ),
};

/** Small select, cover placeholder, dialog footer and ActionBar reserve flag. */
export const SharedPrimitives: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-4">
        <Select
          defaultValue="a"
          items={[
            { value: 'a', label: 'Alpha' },
            { value: 'b', label: 'Beta' },
          ]}
        >
          <SelectTrigger aria-label="Small select" size="sm" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">Alpha</SelectItem>
            <SelectItem value="b">Beta</SelectItem>
          </SelectContent>
        </Select>
        <CoverPlaceholder className="w-28" />
      </div>
      <ActionBar label="Step actions" reserveNav={false}>
        <ActionBarGroup label="Step">
          <ActionBarButton>Next</ActionBarButton>
        </ActionBarGroup>
      </ActionBar>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole('combobox', { name: 'Small select' });
    await userEvent.click(trigger);
    await waitFor(() => expect(within(document.body).getByRole('listbox')).toBeVisible());
  },
};
