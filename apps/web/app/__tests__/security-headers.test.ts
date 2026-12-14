import { describe, expect, it } from 'vitest';
import {
  RECIPE_WORKER_CONTENT_SECURITY_POLICY,
  buildContentSecurityPolicy,
  buildSecurityHeaders,
  httpOrigin,
  isRecipeWorkerPath,
  requestProtocol,
} from '../../server/security-headers.js';

function directives(csp: string): Map<string, string> {
  return new Map(
    csp.split(';').map((part) => {
      const [name, ...rest] = part.trim().split(/\s+/);
      return [name ?? '', rest.join(' ')];
    }),
  );
}

describe('web security headers (SEC-WEB-1)', () => {
  it('sends the full header set over http without HSTS', () => {
    const headers = buildSecurityHeaders('http');

    expect(headers).toEqual({
      'Content-Security-Policy-Report-Only': "require-trusted-types-for 'script'",
      'Content-Security-Policy': expect.stringContaining("default-src 'self'"),
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    });
    expect(headers).not.toHaveProperty('Strict-Transport-Security');
  });

  it('adds HSTS on an https request only', () => {
    expect(buildSecurityHeaders('https')).toMatchObject({
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    });
  });

  it('derives the CSP from measured needs and keeps the dangerous directives closed', () => {
    const csp = directives(buildSecurityHeaders('https')['Content-Security-Policy']);

    expect(csp.get('default-src')).toBe("'self'");
    expect(csp.get('script-src')).toBe("'self' 'unsafe-inline' 'wasm-unsafe-eval'");
    expect(csp.get('style-src')).toBe("'self' 'unsafe-inline'");
    expect(csp.get('img-src')).toBe("'self' data: blob: https:");
    expect(csp.get('font-src')).toBe("'self' data:");
    expect(csp.get('worker-src')).toBe("'self'");
    expect(csp.get('object-src')).toBe("'none'");
    expect(csp.get('base-uri')).toBe("'self'");
    expect(csp.get('form-action')).toBe("'self'");
    expect(csp.get('frame-ancestors')).toBe("'none'");
    expect(csp.get('frame-src')).toBe("'none'");
    expect(csp.get('media-src')).toBe("'none'");

    // No blanket eval or wildcard connect-src.
    expect(csp.get('script-src')).not.toContain("'unsafe-eval'");
    expect(csp.get('connect-src')?.split(' ')).not.toContain('*');
  });

  it('adds the configured Supabase and gateway origins to connect-src', () => {
    const csp = buildContentSecurityPolicy({
      SUPABASE_URL: 'https://project.supabase.co/',
      GATEWAY_URL: 'http://gateway.e2e.test',
    });

    expect(directives(csp).get('connect-src')).toBe(
      "'self' https: https://project.supabase.co http://gateway.e2e.test",
    );
  });

  it('ignores empty or malformed origins instead of widening the policy', () => {
    expect(httpOrigin('')).toBeUndefined();
    expect(httpOrigin('not-a-url')).toBeUndefined();
    expect(httpOrigin('https://project.supabase.co')).toBe('https://project.supabase.co');

    const connect = directives(
      buildContentSecurityPolicy({ SUPABASE_URL: 'nope', GATEWAY_URL: '  ' }),
    ).get('connect-src');
    expect(connect).toBe("'self' https:");
  });

  it('denies ambient connections on the recipe worker response and names only its chunk', () => {
    expect(RECIPE_WORKER_CONTENT_SECURITY_POLICY).toBe(
      "default-src 'none'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'",
    );
    expect(isRecipeWorkerPath('/assets/engine-worker-DNkHJHNc.js')).toBe(true);
    expect(isRecipeWorkerPath('/assets/worker-ZkekQ0EU.js')).toBe(false);
    expect(isRecipeWorkerPath('/assets/index-abc.js')).toBe(false);
    expect(isRecipeWorkerPath('/engine-worker-abc.js/extra')).toBe(false);
  });

  it('prefers a forwarded proto and falls back to the request URL scheme', () => {
    const headers = (value: string | null) => ({ get: () => value });

    expect(requestProtocol(headers('https'), 'http://127.0.0.1:4791/library')).toBe('https');
    expect(requestProtocol(headers('http'), 'https://app.example/library')).toBe('http');
    expect(requestProtocol(headers('https, http'), 'http://app.test/library')).toBe('https');
    expect(requestProtocol(headers(null), 'https://app.example/library')).toBe('https');
    expect(requestProtocol(headers(null), 'http://127.0.0.1:4791/library')).toBe('http');
  });
});
