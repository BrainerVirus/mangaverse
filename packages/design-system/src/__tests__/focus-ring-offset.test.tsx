import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { Button } from '../components/ui/button.js';
import { Checkbox } from '../components/ui/checkbox.js';
import { Radio, RadioGroup } from '../components/ui/radio-group.js';
import { Switch } from '../components/ui/switch.js';
import { SettingsSection } from '../components/settings-section.js';
import { ThemeOption } from '../components/theme-option.js';

// A `ring-offset-N` with no offset colour paints Tailwind's default white, a halo around the
// focus ring on every dark theme. Each primitive with a focus-visible offset names a surface
// token for it instead.
const offsetColour =
  /(?:^|\s)(?:focus-visible:)?ring-offset-(?:background|card|transparent)(?:\s|$)/;

describe('focus-visible ring offset', () => {
  afterEach(() => {
    cleanup();
  });

  it('paints every primitive offset in a surface token, never the white default', () => {
    render(
      <>
        <Button>Continue reading</Button>
        <Switch aria-label="Motion" checked={false} onCheckedChange={() => {}} />
        <Checkbox aria-label="Downloaded" />
        <RadioGroup aria-label="Mode" defaultValue="a">
          <Radio value="a" aria-label="Paged" />
        </RadioGroup>
        <SettingsSection title="Reader" collapsed>
          <div>Body</div>
        </SettingsSection>
        <ThemeOption selected={false} label="Select Hanko theme" onSelect={vi.fn<() => void>()}>
          <span>Preview</span>
        </ThemeOption>
      </>,
    );

    const controls = [
      screen.getByRole('button', { name: 'Continue reading' }),
      screen.getByRole('switch', { name: 'Motion' }),
      screen.getByRole('checkbox', { name: 'Downloaded' }),
      screen.getByRole('radio', { name: 'Paged' }),
      screen.getByRole('button', { name: 'Reader' }),
      screen.getByRole('button', { name: 'Select Hanko theme' }),
    ];
    for (const control of controls) {
      expect(control).toHaveClass('focus-visible:ring-offset-2');
      expect(control.className).toMatch(offsetColour);
    }
    expect(controls[0]).toHaveClass('focus-visible:ring-offset-background');
    expect(controls[1]).toHaveClass('focus-visible:ring-offset-background');
    // A folded section's header sits on the page itself, so its gap is the page's fill.
    expect(controls[4]).toHaveClass('focus-visible:ring-offset-background');
  });

  it('lets a consumer on another surface replace the Button offset colour', () => {
    // The reader chrome's stage buttons pass a transparent offset; it must win, not stack.
    render(
      <Button className="focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent">
        Next page
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Next page' });
    expect(button).toHaveClass(
      'focus-visible:ring-offset-transparent',
      'focus-visible:ring-stage-foreground',
    );
    expect(button).not.toHaveClass('focus-visible:ring-offset-background');
    expect(button).not.toHaveClass('focus-visible:ring-ring');
  });
});
