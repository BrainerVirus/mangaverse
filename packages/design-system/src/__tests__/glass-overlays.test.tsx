import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { GlassSurface } from '../components/glass-surface.js';
import { Dialog, DialogContent, DialogTitle } from '../components/ui/dialog.js';
import { Sheet, SheetContent, SheetTitle } from '../components/ui/sheet.js';
import { Command } from '../components/ui/command.js';

describe('glass overlay recipes', () => {
  afterEach(cleanup);

  it('Given a dialog, When rendered, Then it uses the thick glass overlay recipe', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Dialog content</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Dialog content' });
    const panel = dialog.querySelector('[data-glass-tier="thick"]');

    expect(document.body.querySelector('.glass-scrim')).toBeInTheDocument();
    expect(panel).toHaveClass('glass-thick', 'shadow-xl', 'rounded-glass');
  });

  it('Given a default sheet, When open, Then its panel and overlay use the shared glass recipes', () => {
    render(
      <Sheet open>
        <SheetContent>
          <SheetTitle>Reader settings</SheetTitle>
        </SheetContent>
      </Sheet>,
    );

    const panel = screen.getByRole('dialog').querySelector('[data-glass-tier="thick"]');

    expect(panel).toHaveClass('glass-thick', 'shadow-xl');
    expect(document.body.querySelector('.glass-scrim')).toBeInTheDocument();
  });

  it('Given a bottom sheet, Then its panel is solid with a handle and owns the radius', () => {
    render(
      <Sheet open>
        <SheetContent side="bottom">
          <SheetTitle>More</SheetTitle>
        </SheetContent>
      </Sheet>,
    );

    const popup = screen.getByRole('dialog');
    const panel = popup.querySelector('[data-sheet-surface="solid"]');
    expect(popup.querySelector('[data-glass-tier]')).toBeNull();
    expect(popup.querySelector('[data-slot="sheet-handle"]')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    expect(document.querySelector('.glass-scrim')).toHaveClass('glass-scrim-clear');

    // The side radius lives on the panel; the popup must not keep the old 16px step.
    expect(popup).not.toHaveClass('rounded-t-2xl');
    expect(panel).toHaveClass('bg-surface-raised', 'rounded-t-glass', 'rounded-b-none');
  });

  it('Given a reader sheet, Then its heading uses the stage sans face and the panel is rounded stage glass', () => {
    render(
      <Sheet open>
        <SheetContent surface="reader" side="right">
          <SheetTitle>Reader settings</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Reader settings' });
    const title = screen.getByRole('heading', { name: 'Reader settings' });
    expect(title).toHaveClass('type-stage-title');
    expect(title).not.toHaveClass('type-title');
    const panel = dialog.querySelector('[data-sheet-surface="reader"]');
    // §7.6: fixed stage radius and the sheet's own fill, never the theme's glass radius or tier.
    expect(panel).toHaveClass('rounded-stage-sheet', 'stage-sheet-fill', 'text-stage-foreground');
    expect(panel).not.toHaveClass('rounded-glass', 'glass-stage', 'rounded-none');
  });

  it.each(['right', 'bottom'] as const)(
    'Given a reader sheet on the %s, Then its boundary is a 1px stage hairline, never the app theme edge',
    (side) => {
      render(
        <Sheet open>
          <SheetContent surface="reader" side={side}>
            <SheetTitle>Reader settings</SheetTitle>
          </SheetContent>
        </Sheet>,
      );
      const panel = screen
        .getByRole('dialog', { name: 'Reader settings' })
        .querySelector('[data-sheet-surface="reader"]');
      expect(panel).toHaveClass('border', 'border-stage-foreground/10');
      expect(panel).toHaveClass(
        side === 'bottom' ? 'rounded-t-stage-sheet-top' : 'rounded-stage-sheet',
      );
      expect(panel).not.toHaveClass('edge');
    },
  );

  it('Given a command panel, When rendered, Then it uses thick glass at elevation four', () => {
    const { container } = render(<Command />);
    const panel = container.firstElementChild;

    expect(panel).toHaveClass('glass-thick', 'shadow-xl', 'rounded-glass');
  });

  it('Given a thick surface, When rendered, Then it keeps elevation four', () => {
    const { container } = render(<GlassSurface level="thick" />);
    expect(container.firstElementChild).toHaveClass('glass-thick', 'shadow-xl');
  });
});
