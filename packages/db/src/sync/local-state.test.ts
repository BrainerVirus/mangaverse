import { describe, expect, it } from 'vitest';
import { encodeHlc, parseHlc } from '@app/shared';
import { createDrizzleFromSqlJs } from '../client.js';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { nextHlc, readSyncState, writeSyncState } from './local-state.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const LOCAL = 1_000_000_000;
const HOUR = 3_600_000;

describe('nextHlc server calibration (FU6)', () => {
  it('uses the persisted server offset so a behind clock edits near server time', async () => {
    const harness = await createSqlJsHarness();
    writeSyncState(
      harness.db,
      ACCOUNT,
      { clock: encodeHlc(LOCAL + HOUR, 0), serverOffsetMs: HOUR, serverTimeMs: LOCAL + HOUR },
      LOCAL,
    );

    const { hlc } = nextHlc(harness.db, ACCOUNT, LOCAL + 1_000);
    // local now + one hour offset; past the adopted clock, so the wall and counter reset.
    expect(parseHlc(hlc)).toEqual({ wallMs: LOCAL + HOUR + 1_000, counter: 0 });
  });

  it('stays monotonic when the calibrated clock is still behind the last HLC', async () => {
    const harness = await createSqlJsHarness();
    writeSyncState(
      harness.db,
      ACCOUNT,
      { clock: encodeHlc(LOCAL + HOUR, 4), serverOffsetMs: 1, serverTimeMs: LOCAL },
      LOCAL,
    );

    const { hlc } = nextHlc(harness.db, ACCOUNT, LOCAL);
    expect(parseHlc(hlc)).toEqual({ wallMs: LOCAL + HOUR, counter: 5 });
  });

  it('keeps the offset across a restart (reopen the database)', async () => {
    const harness = await createSqlJsHarness();
    writeSyncState(
      harness.db,
      ACCOUNT,
      { clock: encodeHlc(LOCAL + HOUR, 0), serverOffsetMs: HOUR, serverTimeMs: LOCAL + HOUR },
      LOCAL,
    );

    // Simulate a process restart: export the bytes and open a fresh Drizzle handle.
    const reopenedRaw = new harness.sqlModule.Database(harness.raw.export());
    const reopened = createDrizzleFromSqlJs(reopenedRaw);

    expect(readSyncState(reopened, ACCOUNT).serverOffsetMs).toBe(HOUR);
    const { hlc } = nextHlc(reopened, ACCOUNT, LOCAL + 2_000);
    expect(parseHlc(hlc)?.wallMs).toBe(LOCAL + HOUR + 2_000);
  });

  it('ignores a missing or malformed offset', async () => {
    const harness = await createSqlJsHarness();
    writeSyncState(harness.db, ACCOUNT, { clock: encodeHlc(LOCAL, 0) }, LOCAL);
    expect(parseHlc(nextHlc(harness.db, ACCOUNT, LOCAL + 500).hlc)?.wallMs).toBe(LOCAL + 500);
  });
});
