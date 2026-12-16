import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { formatters } from '@/i18n/formatters';
import { i18n as runtimeI18n } from '@/i18n/runtime';
import type { PlatformUpdateState } from '@app/platform';

export interface UpdateDescription {
  readonly title: string;
  readonly detail: string;
}

/** The nightly builds carry a `-nightly` prerelease tag; everything else is a stable release. */
export function updateChannel(version: string, i18n: I18n = runtimeI18n): string {
  return version.includes('-nightly')
    ? i18n._(msg({ id: 'updates.channel.nightly', message: 'Nightly' }))
    : i18n._(msg({ id: 'updates.channel.stable', message: 'Stable' }));
}

export function formatLastChecked(iso: string | null, i18n: I18n = runtimeI18n): string {
  if (iso === null) {
    return i18n._(msg({ id: 'updates.lastChecked.never', message: 'Not checked yet' }));
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return i18n._(msg({ id: 'updates.lastChecked.never', message: 'Not checked yet' }));
  }
  return formatters().timestamp.format(date);
}

/** One plain sentence for the state, plus the detail that changes often (kept out of the live region). */
export function describeUpdate(
  state: PlatformUpdateState,
  i18n: I18n = runtimeI18n,
): UpdateDescription {
  if (!state.enabled) {
    return {
      title: i18n._(
        msg({ id: 'updates.state.disabled.title', message: 'Updates are off in this build' }),
      ),
      detail: i18n._(
        msg({
          id: 'updates.state.disabled.detail',
          message: 'Development and unpackaged builds do not update themselves.',
        }),
      ),
    };
  }
  const phase = state.phase;
  switch (phase.kind) {
    case 'idle':
      return state.lastCheckedAt === null
        ? {
            title: i18n._(
              msg({ id: 'updates.state.idle.title', message: 'No update checked yet' }),
            ),
            detail: i18n._(
              msg({
                id: 'updates.state.idle.detail',
                message: 'The app checks for updates on its own.',
              }),
            ),
          }
        : {
            title: i18n._(
              msg({ id: 'updates.state.upToDate.title', message: 'You are up to date' }),
            ),
            detail: i18n._(
              msg({
                id: 'updates.state.upToDate.detail',
                message: `Version ${state.currentVersion}.`,
              }),
            ),
          };
    case 'checking':
      return {
        title: i18n._(
          msg({ id: 'updates.state.checking.title', message: 'Checking for updates…' }),
        ),
        detail: i18n._(
          msg({ id: 'updates.state.checking.detail', message: 'This usually takes a moment.' }),
        ),
      };
    case 'downloading':
      return {
        title: i18n._(
          msg({ id: 'updates.state.downloading.title', message: `Downloading ${phase.version}` }),
        ),
        detail: i18n._(
          msg({
            id: 'updates.state.downloading.detail',
            message: `${phase.percent}% — it installs only when you choose to restart.`,
          }),
        ),
      };
    case 'ready':
      return {
        title: i18n._(
          msg({
            id: 'updates.state.ready.title',
            message: `${phase.version} is ready to install`,
          }),
        ),
        detail: i18n._(
          msg({
            id: 'updates.state.ready.detail',
            message: 'Restart to finish. Your reading progress is already saved.',
          }),
        ),
      };
    case 'installing':
      return phase.queued
        ? {
            title: i18n._(
              msg({
                id: 'updates.state.queued.title',
                message: `Restart queued for ${phase.version}`,
              }),
            ),
            detail: i18n._(
              msg({
                id: 'updates.state.queued.detail',
                message: 'MangaVerse will restart when you finish reading.',
              }),
            ),
          }
        : {
            title: i18n._(
              msg({
                id: 'updates.state.restarting.title',
                message: `Restarting to install ${phase.version}`,
              }),
            ),
            detail: i18n._(
              msg({ id: 'updates.state.restarting.detail', message: 'The app will reopen.' }),
            ),
          };
    case 'error':
      return {
        title: i18n._(
          msg({ id: 'updates.state.error.title', message: 'The update did not finish' }),
        ),
        detail: phase.message,
      };
  }
}

type TitleBarUpdateKind = 'downloading' | 'ready' | 'queued' | 'restarting';

export interface TitleBarUpdate {
  readonly kind: TitleBarUpdateKind;
  /** The short visible text: the percent while downloading, else the action. */
  readonly label: string;
  /** The accessible name; it repeats the visible label and says what a click does. */
  readonly name: string;
  /** What a click does: open the settings page, install now, or nothing (a restart is under way). */
  readonly click: 'settings' | 'install' | 'none';
  /** 0-100 while a release downloads, else `null`. */
  readonly percent: number | null;
}

/**
 * The title bar's Update pill: shown only while a release downloads, waits for a restart or
 * installs. A download shows just its percent (the ring and the name carry the rest). The name
 * says what a click does: a download opens the settings page, a ready release installs at once
 * (main queues the restart while a chapter is open), and a restart under way takes no click.
 */
export function titleBarUpdate(
  state: PlatformUpdateState | null,
  i18n: I18n = runtimeI18n,
): TitleBarUpdate | null {
  if (state === null) return null;
  const phase = state.phase;
  switch (phase.kind) {
    case 'downloading': {
      const label = `${phase.percent}%`;
      return {
        kind: 'downloading',
        label,
        name: i18n._(
          msg({
            id: 'updates.titleBar.downloading',
            message: `Downloading update ${phase.version}, ${label}: open update settings`,
          }),
        ),
        click: 'settings',
        percent: phase.percent,
      };
    }
    case 'ready': {
      const label = i18n._(
        msg({ id: 'updates.titleBar.restartToUpdate', message: 'Restart to update' }),
      );
      return {
        kind: 'ready',
        label,
        name: i18n._(
          msg({
            id: 'updates.titleBar.ready',
            message: `Restart to update: install MangaVerse ${phase.version} now`,
          }),
        ),
        click: 'install',
        percent: null,
      };
    }
    case 'installing': {
      const label = updateAction(state, i18n).label;
      return {
        kind: phase.queued ? 'queued' : 'restarting',
        label,
        name: phase.queued
          ? i18n._(
              msg({
                id: 'updates.titleBar.queued',
                message: `${label}: MangaVerse ${phase.version} installs when you finish reading`,
              }),
            )
          : i18n._(
              msg({
                id: 'updates.titleBar.restarting',
                message: `${label}: installing MangaVerse ${phase.version}`,
              }),
            ),
        click: 'none',
        percent: null,
      };
    }
    default:
      return null;
  }
}

export type UpdateActionKind = 'check' | 'install' | 'busy' | 'off';

/**
 * The page's one action button. `busy` is announced as disabled but stays focusable, so a keyboard
 * user who just pressed it keeps their place while the check or download runs.
 */
export function updateAction(
  state: PlatformUpdateState,
  i18n: I18n = runtimeI18n,
): {
  readonly label: string;
  readonly kind: UpdateActionKind;
} {
  const check = () => i18n._(msg({ id: 'library.updates.check', message: 'Check for updates' }));
  if (!state.enabled) return { label: check(), kind: 'off' };
  const phase = state.phase;
  switch (phase.kind) {
    case 'idle':
    case 'error':
      return { label: check(), kind: 'check' };
    case 'checking':
      return {
        label: i18n._(msg({ id: 'checkConnection.checking', message: 'Checking…' })),
        kind: 'busy',
      };
    case 'downloading':
      return {
        label: i18n._(msg({ id: 'updates.action.downloading', message: 'Downloading…' })),
        kind: 'busy',
      };
    case 'ready':
      return {
        label: i18n._(
          msg({ id: 'updates.action.restartAndInstall', message: 'Restart and install' }),
        ),
        kind: 'install',
      };
    case 'installing':
      return {
        label: phase.queued
          ? i18n._(msg({ id: 'updates.action.restartQueued', message: 'Restart queued' }))
          : i18n._(msg({ id: 'updates.action.restarting', message: 'Restarting…' })),
        kind: 'busy',
      };
  }
}
