// Narrow browser entry for the extension install table: the only two procedures the shell needs
// at startup, without the sync and data-host surface of `@app/db/browser`.
export { listInstalledExtensions, upsertInstalledExtension } from './routed.gen.js';
