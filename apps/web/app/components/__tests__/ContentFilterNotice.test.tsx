import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { activateLocale } from '../../i18n/runtime.js';
import { ContentFilterNotice } from '../ContentFilterNotice.js';

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  document.querySelector('#filter-rule')?.remove();
  document.querySelector('[data-onboarding-shell]')?.remove();
  await activateLocale('en');
});

it('stays out of onboarding and leaves no probe behind', () => {
  vi.useFakeTimers();
  const onboarding = document.createElement('div');
  onboarding.dataset.onboardingShell = '';
  document.body.append(onboarding);
  render(<ContentFilterNotice />, { container: onboarding });
  vi.runAllTimers();
  expect(screen.queryByRole('status')).toBeNull();
  expect(document.querySelector('.ad-slot')).toBeNull();
});

it('given a cosmetic filter, offers localized recovery and stays dismissed across shell remounts', async () => {
  expect(renderToString(<ContentFilterNotice />)).toBe('');
  vi.useFakeTimers();
  const style = document.createElement('style');
  style.id = 'filter-rule';
  style.textContent = '.ad-slot { display: none !important; }';
  document.head.append(style);
  const view = render(<ContentFilterNotice />);
  expect(screen.queryByRole('status')).toBeNull();
  act(() => {
    vi.runOnlyPendingTimers();
  });
  expect(screen.getByRole('status').textContent).toContain('MangaVerse shows no ads');
  expect(document.querySelector('.ad-slot')).toBeNull();
  await act(() => activateLocale('es'));
  expect(screen.getByRole('status').textContent).toContain('MangaVerse no muestra anuncios');
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }));
  expect(screen.queryByRole('status')).toBeNull();
  view.unmount();
  render(<ContentFilterNotice />);
  expect(document.querySelector('.ad-slot')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
});
