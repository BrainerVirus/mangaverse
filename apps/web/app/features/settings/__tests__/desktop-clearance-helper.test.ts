import { beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type AppResult } from '@app/shared';
import type { PlatformClearanceHelper } from '@app/platform';

const mocks = vi.hoisted(() => ({
  helper: undefined as
    | {
        setConfig: ReturnType<typeof vi.fn<PlatformClearanceHelper['setConfig']>>;
      }
    | undefined,
  fetchAppSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  notifyFailure: vi.fn<(input: { key: string; message: string }) => void>(),
}));

vi.mock('@app/platform', () => ({
  createAppPlatformAdapter: () => ({ clearanceHelper: mocks.helper }),
}));

vi.mock('@app/design-system', () => ({
  notify: { failure: mocks.notifyFailure },
}));

vi.mock('../fetch-app-settings.js', () => ({
  fetchAppSettings: mocks.fetchAppSettings,
}));

import {
  applyDesktopClearanceHelper,
  CLEARANCE_HELPER_APPLY_FAILED,
  CLEARANCE_HELPER_LOAD_FAILED,
  loadDesktopClearanceHelper,
} from '../desktop-clearance-helper.js';
import { i18n } from '@/i18n/runtime';

const db = {} as never;
const SETTINGS = { clearanceHelperUrl: 'http://127.0.0.1:8191' } as const;

function installHelper() {
  const helper = {
    setConfig: vi.fn<PlatformClearanceHelper['setConfig']>(async () => ok(undefined)),
  };
  mocks.helper = helper;
  return helper;
}

beforeEach(() => {
  mocks.helper = undefined;
  mocks.fetchAppSettings.mockReset();
  mocks.notifyFailure.mockReset();
});

describe('applyDesktopClearanceHelper', () => {
  it('Given web or old preload has no helper capability, Then it resolves silently', async () => {
    await expect(applyDesktopClearanceHelper(SETTINGS)).resolves.toBeUndefined();
    expect(mocks.notifyFailure).not.toHaveBeenCalled();
  });

  it('Given the desktop helper accepts config, Then it forwards the normalized setting', async () => {
    const helper = installHelper();
    await applyDesktopClearanceHelper(SETTINGS);
    expect(helper.setConfig).toHaveBeenCalledWith(SETTINGS);
    expect(mocks.notifyFailure).not.toHaveBeenCalled();
  });

  it('Given main rejects the helper config, Then a failure notice is shown', async () => {
    const helper = installHelper();
    helper.setConfig.mockResolvedValue(
      err({ code: 'platform.invalid-url', message: 'invalid helper setting' }) as AppResult<void>,
    );
    await applyDesktopClearanceHelper(SETTINGS);
    expect(mocks.notifyFailure).toHaveBeenCalledWith({
      key: 'desktop-clearance-helper.apply',
      message: i18n._(CLEARANCE_HELPER_APPLY_FAILED),
    });
  });
});

describe('loadDesktopClearanceHelper', () => {
  it('Given no desktop helper capability, Then saved settings are not read', async () => {
    await loadDesktopClearanceHelper(db);
    expect(mocks.fetchAppSettings).not.toHaveBeenCalled();
  });

  it('Given saved settings, Then the helper URL is applied on hydration', async () => {
    const helper = installHelper();
    mocks.fetchAppSettings.mockResolvedValue({ settings: SETTINGS });
    await loadDesktopClearanceHelper(db);
    expect(mocks.fetchAppSettings).toHaveBeenCalledWith(db);
    expect(helper.setConfig).toHaveBeenCalledWith(SETTINGS);
    expect(mocks.notifyFailure).not.toHaveBeenCalled();
  });

  it('Given the settings read fails, Then a failure notice replaces the apply', async () => {
    const helper = installHelper();
    mocks.fetchAppSettings.mockRejectedValue(new Error('db closed'));
    await loadDesktopClearanceHelper(db);
    expect(helper.setConfig).not.toHaveBeenCalled();
    expect(mocks.notifyFailure).toHaveBeenCalledWith({
      key: 'desktop-clearance-helper.load',
      message: i18n._(CLEARANCE_HELPER_LOAD_FAILED),
    });
  });
});
