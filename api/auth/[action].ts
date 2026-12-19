import { handleVercelAuth } from '../../apps/web/server/vercel-auth.js';

// Vercel Node function for `/api/auth/:action` (verify, confirm, refresh, logout). The
// broker validates the action, method, Origin and CSRF header itself.
export default {
  fetch: (request: Request) => handleVercelAuth(request, process.env),
};
