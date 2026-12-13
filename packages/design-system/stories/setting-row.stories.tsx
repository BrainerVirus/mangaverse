import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { DividedList } from '../src/components/divided-list.js';
import { SaveStatus, type SaveState } from '../src/components/save-status.js';
import { SettingRow } from '../src/components/setting-row.js';
import { SettingsSection } from '../src/components/settings-section.js';
import { Input } from '../src/components/ui/input.js';
import { Switch } from '../src/components/ui/switch.js';
import { present } from './present.js';

/** A switch that owns its value, the way a settings row holds a preference. */
function OwnedSwitch({
  initial = false,
  onChange,
}: {
  initial?: boolean;
  onChange?: (checked: boolean) => void;
}) {
  const [checked, setChecked] = React.useReducer((_: boolean, next: boolean) => next, initial);
  return (
    <Switch
      checked={checked}
      onCheckedChange={(next) => {
        setChecked(next);
        onChange?.(next);
      }}
    />
  );
}

/**
 * An instant-commit row (proposal §5.4): flipping the switch saves at once and the row's
 * `SaveStatus` says so; `fails` makes the save fail so the error and Retry show.
 */
function InstantRow({
  label,
  description,
  fails = false,
}: {
  label: string;
  description: string;
  fails?: boolean;
}) {
  const [state, setState] = React.useReducer((_: SaveState, next: SaveState) => next, 'idle');
  return (
    <SettingRow
      as="li"
      label={label}
      description={description}
      status={<SaveStatus state={state} onRetry={() => setState('saved')} />}
    >
      <OwnedSwitch onChange={() => setState(fails ? 'error' : 'saved')} />
    </SettingRow>
  );
}

const meta = {
  title: 'Patterns/SettingRow',
  component: SettingRow,
  args: {
    label: 'Auto-check updates',
    description: 'Look for new chapters when the app opens.',
    children: null,
  },
  render: () => (
    <div className="max-w-2xl">
      <SettingsSection title="Library" description="How the library stays current.">
        <DividedList>
          <InstantRow
            label="Auto-check updates"
            description="Look for new chapters when the app opens."
          />
          <InstantRow
            label="Download new chapters"
            description="Only on Wi-Fi, up to five a title."
            fails
          />
          <SettingRow as="li" label="Cache limit" description="In megabytes." disabled>
            <Input className="w-32" defaultValue="1024" />
          </SettingRow>
        </DividedList>
      </SettingsSection>
    </div>
  ),
} satisfies Meta<typeof SettingRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Rows in one `SettingsSection` with a `DividedList`: one outline for the group, hairlines
 * between, no fill per row. Flipping a switch announces "Saved"; a failing save offers Retry.
 */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const auto = canvas.getByRole('switch', { name: 'Auto-check updates' });
    await userEvent.click(auto);
    const autoRow = present(auto.closest('li'));
    await waitFor(() =>
      expect(present(autoRow.querySelector('output'))).toHaveTextContent('Saved'),
    );

    // Pressing the label toggles the switch too: the row is one Field.
    const download = canvas.getByRole('switch', { name: 'Download new chapters' });
    await userEvent.click(canvas.getByText('Download new chapters'));
    await expect(download).toHaveAttribute('aria-checked', 'true');
    const downloadRow = present(download.closest('li'));
    const region = present(downloadRow.querySelector('output'));
    await waitFor(() => expect(region).toHaveTextContent("Couldn't save"));
    await userEvent.click(within(downloadRow).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(region).toHaveTextContent('Saved'));

    await expect(canvas.getByRole('textbox', { name: 'Cache limit' })).toBeDisabled();
    // Each row holds the 56px floor and paints no fill of its own: the section is the surface.
    for (const row of canvasElement.querySelectorAll('[data-setting-row]')) {
      const layout = present(row.firstElementChild);
      await expect(layout.getBoundingClientRect().height).toBeGreaterThanOrEqual(56);
      await expect(getComputedStyle(row).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    }
  },
};

/**
 * The same row in a 320px and a 640px container. Below the `@md` container width (28rem) the
 * control stacks under the label; from it, label and control share one line. The viewport is the
 * same for both, so this is the container, not a media query, at work.
 */
export const ContainerStacking: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      {(['w-80', 'w-160'] as const).map((width) => (
        <div key={width} className={width} data-testid={width}>
          <SettingRow
            label="Show page numbers"
            description="A small counter at the bottom of the reader."
            status={<SaveStatus state="saved" />}
          >
            <OwnedSwitch initial />
          </SettingRow>
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const layoutOf = (id: string) =>
      present(canvas.getByTestId(id).querySelector('[data-setting-row] > div'));
    const narrow = layoutOf('w-80');
    const wide = layoutOf('w-160');
    await expect(getComputedStyle(narrow).flexDirection).toBe('column');
    await expect(getComputedStyle(wide).flexDirection).toBe('row');
    // Stacked: the control sits below the label. Inline: beside it, at the inline end.
    const [narrowLabel, narrowControl] = [narrow.children[0], narrow.children[1]].map((el) =>
      present(el).getBoundingClientRect(),
    );
    await expect(present(narrowControl).top).toBeGreaterThanOrEqual(present(narrowLabel).bottom);
    const [wideLabel, wideControl] = [wide.children[0], wide.children[1]].map((el) =>
      present(el).getBoundingClientRect(),
    );
    await expect(present(wideControl).left).toBeGreaterThan(present(wideLabel).right);
    await expect(wide.getBoundingClientRect().height).toBeGreaterThanOrEqual(56);
  },
};

/** An invalid row: the error describes the control and keeps the value. */
export const States: Story = {
  render: () => (
    <div className="max-w-2xl">
      <SettingsSection title="Storage">
        <DividedList>
          <SettingRow
            as="li"
            label="Cache limit"
            description="In megabytes."
            invalid
            error="Enter a number from 100 to 4000, then press Enter."
            status={<SaveStatus state="error" onRetry={() => {}} />}
          >
            <Input className="w-32" defaultValue="9000" />
          </SettingRow>
          <SettingRow as="li" label="Download folder" status={<SaveStatus state="saving" />}>
            <Input className="w-48" defaultValue="~/Comics" />
          </SettingRow>
        </DividedList>
      </SettingsSection>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole('textbox', { name: 'Cache limit' });
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(/\s+/);
    const texts = ids.map((id) => document.getElementById(id)?.textContent);
    await expect(texts).toEqual([
      'In megabytes.',
      'Enter a number from 100 to 4000, then press Enter.',
    ]);
  },
};

/** The rows under the dark token set. */
export const Dark: Story = { ...States, globals: { theme: 'dark' } };

/** A phone column: every row stacks, long copy wraps. */
export const Overflow: Story = {
  ...States,
  globals: { viewport: { value: 'mobile390' } },
};
