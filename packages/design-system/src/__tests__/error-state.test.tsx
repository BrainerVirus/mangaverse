import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ErrorState } from '../components/error-state.js';

describe('ErrorState', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders title correctly', () => {
    render(<ErrorState title="Error Title" message="Error message" />);

    expect(screen.getByText('Error Title')).toBeInTheDocument();
  });

  it('renders message correctly', () => {
    render(<ErrorState title="Error Title" message="Something went wrong" />);

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  });

  it('displays provider name when provided', () => {
    render(<ErrorState title="Error" message="Failed to load" providerName="MangaProvider" />);

    expect(screen.getByText(/MangaProvider/)).toBeInTheDocument();
  });

  it('renders retry button when onRetry is provided', () => {
    render(<ErrorState title="Error" message="Failed to load" onRetry={vi.fn<() => void>()} />);

    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
  });

  it('renders back button when onBack is provided', () => {
    render(<ErrorState title="Error" message="Failed to load" onBack={vi.fn<() => void>()} />);

    expect(screen.getByRole('button', { name: /Go Back/i })).toBeInTheDocument();
  });

  it('calls onRetry when retry button is clicked', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn<() => void>();

    render(<ErrorState title="Error" message="Failed to load" onRetry={onRetry} />);

    await user.click(screen.getByRole('button', { name: /Retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('calls onBack when back button is clicked', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn<() => void>();

    render(<ErrorState title="Error" message="Failed to load" onBack={onBack} />);

    await user.click(screen.getByRole('button', { name: /Go Back/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('shows both buttons when both callbacks are provided', () => {
    render(
      <ErrorState
        title="Error"
        message="Failed to load"
        onRetry={vi.fn<() => void>()}
        onBack={vi.fn<() => void>()}
      />,
    );

    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Go Back/i })).toBeInTheDocument();
  });

  it('draws one panel: the alert owns the border and tint', () => {
    render(<ErrorState title="Error" message="Failed" />);

    expect(document.querySelector('.surface-panel')).toBeNull();
    expect(screen.getByText('Error').closest('[data-alert]')).not.toBeNull();
  });

  it('does not render buttons when callbacks not provided', () => {
    render(<ErrorState title="Error" message="Failed" />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('renders a Copy details action and runs it', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();

    render(
      <ErrorState
        title="Error"
        message="Failed"
        detailsAction={{ label: 'Copy details', onClick }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Copy details' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('announces Copied without colour or motion', () => {
    render(
      <ErrorState
        title="Error"
        message="Failed"
        detailsAction={{ label: 'Copy details', onClick: () => {}, status: 'copied' }}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Copied');
  });

  it('shows the redacted line when the copy fails', () => {
    render(
      <ErrorState
        title="Error"
        message="Failed"
        detailsAction={{
          label: 'Copy details',
          onClick: () => {},
          status: 'failed',
          fallbackText: 'Cause: dns · Code: provider-unavailable',
        }}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Couldn’t copy');
    expect(screen.getByText('Cause: dns · Code: provider-unavailable')).toBeInTheDocument();
  });

  it('renders caller-supplied labels in place of the English defaults', () => {
    render(
      <ErrorState
        title="Error"
        message="Failed"
        onRetry={vi.fn<() => void>()}
        onBack={vi.fn<() => void>()}
        detailsAction={{ label: 'Copiar detalles', onClick: vi.fn<() => void>(), status: 'failed' }}
        labels={{ back: 'Volver', retry: 'Reintentar', copyFailed: 'No se pudo copiar' }}
      />,
    );

    expect(screen.getByRole('button', { name: 'Volver' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('No se pudo copiar');
    expect(screen.queryByText('Retry')).not.toBeInTheDocument();
    expect(screen.queryByText('Go Back')).not.toBeInTheDocument();
  });
});
