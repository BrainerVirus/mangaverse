import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs.js';

function Sample({
  activateOnFocus,
  disabledDetails = false,
}: {
  activateOnFocus?: boolean;
  disabledDetails?: boolean;
}) {
  return (
    <Tabs defaultValue="reading">
      <TabsList
        aria-label="Sample content"
        {...(activateOnFocus !== undefined ? { activateOnFocus } : {})}
      >
        <TabsTrigger value="reading" data-left="4" data-width="88">
          Reading
        </TabsTrigger>
        <TabsTrigger value="details" disabled={disabledDetails} data-left="92" data-width="72">
          Details
        </TabsTrigger>
        <TabsTrigger value="history" data-left="164" data-width="80">
          History
        </TabsTrigger>
      </TabsList>
      <TabsContent value="reading">Chapter 14 is ready to continue.</TabsContent>
      <TabsContent value="details">12 chapters · Updated today</TabsContent>
      <TabsContent value="history">Read 3 days ago</TabsContent>
    </Tabs>
  );
}

function Controlled({ onValueChange }: { onValueChange: (value: string) => void }) {
  const [value, setValue] = useState('reading');
  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        onValueChange(next);
        setValue(next);
      }}
    >
      <TabsList aria-label="Sample content">
        <TabsTrigger value="reading">Reading</TabsTrigger>
        <TabsTrigger value="details">Details</TabsTrigger>
      </TabsList>
      <TabsContent value="reading">Chapter 14 is ready to continue.</TabsContent>
      <TabsContent value="details">12 chapters · Updated today</TabsContent>
    </Tabs>
  );
}

const tab = (name: string) => screen.getByRole('tab', { name });
const focused = () =>
  document.activeElement instanceof HTMLElement ? document.activeElement : null;
const panelText = () => screen.getByRole('tabpanel').textContent;

describe('Tabs roles and selection', () => {
  it('Given tabs, Then the tablist, tabs and the one visible panel are wired by id', () => {
    render(<Sample />);

    const list = screen.getByRole('tablist', { name: 'Sample content' });
    expect(within(list).getAllByRole('tab')).toHaveLength(3);
    const reading = tab('Reading');
    expect(reading).toHaveAttribute('aria-selected', 'true');
    expect(tab('Details')).toHaveAttribute('aria-selected', 'false');
    expect(reading).toHaveAttribute('tabindex', '0');
    expect(tab('Details')).toHaveAttribute('tabindex', '-1');

    const panels = screen.getAllByRole('tabpanel');
    expect(panels).toHaveLength(1);
    expect(reading).toHaveAttribute('aria-controls', panels[0]?.id);
    expect(panels[0]).toHaveAttribute('aria-labelledby', reading.id);
    expect(panels[0]).toHaveTextContent('Chapter 14 is ready to continue.');
    // Outgoing panels leave layout immediately so descendant transitions cannot hold them open
    // and collapse scroll height under a subsequent tap (#890), while incoming panels settle smoothly.
    expect(panels[0]).toHaveClass(
      'data-ending-style:hidden',
      'animate-tab-panel-in',
      'motion-reduce:animate-none',
    );
  });

  it('Given line tabs, Then the indicator uses the GPU-composited morph utility', () => {
    render(
      <Tabs variant="line" defaultValue="chapters">
        <TabsList aria-label="Detail sections">
          <TabsTrigger value="chapters">Chapters</TabsTrigger>
          <TabsTrigger value="about">About</TabsTrigger>
        </TabsList>
        <TabsContent value="chapters">Chapters panel</TabsContent>
        <TabsContent value="about">About panel</TabsContent>
      </Tabs>,
    );
    const indicator = screen
      .getByRole('tablist')
      .querySelector<HTMLElement>('[data-slot="tabs-indicator"]');
    expect(indicator).toHaveClass('tab-line-indicator', 'motion-reduce:transition-none');
  });

  it('Given tabs, When a tab is clicked, Then it is selected, styled as active and only its panel shows', async () => {
    const user = userEvent.setup();
    render(<Sample />);

    await user.click(tab('History'));

    expect(tab('History')).toHaveAttribute('aria-selected', 'true');
    expect(tab('History')).toHaveAttribute('data-selected');
    expect(tab('Reading')).toHaveAttribute('aria-selected', 'false');
    expect(tab('Reading')).not.toHaveAttribute('data-selected');
    await waitFor(() => expect(screen.getAllByRole('tabpanel')).toHaveLength(1));
    expect(panelText()).toBe('Read 3 days ago');
  });

  it('Given controlled tabs, When a tab is clicked, Then onValueChange gets the string value', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();
    render(<Controlled onValueChange={onValueChange} />);

    await user.click(tab('Details'));

    expect(onValueChange).toHaveBeenCalledWith('details');
    expect(tab('Details')).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(panelText()).toBe('12 chapters · Updated today'));
  });
});

describe('Tabs keyboard', () => {
  it('Given automatic activation (default), When arrows, Home and End move, Then focus stays in the tablist and each move selects', async () => {
    const user = userEvent.setup();
    render(<Sample />);
    const list = screen.getByRole('tablist');

    await user.tab();
    expect(tab('Reading')).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(tab('Details')).toHaveFocus();
    expect(tab('Details')).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(panelText()).toBe('12 chapters · Updated today'));

    await user.keyboard('{End}');
    expect(tab('History')).toHaveFocus();
    expect(tab('History')).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{Home}');
    expect(tab('Reading')).toHaveFocus();
    expect(tab('Reading')).toHaveAttribute('aria-selected', 'true');

    // Wraps at both ends.
    await user.keyboard('{ArrowLeft}');
    expect(tab('History')).toHaveFocus();
    expect(list).toContainElement(focused());

    // One tab stop: Tab leaves the list for the selected panel.
    await user.tab();
    expect(list).not.toContainElement(focused());
    expect(screen.getByRole('tabpanel')).toHaveFocus();
  });

  it('Given activateOnFocus={false}, When arrows move, Then focus moves without selecting until Enter or Space', async () => {
    const user = userEvent.setup();
    render(<Sample activateOnFocus={false} />);

    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(tab('Details')).toHaveFocus();
    expect(tab('Details')).toHaveAttribute('aria-selected', 'false');
    expect(tab('Reading')).toHaveAttribute('aria-selected', 'true');
    expect(panelText()).toBe('Chapter 14 is ready to continue.');

    await user.keyboard('{Enter}');
    expect(tab('Details')).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(panelText()).toBe('12 chapters · Updated today'));

    await user.keyboard('{End}');
    expect(tab('History')).toHaveFocus();
    expect(tab('History')).toHaveAttribute('aria-selected', 'false');
    await user.keyboard(' ');
    expect(tab('History')).toHaveAttribute('aria-selected', 'true');
  });

  it('Given a disabled tab, When arrows pass it or it is clicked, Then it is never selected', async () => {
    const user = userEvent.setup();
    render(<Sample disabledDetails />);
    const details = tab('Details');
    expect(details).toHaveAttribute('aria-disabled', 'true');
    expect(details).toHaveAttribute('data-disabled');

    await user.click(details);
    expect(details).toHaveAttribute('aria-selected', 'false');
    expect(tab('Reading')).toHaveAttribute('aria-selected', 'true');

    tab('Reading').focus();
    await user.keyboard('{ArrowRight}');
    // Focusable, per the WAI-ARIA tabs pattern, but not selected.
    expect(details).toHaveFocus();
    expect(details).toHaveAttribute('aria-selected', 'false');
    expect(panelText()).toBe('Chapter 14 is ready to continue.');

    await user.keyboard('{ArrowRight}');
    expect(tab('History')).toHaveFocus();
    expect(tab('History')).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Tabs indicator', () => {
  // jsdom has no layout. Give each tab the box its data attributes name, the
  // way a browser lays out the list, so the indicator's measurement is real.
  const box = (el: HTMLElement, key: 'left' | 'width') => Number(el.dataset[key] ?? 0);

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return box(this, 'left');
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return box(this, 'width');
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return DOMRect.fromRect({
        x: box(this, 'left'),
        y: 4,
        width: box(this, 'width'),
        height: 32,
      });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const indicator = () => {
    const el = screen
      .getByRole('tablist')
      .querySelector<HTMLElement>('[data-slot="tabs-indicator"]');
    if (el === null) throw new Error('no indicator');
    return el;
  };

  it('Given tabs, Then one hidden indicator sits on the selected tab and slides only after the first change', async () => {
    const user = userEvent.setup();
    render(<Sample />);

    const pill = indicator();
    expect(pill).toHaveAttribute('aria-hidden', 'true');
    await waitFor(() => expect(pill).toHaveAttribute('data-visible'));
    expect(pill.style.getPropertyValue('--active-tab-left')).toBe('4px');
    expect(pill.style.getPropertyValue('--active-tab-width')).toBe('88px');
    // The first placement does not animate: the class drops the transition here.
    expect(pill).toHaveAttribute('data-activation-direction', 'none');

    await user.click(tab('History'));

    await waitFor(() => expect(pill.style.getPropertyValue('--active-tab-left')).toBe('164px'));
    expect(pill.style.getPropertyValue('--active-tab-width')).toBe('80px');
    expect(pill).toHaveAttribute('data-activation-direction', 'right');

    await act(async () => {
      await user.click(tab('Reading'));
    });
    await waitFor(() => expect(pill.style.getPropertyValue('--active-tab-left')).toBe('4px'));
    expect(pill).toHaveAttribute('data-activation-direction', 'left');
  });
});
