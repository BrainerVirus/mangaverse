/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { i18n } from '@/i18n/runtime';
import { localizeSettingsNav } from '../nav-sections.js';
import { SettingsIndexPage } from './SettingsIndexPage.js';

const SETTINGS_NAV_SECTIONS = localizeSettingsNav((descriptor) => i18n._(descriptor), {
  desktop: true,
});

describe('SettingsIndexPage', () => {
  // The shell owns the main landmark, so the page is a named section.
  it('renders a named section instead of a second main landmark', () => {
    const { container } = render(<SettingsIndexPage sections={[]} onNavigate={() => {}} />);

    expect(container.querySelector('main')).toBeNull();
    expect(screen.getByRole('region', { name: 'Settings' })).toBeInTheDocument();
  });

  it('groups each section into a NavList of summary rows', () => {
    render(<SettingsIndexPage sections={SETTINGS_NAV_SECTIONS} onNavigate={() => {}} />);

    expect(screen.getAllByRole('list')).toHaveLength(SETTINGS_NAV_SECTIONS.length);
    for (const section of SETTINGS_NAV_SECTIONS) {
      const group = screen.getByRole('region', { name: section.title });
      expect(within(group).getAllByRole('button')).toHaveLength(section.items.length);
    }
    for (const list of screen.getAllByRole('list')) {
      expect(list.querySelectorAll('li > button svg').length).toBeGreaterThanOrEqual(2);
    }
  });

  it('says the answer in force, and nothing for a row that only leads somewhere', () => {
    const [general] = SETTINGS_NAV_SECTIONS;
    const [app, reader] = general!.items;
    const sections = [{ title: 'General', items: [{ ...app!, value: 'English' }, reader!] }];
    const { rerender } = render(<SettingsIndexPage sections={sections} onNavigate={() => {}} />);

    expect(screen.getByRole('button', { name: 'App, English' })).toHaveTextContent('English');
    expect(screen.getByRole('button', { name: 'Reader' })).toBeVisible();

    // Beside an open page the index is names; its accessible name keeps the answer.
    rerender(<SettingsIndexPage sections={sections} detail={<p>Page</p>} onNavigate={() => {}} />);
    expect(screen.getByRole('button', { name: 'App, English' })).not.toHaveTextContent('English');
  });

  it('navigates to the exact route of the clicked row', async () => {
    const onNavigate = vi.fn<(to: string) => void>();
    render(<SettingsIndexPage sections={SETTINGS_NAV_SECTIONS} onNavigate={onNavigate} />);

    await userEvent.setup().click(screen.getByRole('button', { name: /Backup & restore/ }));

    expect(onNavigate).toHaveBeenCalledWith('/backup');
  });
});
