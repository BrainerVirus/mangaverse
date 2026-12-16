import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type * as DesignSystem from '@app/design-system';

const { notifyFailure } = vi.hoisted(() => ({
  notifyFailure: vi.fn<(input: unknown) => void>(),
}));

vi.mock('@app/design-system', async (importOriginal) => ({
  ...(await importOriginal<typeof DesignSystem>()),
  notify: { failure: notifyFailure },
}));

import { activateLocale } from '@/i18n/runtime';
import { ProviderFailureDetailsSheet } from '@/components/ProviderFailureDetailsSheet';
import { closeProviderFailureDetails } from '../provider-failure-details.js';
import { reportBackgroundProviderFailure } from '../provider-failure-report.js';
import {
  resetProviderFailureToastThrottle,
  resetProviderReachability,
} from '../provider-reachability.js';

interface Toast {
  readonly message: string;
  readonly action: { readonly label: string; readonly onClick: () => void };
}

function report(): Toast {
  reportBackgroundProviderFailure({
    providerId: 'provider-a',
    providerName: 'Proveedor A',
    error: Object.assign(new Error('Internal stack at https://secret.example/token'), {
      status: 503,
    }),
    now: 1_000,
  });
  return notifyFailure.mock.calls.at(-1)?.[0] as Toast;
}

beforeEach(() => {
  notifyFailure.mockReset();
  resetProviderReachability();
  resetProviderFailureToastThrottle();
});

afterEach(async () => {
  act(() => closeProviderFailureDetails());
  cleanup();
  await activateLocale('en');
});

it('Given Spanish, Then the background failure toast, its Details action and sheet are Spanish', async () => {
  await activateLocale('es');
  const toast = report();

  expect(toast.message).toBe('No se puede conectar con Proveedor A. La fuente tuvo un problema.');
  expect(toast.message).not.toContain('unreachable');
  expect(toast.message).not.toContain('secret');
  expect(toast.action.label).toBe('Detalles');

  render(<ProviderFailureDetailsSheet />);
  act(() => toast.action.onClick());

  expect(await screen.findByRole('dialog', { name: 'Proveedor inaccesible' })).toBeInTheDocument();
  expect(screen.getByText('No se pudo conectar con Proveedor A.')).toBeInTheDocument();
  expect(screen.getByText('La fuente tuvo un problema.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Copiar' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
});

it('Given English, Then the sheet copy is unchanged', async () => {
  const toast = report();
  render(<ProviderFailureDetailsSheet />);
  act(() => toast.action.onClick());

  expect(await screen.findByRole('dialog', { name: 'Provider unreachable' })).toBeInTheDocument();
  expect(screen.getByText('Proveedor A could not be reached.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
});
