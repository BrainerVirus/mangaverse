import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';

import { currentAppChannel } from './app-channel.js';

/** The store replaces the Extensions page on nightly only, until it is proven there. */
export const isStoreOn = (): boolean => currentAppChannel() === 'nightly';

/** What the place at `/extensions` is called. */
export const sourcesPlaceName = (): MessageDescriptor =>
  isStoreOn()
    ? msg({ id: 'store.title', message: 'Store' })
    : msg({ id: 'settings.nav.extensions', message: 'Extensions' });

/** A button that leads there from a screen with nothing to show. */
export const sourcesPlaceAction = (): MessageDescriptor =>
  isStoreOn()
    ? msg({ id: 'store.open', message: 'Open the store' })
    : msg({ id: 'discover.browseProviders', message: 'Browse providers' });
