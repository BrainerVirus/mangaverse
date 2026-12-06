// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { upsertReaderSettings } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { getDefaultReaderSettings } from '@app/shared';

import { fetchReaderSettings } from './fetch-reader-settings.js';

describe('fetchReaderSettings', () => {
  it('returns defaults when nothing is stored', async () => {
    const { db } = await createSqlJsHarness();
    const page = await fetchReaderSettings(db);
    expect(page.settings).toEqual(getDefaultReaderSettings());
  });

  it('loads persisted settings', async () => {
    const { db } = await createSqlJsHarness();
    const custom = {
      ...getDefaultReaderSettings(),
      readingMode: 'rtl' as const,
      preloadAhead: 4,
    };

    await upsertReaderSettings(db, custom);
    const page = await fetchReaderSettings(db);
    expect(page.settings).toEqual(custom);
  });
});
