/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { toProviderId, toProviderMangaId, toProviderMappingId } from '@app/shared';
import { MangaProviderSwitcher } from './MangaProviderSwitcher.js';
import {
  markProviderReachable,
  markProviderUnreachable,
  resetProviderReachability,
} from '../../../lib/provider-reachability.js';

const MAP_A = toProviderMappingId('map-a');
const MAP_B = toProviderMappingId('map-b');

const mappings = [
  {
    id: MAP_A,
    providerId: toProviderId('prov-a'),
    providerMangaId: toProviderMangaId('remote-a'),
  },
  {
    id: MAP_B,
    providerId: toProviderId('prov-b'),
    providerMangaId: toProviderMangaId('remote-b'),
  },
];

describe('MangaProviderSwitcher', () => {
  beforeEach(() => {
    resetProviderReachability();
  });

  it('Given several providers, Then the group is one outlined surface and its rows carry no box of their own', () => {
    render(
      <MangaProviderSwitcher
        mappings={mappings}
        defaultMappingId={MAP_A}
        activeMappingId={MAP_A}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
      />,
    );

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    // A bordered tile per provider put a box inside a box; the rows are separated by a hairline
    // inside the one surface that wraps the list.
    for (const row of rows) {
      expect(row.className).not.toMatch(/(^| )(border|bg-|rounded)/);
    }
    expect(rows[0]!.parentElement!.parentElement).toHaveClass('border', 'border-border');
  });

  it('shows every mapping with default, chapter source and viewing indicators', () => {
    render(
      <MangaProviderSwitcher
        mappings={mappings}
        defaultMappingId={MAP_A}
        preferredMappingId={MAP_B}
        activeMappingId={MAP_A}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
        onSelectMapping={() => {}}
        onSetDefault={() => {}}
        onSetPreferred={() => {}}
      />,
    );

    expect(screen.getByText('Provider A')).toBeInTheDocument();
    expect(screen.getByText('Provider B')).toBeInTheDocument();
    expect(screen.getByText(/remote-a/)).toBeInTheDocument();
    expect(screen.getByText(/remote-b/)).toBeInTheDocument();
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(screen.getByText('Chapter source')).toBeInTheDocument();
    expect(screen.getByText('Viewing')).toBeInTheDocument();
  });

  it('switches the viewed mapping, default provider and chapter source', () => {
    const onSelectMapping = vi.fn<(mappingId: typeof MAP_B) => void>();
    const onSetDefault = vi.fn<(mappingId: typeof MAP_B) => void>();
    const onSetPreferred = vi.fn<(mappingId: typeof MAP_B) => void>();

    render(
      <MangaProviderSwitcher
        mappings={mappings}
        defaultMappingId={MAP_A}
        activeMappingId={MAP_A}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
        onSelectMapping={onSelectMapping}
        onSetDefault={onSetDefault}
        onSetPreferred={onSetPreferred}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'View chapters' })[0]!);
    expect(onSelectMapping).toHaveBeenCalledWith(MAP_B);

    fireEvent.click(screen.getAllByRole('button', { name: 'Set default' })[0]!);
    expect(onSetDefault).toHaveBeenCalledWith(MAP_B);

    fireEvent.click(screen.getAllByRole('button', { name: 'Use for chapters' })[1]!);
    expect(onSetPreferred).toHaveBeenCalledWith(MAP_B);
  });

  it('keeps the selection and adds no inline error when a switch fails, so its toast is the only surface', async () => {
    const onSelectMapping = vi.fn<() => Promise<void>>(async () => {
      throw new Error('INTERNAL_SECRET at handle.run');
    });

    render(
      <MangaProviderSwitcher
        mappings={mappings}
        defaultMappingId={MAP_A}
        activeMappingId={MAP_A}
        onSelectMapping={onSelectMapping}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'View chapters' })[0]!);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(onSelectMapping).toHaveBeenCalledWith(MAP_B);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/INTERNAL_SECRET|Could not/)).toBeNull();
    expect(screen.getByText('Viewing')).toBeInTheDocument();
  });

  it('renders an empty state when no provider is attached', () => {
    render(
      <MangaProviderSwitcher mappings={[]} defaultMappingId={MAP_A} activeMappingId={MAP_A} />,
    );

    expect(screen.getByText('No provider source is attached to this title.')).toBeInTheDocument();
  });

  it('Given a provider marked unreachable, Then its row shows a badge with the cause and clears live', () => {
    markProviderUnreachable({
      providerId: 'prov-a',
      cause: 'dns',
      message: "Can't reach the source. Your network or DNS may be blocking it.",
      details: 'Cause: dns · Code: provider-unavailable',
    });

    render(
      <MangaProviderSwitcher
        mappings={mappings}
        defaultMappingId={MAP_A}
        activeMappingId={MAP_A}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
      />,
    );

    expect(screen.getByText('Unreachable')).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: 'Provider A unreachable: network or DNS' }),
    ).toBeInTheDocument();
    // The other provider stays badge-free.
    expect(screen.getAllByText('Unreachable')).toHaveLength(1);

    act(() => markProviderReachable('prov-a'));

    expect(screen.queryByText('Unreachable')).toBeNull();
    resetProviderReachability();
  });

  it('Given an unregistered provider, Then its row names it readably and labels the source id', () => {
    render(
      <MangaProviderSwitcher
        mappings={[
          {
            id: MAP_A,
            providerId: toProviderId('my-local-source'),
            providerMangaId: toProviderMangaId('dc332d04-d3b0-413c-a767-70f5e451b031'),
          },
        ]}
        defaultMappingId={MAP_A}
        activeMappingId={MAP_A}
      />,
    );

    const row = screen.getByRole('listitem');
    expect(row).toHaveTextContent('My Local Source');
    expect(row).not.toHaveTextContent('my-local-source');
    expect(row).toHaveTextContent('Source ID');
    expect(screen.getByText('dc332d04-d3b0-413c-a767-70f5e451b031')).toHaveClass('truncate');
  });
});
