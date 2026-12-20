import { msg } from '@lingui/core/macro';
import { notify } from '@app/design-system';
import { createAppPlatformAdapter } from '@app/platform';
import type { ClearanceHelperSettings } from '@app/shared';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { i18n } from '@/i18n/runtime';
import { fetchAppSettings } from './fetch-app-settings.js';

export const CLEARANCE_HELPER_APPLY_FAILED = msg({
  id: 'clearanceHelper.applyFailed',
  message: `Could not apply the saved clearance helper setting.`,
});

export const CLEARANCE_HELPER_LOAD_FAILED = msg({
  id: 'clearanceHelper.loadFailed',
  message: `Could not read the saved clearance helper setting.`,
});

export function desktopClearanceHelper() {
  return createAppPlatformAdapter().clearanceHelper;
}

export async function applyDesktopClearanceHelper(
  settings: ClearanceHelperSettings,
): Promise<void> {
  const helper = desktopClearanceHelper();
  if (helper === undefined) return;
  const result = await helper.setConfig(settings);
  if (!result.ok) {
    notify.failure({
      key: 'desktop-clearance-helper.apply',
      message: i18n._(CLEARANCE_HELPER_APPLY_FAILED),
    });
  }
}

export async function loadDesktopClearanceHelper(db: LocalDataHandle): Promise<void> {
  if (desktopClearanceHelper() === undefined) return;
  await fetchAppSettings(db).then(
    ({ settings }) =>
      applyDesktopClearanceHelper({ clearanceHelperUrl: settings.clearanceHelperUrl }),
    () =>
      notify.failure({
        key: 'desktop-clearance-helper.load',
        message: i18n._(CLEARANCE_HELPER_LOAD_FAILED),
      }),
  );
}
