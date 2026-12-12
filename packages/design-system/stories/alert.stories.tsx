import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { expect, within } from 'storybook/test';
import { Alert, AlertDescription, AlertTitle } from '../src/index.js';
import { keysOf } from './keys-of.js';

type AlertVariant = NonNullable<ComponentProps<typeof Alert>['variant']>;
const VARIANTS: Record<AlertVariant, true> = { default: true, destructive: true };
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

/** Both variants: the solid content surface and the destructive tint. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex max-w-lg flex-col gap-4">
      {variants.map((variant) => (
        <Alert key={variant} {...args} variant={variant}>
          <AlertTriangle aria-hidden />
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
        <AlertTriangle aria-hidden />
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
        <AlertTriangle aria-hidden />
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
