import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { TriangleAlert, Info } from '../src/icons/index.js';
import { expect, within } from 'storybook/test';
import { Alert, AlertDescription, AlertTitle } from '../src/index.js';
import { keysOf } from './keys-of.js';

type AlertVariant = NonNullable<ComponentProps<typeof Alert>['variant']>;
const VARIANTS: Record<AlertVariant, true> = { default: true, info: true, destructive: true };
const variants = keysOf(VARIANTS);

const meta = {
  title: 'Primitives/Alert',
  component: Alert,
  args: { variant: 'default' },
  argTypes: { variant: { control: 'inline-radio', options: variants } },
  render: (args) => (
    <div className="max-w-lg">
      <Alert {...args}>
        <Info aria-hidden />
        <AlertTitle>Backups stay on this device</AlertTitle>
        <AlertDescription>
          Export a backup file to move your library to another computer.
        </AlertDescription>
      </Alert>
    </div>
  ),
} satisfies Meta<typeof Alert>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An informational notice with its icon gutter. */
export const Default: Story = {};

/** Every variant: the solid content surface on the theme's edge (`info` is its alias) and the destructive tint. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex max-w-lg flex-col gap-4">
      {variants.map((variant) => (
        <Alert key={variant} {...args} variant={variant}>
          <TriangleAlert aria-hidden />
          <AlertTitle>{variant} alert</AlertTitle>
          <AlertDescription>The title and the body sit past the icon gutter.</AlertDescription>
        </Alert>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    // AlertTitle is an h3, so alerts nest validly under a page h1/h2 and inside a dialog.
    await expect(within(canvasElement).getAllByRole('heading', { level: 3 })).toHaveLength(
      variants.length,
    );
  },
};

/** Without an icon, without a title, and with a list body (a div, so the list nests validly). */
export const States: Story = {
  render: () => (
    <div className="flex max-w-lg flex-col gap-4">
      <Alert>
        <AlertTitle>No icon</AlertTitle>
        <AlertDescription>The text starts at the alert's own padding.</AlertDescription>
      </Alert>
      <Alert>
        <Info aria-hidden />
        <AlertDescription>A description alone, beside the icon.</AlertDescription>
      </Alert>
      <Alert variant="destructive">
        <TriangleAlert aria-hidden />
        <AlertTitle>Restore failed</AlertTitle>
        <AlertDescription>
          <ul className="list-inside list-disc">
            <li>Two series point to a source that is not installed.</li>
            <li>One reading history entry was malformed.</li>
          </ul>
        </AlertDescription>
      </Alert>
    </div>
  ),
};

/** Both variants under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/**
 * `density="compact"` for an in-rail or in-row error: every variant at both densities, with a
 * Retry. The compact frame is tighter and its title label-sized; the icon gutter stays aligned.
 */
export const Compact: Story = {
  render: (args) => (
    <div className="flex max-w-lg flex-col gap-4">
      {variants.map((variant) => (
        <Alert key={variant} {...args} variant={variant} density="compact">
          <TriangleAlert aria-hidden />
          <AlertTitle>Couldn’t load Trending ({variant})</AlertTitle>
          <AlertDescription>The source didn’t answer in time.</AlertDescription>
        </Alert>
      ))}
      {variants.map((variant) => (
        <Alert key={`${variant}-default`} {...args} variant={variant}>
          <TriangleAlert aria-hidden />
          <AlertTitle>Couldn’t load Trending ({variant}, default)</AlertTitle>
          <AlertDescription>The source didn’t answer in time.</AlertDescription>
        </Alert>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const alerts = [...canvasElement.querySelectorAll<HTMLElement>('[data-alert]')];
    const compact = alerts.slice(0, variants.length);
    const roomy = alerts.slice(variants.length);
    for (const [i, alert] of compact.entries()) {
      const other = roomy[i];
      if (other === undefined) throw new Error('missing default alert');
      await expect(alert.getBoundingClientRect().height).toBeLessThan(
        other.getBoundingClientRect().height,
      );
    }
  },
};

/** Compact alerts under the dark token set. */
export const CompactDark: Story = { ...Compact, globals: { theme: 'dark' } };

/** The low-end glass profile: the alert is a solid surface, so nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/**
 * A long title and body in a 390px column wrap beside the icon. The alert does not break an
 * unbroken token such as a URL on its own, so the story opts in with `break-all` on the span
 * (a recorded follow-up for `AlertDescription` and `ErrorState`).
 */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <div className="max-w-sm">
      <Alert {...args} variant="destructive">
        <TriangleAlert aria-hidden />
        <AlertTitle>
          The source returned an unexpected response for every chapter request
        </AlertTitle>
        <AlertDescription>
          <span className="break-all">
            https://example.invalid/an/extraordinarily/long/path/that/should/wrap/inside/the/alert
          </span>
        </AlertDescription>
      </Alert>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const alert = canvasElement.querySelector<HTMLElement>('[data-alert]');
    await expect(alert).not.toBeNull();
    await expect(alert?.scrollWidth).toBeLessThanOrEqual(alert?.clientWidth ?? 0);
  },
};
