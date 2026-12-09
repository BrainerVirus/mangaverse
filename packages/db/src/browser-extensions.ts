// Narrow browser entry for the extension install table.
//
// `@app/db/browser` re-exports every routed procedure, so importing one
// repository function from it pulls the whole database surface (and Drizzle)
// into the web entry chunk. The shell only needs these two at startup.
import { route } from './data-host-handle.js';
import {
  listInstalledExtensions as listInstalledExtensionsRepository,
  upsertInstalledExtension as upsertInstalledExtensionRepository,
} from './repositories/extensions.js';

export const listInstalledExtensions = route(
  'listInstalledExtensions',
  listInstalledExtensionsRepository,
);
export const upsertInstalledExtension = route(
  'upsertInstalledExtension',
  upsertInstalledExtensionRepository,
);
