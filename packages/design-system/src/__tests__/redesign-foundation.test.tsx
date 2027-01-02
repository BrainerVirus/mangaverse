import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ActionBar,
  ActionBarButton,
  ActionBarGroup,
  CoverPlaceholder,
  OTPInput,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  RadioCard,
  RadioGroup,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Sheet,
  SheetBody,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ThemePet,
  THEME_PET_IDS,
  THEME_PET_BY_THEME,
  DISPLAY_FONT_IDS,
  DISPLAY_FONT_SOURCES,
  loadDisplayFont,
} from '../index.js';
import { POPUP_PRESENCE } from '../components/ui/control-classes.js';

afterEach(() => {
  cleanup();
});

describe('Tabs variant="line"', () => {
  it('renders a trackless line list with the underline indicator and line triggers', () => {
    render(
      <Tabs defaultValue="chapters" variant="line">
        <TabsList aria-label="Sections">
          <TabsTrigger value="chapters">Chapters</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
        </TabsList>
        <TabsContent value="chapters">Chapters body</TabsContent>
        <TabsContent value="details">Details body</TabsContent>
      </Tabs>,
    );
    const list = screen.getByRole('tablist', { name: 'Sections' });
    expect(list).toHaveClass('h-11', 'gap-1', 'border-b', 'bg-transparent', 'p-0');
    expect(list).not.toHaveClass('bg-muted');
    const trigger = screen.getByRole('tab', { name: 'Chapters' });
    expect(trigger).toHaveClass('px-3', 'py-3', 'data-[selected]:text-foreground');
    const indicator = list.querySelector('[aria-hidden="true"]');
    expect(indicator).toHaveClass('bottom-0', 'h-0.5', 'tab-line-indicator', 'bg-primary');
    // Long translations scroll inside the row instead of widening the page.
    expect(list).toHaveClass('w-max', 'min-w-full');
    expect(list.parentElement).toHaveAttribute('data-slot', 'scroll-tabs-scroller');
    expect(list.parentElement).toHaveClass('overflow-x-auto', 'scroll-px-8');
  });
});

describe('SegmentedControl stage tone and fill', () => {
  it('paints separate stage tiles, with no trough or moving pill, in equal columns when fill is set', () => {
    render(
      <SegmentedControl
        label="Scope"
        value="title"
        tone="stage"
        fill
        options={[
          { value: 'title', label: 'This title' },
          { value: 'all', label: 'All titles' },
        ]}
        onChange={vi.fn<(value: string) => void>()}
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Scope' });
    expect(group).toHaveClass('grid', 'w-full', 'gap-1');
    expect(group).not.toHaveClass('bg-muted', 'bg-glass-plate');
    // No sliding indicator is rendered.
    expect(group.querySelector('[class*="translate-x"]')).toBeNull();
    const title = screen.getByRole('radio', { name: 'This title' });
    expect(title).toHaveClass(
      'min-h-11',
      'rounded-stage-tile',
      'bg-stage-tile',
      'data-[checked]:bg-stage-selected',
      'data-[checked]:text-stage-selected-foreground',
      'focus-visible:ring-stage-foreground',
    );
  });

  it('shows the icon and the label on a stage tile', () => {
    render(
      <SegmentedControl
        label="Direction"
        value="a"
        tone="stage"
        options={[{ value: 'a', label: 'Left', icon: <svg data-testid="icon" /> }]}
        onChange={vi.fn<(value: string) => void>()}
      />,
    );
    const radio = screen.getByRole('radio', { name: 'Left' });
    expect(radio).toHaveTextContent('Left');
    expect(radio.querySelector('[data-testid="icon"]')).not.toBeNull();
    // A long localized label wraps inside the stage tile instead of truncating.
    const label = radio.querySelector('span');
    expect(label).toHaveClass('whitespace-normal', 'leading-tight');
    expect(label).not.toHaveClass('truncate');
  });
});

describe('RadioCard stage tone', () => {
  it('renders a centred stage tile with an invisible native radio and min-h-17', () => {
    render(
      <RadioGroup aria-label="Background" value="ink">
        <RadioCard value="ink" tone="stage">
          <span>Ink</span>
        </RadioCard>
        <RadioCard value="paper" tone="stage">
          <span>Paper</span>
        </RadioCard>
      </RadioGroup>,
    );
    const label = screen.getByText('Ink').closest('label')!;
    expect(label).toHaveClass(
      'rounded-stage-tile',
      'bg-stage-tile',
      'min-h-17',
      'type-meta',
      'font-semibold',
      'has-data-checked:bg-stage-selected',
      'has-focus-visible:ring-stage-foreground',
      'has-focus-visible:ring-offset-black/90',
      'flex-col',
      'justify-center',
    );
    // The radio covers the tile (the whole tile is the target) and paints no circle.
    expect(screen.getByRole('radio', { name: 'Ink' })).toHaveClass(
      'absolute',
      'inset-0',
      'opacity-0',
    );
    // The check glyph uses stage ink, never the app theme's primary.
    const indicator = screen
      .getByRole('radio', { name: 'Ink' })
      .querySelector('[data-slot="radio-indicator"]')!;
    expect(indicator).toHaveClass('bg-stage-selected-foreground', 'text-stage-selected');
    expect(indicator).not.toHaveClass('bg-primary');
  });
});

describe('Separator stage tone', () => {
  it('paints the glass edge instead of the hairline', () => {
    render(<Separator tone="stage" />);
    expect(screen.getByRole('separator')).toHaveClass('bg-glass-edge');
    expect(screen.getByRole('separator')).not.toHaveClass('bg-border');
  });
});

describe('SelectTrigger size', () => {
  it('keeps the 40px default and offers a 36px sm trigger with the coarse 44px floor', async () => {
    const user = userEvent.setup();
    render(
      <Select defaultValue="a" items={[{ value: 'a', label: 'Alpha' }]}>
        <SelectTrigger aria-label="Small select" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="a">Alpha</SelectItem>
        </SelectContent>
      </Select>,
    );
    const trigger = screen.getByRole('combobox', { name: 'Small select' });
    expect(trigger).toHaveClass('h-9', 'pointer-coarse:min-h-11');
    await user.click(trigger);
    expect(await screen.findByRole('listbox')).toBeVisible();
  });
});

describe('CoverPlaceholder', () => {
  it('is decorative, 2:3, token-painted and centred', () => {
    const { container } = render(<CoverPlaceholder data-testid="cover" />);
    const cover = screen.getByTestId('cover');
    expect(cover).toHaveAttribute('aria-hidden', 'true');
    expect(cover).toHaveClass('aspect-2/3', 'rounded-box', 'edge', 'bg-muted', 'texture-cover');
    expect(container.querySelector('svg')).toHaveClass('size-8', 'text-muted-foreground');
  });
});

describe('DialogFooter long labels', () => {
  it('stacks with the primary on top on phones, wraps and shrinks items from sm', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Upload library</DialogTitle>
          <DialogDescription>
            Transfer this long account email address: a.very.long.account.name@example-host.test
          </DialogDescription>
          <DialogFooter>
            <button type="button">Keep local only</button>
            <button type="button">Upload library with this extremely long account label</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );
    const footer = document.querySelector('[data-slot="dialog-footer"]')!;
    expect(footer).toHaveClass(
      'flex',
      'shrink-0',
      'flex-col-reverse',
      'gap-2',
      'contain-inline-size',
      '*:min-w-0',
      'sm:flex-row',
      'sm:flex-wrap',
      'sm:justify-end',
    );
  });
});

describe('OTPInput container query', () => {
  it('sizes slots fluidly inside the @container and never wraps', () => {
    const { container } = render(<OTPInput aria-label="Code" />);
    const root = container.querySelector('[data-slot="otp-input"]')!;
    expect(root).toHaveClass('@container', 'w-full', 'gap-1', '@xs:gap-1.5', '@sm:gap-2');
    expect(root).not.toHaveClass('flex-wrap');
    expect(container.querySelector('[data-slot="otp-input-group"]')).toHaveClass(
      'grid',
      'flex-1',
      'grid-flow-col',
      'auto-cols-fr',
    );
    for (const slot of container.querySelectorAll('[data-slot="otp-input-slot"]')) {
      expect(slot).toHaveClass('aspect-5/6', 'max-h-16', 'min-w-0');
    }
  });
});

describe('Sheet structure', () => {
  it('pads the header for the close button and exposes body/footer slots in fixed layout', () => {
    render(
      <Sheet defaultOpen>
        <SheetContent side="right" layout="fixed">
          <SheetHeader sticky>
            <SheetTitle>Reader settings</SheetTitle>
          </SheetHeader>
          <SheetBody>Scrollable body</SheetBody>
          <SheetFooter sticky>
            <button type="button">Done</button>
          </SheetFooter>
        </SheetContent>
      </Sheet>,
    );
    const header = document.querySelector('[data-slot="sheet-header"]')!;
    expect(header).toHaveClass('pr-14', 'sticky', 'top-0');
    expect(
      document.querySelector('[data-slot="sheet-content"]') ??
        document.querySelector('[data-sheet-layout="fixed"]'),
    ).toHaveClass('overflow-hidden');
    expect(document.querySelector('[data-slot="sheet-body"]')).toHaveClass(
      'min-h-0',
      'flex-1',
      'overflow-y-auto',
    );
    expect(document.querySelector('[data-slot="sheet-footer"]')).toHaveClass('sticky', 'bottom-0');
  });
});

describe('Display fonts', () => {
  it('maps every face to self-hosted fontsource latin assets and never a remote URL', () => {
    const css = readFileSync('src/styles/globals.css', 'utf8');
    for (const id of DISPLAY_FONT_IDS) {
      for (const source of DISPLAY_FONT_SOURCES[id]) {
        expect(source.startsWith('@fontsource')).toBe(true);
        expect(source).not.toMatch(/https?:|fonts\.googleapis|cdn/i);
        // The Latin face is declared once in the base stylesheet (the loader imports no CSS).
        expect(css).toContain(source);
      }
    }
    expect(DISPLAY_FONT_SOURCES['dela-gothic-one']).toEqual([
      '@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2',
    ]);
    expect(DISPLAY_FONT_SOURCES['shippori-mincho']).toEqual([
      '@fontsource/shippori-mincho/files/shippori-mincho-latin-600-normal.woff2',
    ]);
    return expect(loadDisplayFont('inter')).resolves.toBeUndefined();
  });

  it('requests the face with its CSS, so the swap lands before the first heading', async () => {
    const load = vi.fn<(font: string) => Promise<unknown[]>>().mockResolvedValue([]);
    vi.stubGlobal('document', Object.assign(Object.create(document), { fonts: { load } }));
    try {
      await loadDisplayFont('anton');
      await loadDisplayFont('shippori-mincho');
    } finally {
      vi.unstubAllGlobals();
    }

    // The family and weight the theme preset paints with (`font.weight` in presets.ts).
    expect(load).toHaveBeenCalledWith('400 1em "Anton"');
    expect(load).toHaveBeenCalledWith('600 1em "Shippori Mincho"');
  });

  it('keeps going when the face fetch fails', async () => {
    const load = vi.fn<(font: string) => Promise<unknown[]>>().mockRejectedValue(new Error('x'));
    vi.stubGlobal('document', Object.assign(Object.create(document), { fonts: { load } }));
    try {
      await expect(loadDisplayFont('chakra-petch')).resolves.toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('ThemePet', () => {
  const allScenes = [
    'pet',
    'error',
    'crash',
    'notfound',
    'empty',
    'noresults',
    'invite',
    'welcome',
    'ready',
  ] as const;
  const allMoods = ['worried', 'dizzy', 'curious', 'content'] as const;

  it.each(THEME_PET_IDS)('renders %s across every scene and mood with theme tokens only', (pet) => {
    for (const scene of allScenes) {
      for (const mood of allMoods) {
        const { container, unmount } = render(
          <ThemePet pet={pet} scene={scene} mood={mood} animated={false} />,
        );
        const svg = container.querySelector('svg')!;
        expect(svg).toHaveAttribute('role', 'img');
        expect(svg.getAttribute('aria-label')?.length ?? 0).toBeGreaterThan(4);
        expect(svg.querySelector('.il-fig')).not.toBeNull();
        // No raw hex/rgb colours anywhere in the rendered art; paint comes from token classes.
        expect(svg.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|oklch\(/i);
        expect(svg.querySelector('.f-ink')).not.toBeNull();
        expect(svg.querySelector('.s-ink')).not.toBeNull();
        unmount();
      }
    }
  });

  it('picks the active theme pet and falls back to Sumi for classic/custom themes', () => {
    expect(THEME_PET_BY_THEME['hanko-pop']).toBe('pon');
    expect(THEME_PET_BY_THEME['mecha-draft']).toBe('kiko');
    const { container } = render(<ThemePet themeId="classic-theme" scene="error" />);
    expect(container.querySelector('svg')).toHaveAttribute('data-pet', 'sumi');
    const { container: override } = render(<ThemePet themeId="hanko-pop" pet="momo" scene="pet" />);
    expect(override.querySelector('svg')).toHaveAttribute('data-pet', 'momo');
    cleanup();
  });

  it('is aria-hidden and role-less when decorative (onboarding)', () => {
    const { container } = render(<ThemePet scene="welcome" decorative />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).not.toHaveAttribute('role');
    expect(svg).not.toHaveAttribute('aria-label');
  });

  it('exposes size, animation hooks and reduced-motion-safe still mode', () => {
    const { container, rerender } = render(<ThemePet scene="error" size={380} />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('data-size', '380');
    expect(svg).toHaveAttribute('data-motion', 'play');
    expect(svg.querySelector('.il-eye')).not.toBeNull();
    expect(svg.querySelector('.il-balloon')).not.toBeNull();
    rerender(<ThemePet scene="error" animated={false} />);
    expect(container.querySelector('svg')).toHaveAttribute('data-motion', 'still');
  });

  it('keeps the scene composition: pet on the left, props at x >= 180, no face overlap', () => {
    const { container } = render(<ThemePet pet="sumi" scene="noresults" animated={false} />);
    const svg = container.querySelector('svg')!;
    // Pet transform translate(104 150) scale(0.88); its bounding box stays x 56..152.
    const fig = svg.querySelector('.il-fig')!;
    expect(fig.innerHTML).toContain('translate(104 150) scale(0.88)');
    // Props (panels) start at x 182/186, leaving >= 24px gap from the pet's right edge (152*?).
    const rects = [...svg.querySelectorAll('.il-panel rect')].map((node) =>
      Number(node.getAttribute('x')),
    );
    expect(Math.min(...rects)).toBeGreaterThanOrEqual(180);
    expect(svg.innerHTML).toContain('stroke="var(--foreground)"');
    // The magnifier sits above the eye line (eyes near y=0 in pet units).
    const magnifierLens = [...svg.querySelectorAll('.il-fig circle')].find(
      (node) => Number(node.getAttribute('cy')) < -30,
    );
    expect(magnifierLens).toBeDefined();
    expect(Number(magnifierLens!.getAttribute('cx'))).toBeCloseTo(50);
  });
});

describe('ActionBar reserveNav', () => {
  it('drops the bottom-nav spacer while keeping the safe-inset spacer', () => {
    const { rerender } = render(
      <ActionBar label="Step actions" reserveNav={false}>
        <ActionBarGroup label="Step">
          <ActionBarButton>Next</ActionBarButton>
        </ActionBarGroup>
      </ActionBar>,
    );
    expect(document.querySelector('.safe-area-bottom')).not.toBeNull();
    expect(document.querySelector('.safe-area-bottom > .h-14')).toBeNull();
    rerender(
      <ActionBar label="Step actions">
        <ActionBarGroup label="Step">
          <ActionBarButton>Next</ActionBarButton>
        </ActionBarGroup>
      </ActionBar>,
    );
    expect(document.querySelector('.safe-area-bottom > .h-14')).not.toBeNull();
  });
});

describe('Popup presence side direction', () => {
  it('keeps the lightweight opacity + small translate with side-aware entry and no zoom', () => {
    expect(POPUP_PRESENCE).toContain('data-open:fade-in-0');
    expect(POPUP_PRESENCE).toContain('data-open:duration-popup-in');
    expect(POPUP_PRESENCE).toContain('data-closed:duration-popup-out');
    expect(POPUP_PRESENCE).toContain('data-[side=bottom]:slide-in-from-top-1');
    expect(POPUP_PRESENCE).toContain('data-[side=top]:slide-in-from-bottom-1');
    expect(POPUP_PRESENCE).toContain('data-[side=left]:slide-in-from-right-1');
    expect(POPUP_PRESENCE).toContain('data-[side=right]:slide-in-from-left-1');
    expect(POPUP_PRESENCE).not.toContain('zoom-in');
    expect(POPUP_PRESENCE).not.toContain('zoom-out');
    expect(POPUP_PRESENCE).toContain('motion-reduce:data-open:animate-none');
  });
});

describe('RadioCard default tone', () => {
  it('has no resting radio circle: a bare corner slot carries the check cue, aligned to the first line', () => {
    render(
      <RadioGroup aria-label="Languages" value="all">
        <RadioCard value="all">
          <span>All</span>
        </RadioCard>
        <RadioCard value="only">
          <span>Only</span>
        </RadioCard>
      </RadioGroup>,
    );
    const label = screen.getByText('All').closest('label')!;
    expect(label).toHaveClass(
      'relative',
      'has-data-checked:bg-primary-soft',
      'has-data-checked:ring-2',
      'has-data-checked:ring-primary',
      'pe-11',
    );
    const radio = screen.getByRole('radio', { name: 'All' });
    expect(radio).toHaveClass(
      'absolute',
      'top-3',
      'end-3',
      'border-0',
      'bg-transparent',
      'focus-visible:ring-0',
    );
    expect(radio).not.toHaveClass('edge', 'bg-surface');
    // Below ~240px the card stacks a horizontal icon+text child above the text.
    expect(screen.getByText('All').parentElement).toHaveClass(
      '@max-[240px]/radio-card:[&>span]:flex-col',
      '@max-[240px]/radio-card:[&>span]:items-start',
    );
  });
});
