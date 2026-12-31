import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { ChevronRight } from '../src/icons/index.js';
import {
  Button,
  Rail,
  RailControls,
  RailItem,
  SectionHeader,
  useRailController,
  type RailSize,
} from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const TITLES = [
  'Blue Period',
  'Dandadan',
  'Frieren',
  'Kaiju No. 8',
  'Sakamoto Days',
  'Witch Hat Atelier',
  'Dungeon Meshi',
  'Chainsaw Man',
  'Spy x Family',
  'Vinland Saga',
];

/** A cover placeholder: the 3:4 box a MangaCard rail item fills, and its title under it. */
function CoverItem({ title, index }: { title: string; index: number }) {
  return (
    <a
      href={`#title-${index}`}
      className="flex flex-col gap-2 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <span
        aria-hidden
        className="aspect-3/4 w-full rounded-control bg-muted texture-canvas edge"
      />
      <span className="type-label truncate">{title}</span>
    </a>
  );
}

function CardItem({ title, index }: { title: string; index: number }) {
  return (
    <a
      href={`#card-${index}`}
      aria-label={`${title} Chapter ${index + 12}`}
      className="flex items-center gap-3 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <span aria-hidden className="aspect-3/4 w-16 shrink-0 rounded-control bg-muted edge" />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="type-label truncate">{title}</span>{' '}
        <span className="type-meta text-muted-foreground">Chapter {index + 12}</span>
      </span>
    </a>
  );
}

function RailSection({
  size = 'cover-md',
  title = 'Continue reading',
}: {
  size?: RailSize;
  title?: string;
}) {
  const rail = useRailController();
  const headingId = `rail-${size}`;
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        id={headingId}
        title={title}
        count={TITLES.length}
        action={
          <>
            <RailControls
              controller={rail}
              previousLabel={`Previous: ${title}`}
              nextLabel={`Next: ${title}`}
            />
            <Button variant="ghost" size="sm">
              See all
              <ChevronRight aria-hidden />
            </Button>
          </>
        }
      />
      <Rail labelledBy={headingId} size={size} controller={rail}>
        {TITLES.map((item, index) => (
          <RailItem key={item}>
            {size === 'card' ? (
              <CardItem title={item} index={index} />
            ) : (
              <CoverItem title={item} index={index} />
            )}
          </RailItem>
        ))}
      </Rail>
    </section>
  );
}

const meta = {
  title: 'Patterns/Rail',
  component: Rail,
  render: () => <RailSection />,
  args: { children: null },
} satisfies Meta<typeof Rail>;

export default meta;
type Story = StoryObj<typeof meta>;

const railRoot = (canvasElement: HTMLElement) => {
  const root = canvasElement.querySelector<HTMLElement>('[data-rail]');
  if (root === null) throw new Error('no rail');
  return root;
};
const viewportOf = (root: HTMLElement) => {
  const viewport = root.querySelector<HTMLElement>('[data-rail-viewport]');
  if (viewport === null) throw new Error('no rail viewport');
  return viewport;
};

/**
 * Continue reading: a SectionHeader with the rail's previous/next pair and See all; the track
 * fades (a mask) only on the end that has more.
 */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = canvas.getByRole('list', { name: 'Continue reading' });
    await expect(within(list).getAllByRole('listitem')).toHaveLength(TITLES.length);
    await expect(canvasElement.querySelector('[aria-roledescription]')).toBeNull();

    const root = railRoot(canvasElement);
    // Edge cues: at the start only the end fades. Until it is measured the rail carries both
    // attributes, so the one that goes away is the one to wait for.
    await waitFor(() => expect(root).not.toHaveAttribute('data-at-x-end'));
    await expect(root).toHaveAttribute('data-at-x-start');
    await expect(getComputedStyle(root).maskImage).toContain('linear-gradient');

    const previous = canvas.getByRole('button', { name: 'Previous: Continue reading' });
    const next = canvas.getByRole('button', { name: 'Next: Continue reading' });
    await expect(previous).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(next);
    await waitFor(() => expect(root).not.toHaveAttribute('data-at-x-start'));
    await waitFor(() => expect(previous).not.toHaveAttribute('aria-disabled'));
  },
};

/** Tab walks every item in order; the focused item scrolls into view clear of the fade. */
export const KeyboardWalk: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const viewport = viewportOf(railRoot(canvasElement));
    canvas.getByRole('link', { name: 'Blue Period' }).focus();
    for (const title of TITLES.slice(1)) {
      await userEvent.tab();
      await expect(canvas.getByRole('link', { name: title })).toHaveFocus();
    }
    const last = canvas.getByRole('link', { name: 'Vinland Saga' });
    await waitFor(() => {
      const box = viewport.getBoundingClientRect();
      const item = last.getBoundingClientRect();
      return expect(item.right).toBeLessThanOrEqual(box.right + 1);
    });
    // Tab leaves the rail after the last item.
    await userEvent.tab();
    await expect(viewport).not.toContainElement(document.activeElement as HTMLElement | null);
  },
};

const itemWidths = (canvas: HTMLElement) =>
  [...canvas.querySelectorAll<HTMLElement>('[data-rail]')].map(
    (rail) => rail.querySelector<HTMLElement>('[data-slot="rail-item"]')?.offsetWidth ?? 0,
  );

/** The three item widths: small and medium covers, and a card. They grow with the page's room. */
export const Sizes: Story = {
  render: () => (
    <div className="flex flex-col gap-8">
      <RailSection size="cover-sm" title="Updates" />
      <RailSection size="cover-md" title="Trending" />
      <RailSection size="card" title="Continue reading" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const [small = 0, medium = 0, card = 0] = itemWidths(canvasElement);
    const between = async (width: number, least: number, most: number) => {
      await expect(width).toBeGreaterThanOrEqual(least);
      await expect(width).toBeLessThanOrEqual(most);
    };
    await between(small, 132, 176);
    await between(medium, 148, 200);
    await between(card, 280, 340);
  },
};

/** On a phone the three widths are at their smallest: 132, 148 and 280px. */
export const PhoneSizes: Story = {
  ...Sizes,
  globals: { viewport: { value: 'mobile390' } },
  play: async ({ canvasElement }) => {
    await expect(itemWidths(canvasElement)).toEqual([132, 148, 280]);
  },
};

/** A 390px phone: about 2.4 medium covers show, and the next one peeks under the fade. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile390' } },
};

/** Reduced motion: Next jumps at once (no smooth scroll). */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const viewport = viewportOf(railRoot(canvasElement));
    await waitFor(() =>
      expect(
        within(canvasElement).getByRole('button', { name: 'Next: Continue reading' }),
      ).toBeVisible(),
    );
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Next: Continue reading' }),
    );
    // No waiting: an instant jump has already moved the track.
    await expect(viewport.scrollLeft).toBeGreaterThan(0);
  },
};

/** The rail under the dark token set. */
export const Dark: Story = {
  ...Sizes,
  globals: { theme: 'dark' },
};
