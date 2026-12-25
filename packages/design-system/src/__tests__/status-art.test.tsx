import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { StatusPage, ThemePet } from '../index.js';

afterEach(cleanup);

const ERROR_SCENES = ['error', 'crash', 'notfound', 'invite'] as const;
const ALT_STYLES = ['broken-koma', 'hanko-kun'] as const;

describe('Alternate status art (error pages only)', () => {
  it('Given each alternate style and error scene, Then a labelled img with the animation role hooks renders', () => {
    for (const artStyle of ALT_STYLES) {
      for (const scene of ERROR_SCENES) {
        const { container, unmount } = render(<ThemePet scene={scene} artStyle={artStyle} />);
        const svg = container.querySelector('svg');
        expect(svg).not.toBeNull();
        expect(svg).toHaveAttribute('role', 'img');
        expect(svg?.getAttribute('aria-label')).not.toBe('');
        expect(svg).toHaveAttribute('data-art', artStyle);
        // The alternate art is not a pet: no pet attribute, and no mascot face to mis-label.
        expect(svg).not.toHaveAttribute('data-pet');
        expect(svg?.getAttribute('viewBox')).toBe('0 0 320 240');
        for (const hook of ['.il-fig', '.il-eye', '.il-balloon']) {
          expect(svg?.querySelector(hook), `${artStyle} ${scene} ${hook}`).not.toBeNull();
        }
        unmount();
      }
    }
  });

  it('Given an alternate style, Then empty states, no results, onboarding and the standalone pet keep the theme pet', () => {
    for (const scene of ['empty', 'noresults', 'welcome', 'ready', 'pet', 'alone'] as const) {
      for (const artStyle of ALT_STYLES) {
        const { container, unmount } = render(<ThemePet scene={scene} artStyle={artStyle} />);
        const svg = container.querySelector('svg');
        expect(svg).toHaveAttribute('data-art', 'theme-pets');
        expect(svg).toHaveAttribute('data-pet', 'sumi');
        unmount();
      }
    }
  });

  it('Given no style, Then error scenes stay the pet scenes with Peek & Blink', () => {
    const { container } = render(<ThemePet scene="error" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-art', 'theme-pets');
    expect(svg).toHaveAttribute('data-anim', 'peek-blink');
    expect(svg).toHaveAccessibleName("Your theme's pet, worried, beside a cracked panel");
  });

  it('Given each error scene, Then the style names its own scene and the 404 art says so', () => {
    const { container, rerender } = render(<ThemePet scene="notfound" artStyle="broken-koma" />);
    expect(container.querySelector('svg')).toHaveAccessibleName(
      'A manga page with one panel missing, marked 404',
    );
    expect(container.querySelector('svg')?.textContent).toContain('404');
    rerender(<ThemePet scene="notfound" artStyle="hanko-kun" />);
    expect(container.querySelector('svg')).toHaveAccessibleName(
      'Hanko-kun stamped 404, looking around',
    );
    expect(container.querySelector('svg')?.textContent).toContain('404');
    rerender(<ThemePet scene="error" artStyle="hanko-kun" />);
    expect(container.querySelector('svg')?.textContent).toContain('500');
  });

  it('Given a label and decorative, Then the caller wins over the default name', () => {
    const { container, rerender } = render(
      <ThemePet scene="crash" artStyle="hanko-kun" label="Crash art" />,
    );
    expect(container.querySelector('svg')).toHaveAccessibleName('Crash art');
    rerender(<ThemePet scene="crash" artStyle="hanko-kun" decorative />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('svg')).not.toHaveAttribute('role');
  });

  it('Given every style, scene and animation, Then burst lines and the data hooks stay inside the art box', () => {
    for (const artStyle of ALT_STYLES) {
      for (const scene of ERROR_SCENES) {
        const { container, unmount } = render(<ThemePet scene={scene} artStyle={artStyle} />);
        const svg = container.querySelector('svg');
        for (const line of Array.from(svg?.querySelectorAll('.il-lines line') ?? [])) {
          for (const attr of ['x1', 'y1', 'x2', 'y2']) {
            const value = Number(line.getAttribute(attr));
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(attr.startsWith('x') ? 320 : 240);
          }
        }
        unmount();
      }
    }
    for (const animation of ['peek-blink', 'panel-slide', 'stamp-impact'] as const) {
      const { container, unmount } = render(<ThemePet scene="error" animation={animation} />);
      expect(container.querySelector('svg')).toHaveAttribute('data-anim', animation);
      unmount();
    }
  });

  it('Given a still illustration, Then the motion flag is still whatever the concept', () => {
    const { container } = render(
      <ThemePet scene="error" artStyle="broken-koma" animation="panel-slide" animated={false} />,
    );
    expect(container.querySelector('svg')).toHaveAttribute('data-motion', 'still');
    expect(container.querySelector('svg')).toHaveAttribute('data-anim', 'panel-slide');
  });
});

describe('StatusPage art style layout hooks', () => {
  it('Given Hanko-kun on a page, Then it carries the style, a decorative texture band and an eyebrow slot', () => {
    render(<StatusPage artStyle="hanko-kun" eyebrow="Error 404" title="Page not found" />);
    const page = document.querySelector('[data-slot="status-page"]');
    expect(page).toHaveAttribute('data-art-style', 'hanko-kun');
    expect(page?.querySelector('[data-slot="status-page-texture"]')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    expect(screen.getByText('Error 404')).toHaveAttribute('data-slot', 'status-page-eyebrow');
  });

  it('Given a compact empty state, Then an alternate style never changes its layout', () => {
    render(<StatusPage artStyle="broken-koma" size="compact" title="Nothing here" />);
    const page = document.querySelector('[data-slot="status-page"]');
    expect(page).toHaveAttribute('data-art-style', 'theme-pets');
    expect(page?.querySelector('[data-slot="status-page-texture"]')).toBeNull();
  });

  it('Given no style, Then the page is the centred theme-pets stack without a texture band', () => {
    render(<StatusPage title="Page not found" />);
    const page = document.querySelector('[data-slot="status-page"]');
    expect(page).toHaveAttribute('data-art-style', 'theme-pets');
    expect(page?.querySelector('[data-slot="status-page-texture"]')).toBeNull();
  });
});
