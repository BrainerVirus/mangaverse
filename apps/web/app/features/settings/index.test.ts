// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  fetchAppSettings,
  fetchReaderSettings,
  saveAppSettings,
  writeReaderSettings,
  SETTINGS_NAV_SECTIONS,
} from './index.js';

describe('settings exports', () => {
  it('exports the settings feature surface', () => {
    expect(fetchAppSettings).toBeTypeOf('function');
    expect(saveAppSettings).toBeTypeOf('function');
    expect(fetchReaderSettings).toBeTypeOf('function');
    expect(writeReaderSettings).toBeTypeOf('function');
    expect(SETTINGS_NAV_SECTIONS.length).toBeGreaterThan(0);
  });
});
