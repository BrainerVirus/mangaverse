import { describe, it, expect, beforeEach } from 'vitest';
import { useCommandPaletteStore } from '../useCommandPaletteStore';

describe('useCommandPaletteStore', () => {
  beforeEach(() => {
    useCommandPaletteStore.setState({
      isOpen: false,
      query: '',
    });
  });

  describe('initial state', () => {
    it('has correct initial values', () => {
      const state = useCommandPaletteStore.getState();
      expect(state.isOpen).toBe(false);
      expect(state.query).toBe('');
    });
  });

  describe('open', () => {
    it('sets isOpen to true', () => {
      useCommandPaletteStore.getState().open();
      expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    });
  });

  describe('close', () => {
    it('sets isOpen to false', () => {
      useCommandPaletteStore.setState({ isOpen: true });
      useCommandPaletteStore.getState().close();
      expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    });

    it('resets query to empty string', () => {
      useCommandPaletteStore.setState({ query: 'some search' });
      useCommandPaletteStore.getState().close();
      expect(useCommandPaletteStore.getState().query).toBe('');
    });
  });

  describe('toggle', () => {
    it('toggles isOpen from false to true', () => {
      useCommandPaletteStore.getState().toggle();
      expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    });

    it('toggles isOpen from true to false', () => {
      useCommandPaletteStore.setState({ isOpen: true });
      useCommandPaletteStore.getState().toggle();
      expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    });
  });

  describe('setQuery', () => {
    it('sets query to provided value', () => {
      useCommandPaletteStore.getState().setQuery('library');
      expect(useCommandPaletteStore.getState().query).toBe('library');
    });

    it('can set empty query', () => {
      useCommandPaletteStore.setState({ query: 'some text' });
      useCommandPaletteStore.getState().setQuery('');
      expect(useCommandPaletteStore.getState().query).toBe('');
    });
  });
});
