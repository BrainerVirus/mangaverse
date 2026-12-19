import { notFound } from '../apps/web/server/vercel-auth.js';

// Target of the `/_serverFn/*` rewrite in vercel.json: the static artifact has no server
// functions, and the SPA fallback must not answer one with `index.html` and a 200.
export default { fetch: notFound };
