import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { Kbd } from '../components/ui/kbd.js';
import {
  ariaKeyShortcut,
  detectApplePlatform,
  formatShortcut,
  speakShortcut,
} from '../lib/keyboard-shortcut.js';

function stubPlatform(platform: string): void {
  vi.spyOn(globalThis.navigator, 'platform', 'get').mockReturnValue(platform);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('shortcut formatting', () => {
  it('Given mod+shift+k, When formatted for Apple, Then it uses glyphs in Apple order with no separator', () => {
    expect(formatShortcut('mod+shift+k', true)).toBe('⇧⌘K');
    expect(formatShortcut('shift+alt+ctrl+mod+p', true)).toBe('⌃⌥⇧⌘P');
  });

  it('Given mod+shift+k, When formatted elsewhere, Then mod is Ctrl and keys join with +', () => {
    expect(formatShortcut('mod+shift+k', false)).toBe('Ctrl+Shift+K');
    expect(formatShortcut('alt+enter', false)).toBe('Alt+Enter');
  });

  it('Given named keys, When formatted, Then each platform gets its own label', () => {
    expect(formatShortcut('mod+backspace', true)).toBe('⌘⌫');
    expect(formatShortcut('mod+backspace', false)).toBe('Ctrl+Backspace');
    expect(formatShortcut('escape', true)).toBe('Esc');
    expect(formatShortcut('mod++', false)).toBe('Ctrl++');
  });

  it('Given an Apple shortcut, When spoken, Then the glyphs are spelled out', () => {
    expect(speakShortcut('mod+shift+k', true)).toBe('Shift Command K');
    expect(speakShortcut('mod+shift+k', false)).toBe('Ctrl+Shift+K');
  });

  it('Given a shortcut, When given to aria-keyshortcuts, Then it uses the KeyboardEvent key names', () => {
    expect(ariaKeyShortcut('mod+shift+k', true)).toBe('Shift+Meta+K');
    expect(ariaKeyShortcut('mod+shift+k', false)).toBe('Control+Shift+K');
    expect(ariaKeyShortcut('mod+enter', false)).toBe('Control+Enter');
  });

  it('Given a navigator, When the platform is a Mac, iPhone or iPad, Then it is Apple', () => {
    expect(detectApplePlatform({ platform: 'MacIntel' } as Navigator)).toBe(true);
    expect(detectApplePlatform({ platform: 'iPhone' } as Navigator)).toBe(true);
    expect(detectApplePlatform({ platform: 'Win32' } as Navigator)).toBe(false);
    expect(detectApplePlatform({ platform: 'Linux x86_64' } as Navigator)).toBe(false);
    expect(detectApplePlatform(undefined)).toBe(false);
  });
});

describe('Kbd', () => {
  it('Given a literal label, When rendered, Then it is a kbd with the token classes', () => {
    render(<Kbd>Esc</Kbd>);
    const kbd = screen.getByText('Esc');
    expect(kbd.tagName).toBe('KBD');
    expect(kbd).toHaveClass(
      'rounded-control-sm',
      'border-edge',
      'bg-surface',
      'type-micro',
      'px-1.5',
      'tabular-nums',
    );
  });

  it('Given the stage tone, When rendered, Then it paints in stage ink on a glass plate', () => {
    render(<Kbd tone="stage">?</Kbd>);
    const kbd = screen.getByText('?');
    expect(kbd).toHaveClass(
      'border-glass-edge',
      'bg-glass-plate',
      'text-stage-foreground',
      'rounded-control-sm',
      'tabular-nums',
    );
    expect(kbd).not.toHaveClass('bg-surface');
  });

  it('Given keys on a Mac, When rendered, Then it shows the glyphs and reads the words', () => {
    stubPlatform('MacIntel');
    const { container } = render(<Kbd keys="mod+k" />);
    const kbd = container.querySelector('kbd');
    expect(kbd).not.toBeNull();
    expect(screen.getByText('⌘K')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('Command K')).toHaveClass('sr-only');
  });

  it('Given keys on Windows, When rendered, Then it shows Ctrl', () => {
    stubPlatform('Win32');
    render(<Kbd keys="mod+k" />);
    expect(screen.getByText('Ctrl+K', { selector: '[aria-hidden]' })).toBeInTheDocument();
  });

  it('Given no DOM platform on the server, When rendered to a string, Then it renders the Ctrl label', () => {
    const html = renderToString(<Kbd keys="mod+k" />);
    expect(html).toContain('Ctrl+K');
  });
});
