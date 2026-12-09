/**
 * Nitro response hook: attach the SEC-WEB-1 security headers to every response
 * (HTML navigations, the service worker, static assets and API replies alike).
 *
 * Registered explicitly from `vite.config.ts` because the Vite integration keeps
 * Nitro's `scanDirs` empty, so `server/plugins` is not auto-scanned here.
 */
import { definePlugin } from 'nitro';
import { buildSecurityHeaders, requestProtocol } from '../security-headers.js';

export default definePlugin((nitro) => {
  nitro.hooks.hook('response', (response, event) => {
    const protocol = requestProtocol(event.req.headers, event.req.url);
    for (const [name, value] of Object.entries(
      buildSecurityHeaders(protocol, {
        SUPABASE_URL: process.env.SUPABASE_URL,
        GATEWAY_URL: process.env.GATEWAY_URL,
      }),
    )) {
      response.headers.set(name, value);
    }
  });
});
