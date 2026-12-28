import { describe, expect, it } from 'vitest';

import {
  WEB_TRAFFIC_ACCEPT,
  WEB_TRAFFIC_ACCEPT_LANGUAGE,
  WEB_TRAFFIC_USER_AGENT,
  webTrafficHeaders,
} from './web-traffic-headers.js';

describe('webTrafficHeaders', () => {
  it('uses a standard web-browser User-Agent without app-specific tokens', () => {
    expect(WEB_TRAFFIC_USER_AGENT).toMatch(/^Mozilla\/5\.0 /);
    expect(WEB_TRAFFIC_USER_AGENT).toContain('Chrome/');
    expect(WEB_TRAFFIC_USER_AGENT).not.toMatch(/MangaVerse/i);
    expect(WEB_TRAFFIC_USER_AGENT.length).toBeLessThanOrEqual(256);
    for (let index = 0; index < WEB_TRAFFIC_USER_AGENT.length; index += 1) {
      const code = WEB_TRAFFIC_USER_AGENT.charCodeAt(index);
      expect(code).toBeGreaterThanOrEqual(0x20);
      expect(code).toBeLessThanOrEqual(0x7e);
    }
  });

  it('builds kind-appropriate Accept headers and standard Accept-Language', () => {
    expect(webTrafficHeaders('html')).toEqual({
      'user-agent': WEB_TRAFFIC_USER_AGENT,
      accept: WEB_TRAFFIC_ACCEPT.html,
      'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
    });
    expect(webTrafficHeaders('json')).toEqual({
      'user-agent': WEB_TRAFFIC_USER_AGENT,
      accept: WEB_TRAFFIC_ACCEPT.json,
      'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
    });
    expect(webTrafficHeaders('image')).toEqual({
      'user-agent': WEB_TRAFFIC_USER_AGENT,
      accept: WEB_TRAFFIC_ACCEPT.image,
      'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
    });
    expect(webTrafficHeaders()).toEqual({
      'user-agent': WEB_TRAFFIC_USER_AGENT,
      accept: '*/*',
      'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
    });
  });

  it('does not advertise AVIF or JXL in image Accept headers', () => {
    expect(WEB_TRAFFIC_ACCEPT.image).toContain('image/webp');
    expect(WEB_TRAFFIC_ACCEPT.image).not.toContain('avif');
    expect(WEB_TRAFFIC_ACCEPT.image).not.toContain('jxl');
    expect(WEB_TRAFFIC_ACCEPT.html).not.toContain('avif');
  });

  it('allows an explicit host-owned User-Agent override', () => {
    expect(webTrafficHeaders('json', { userAgent: 'Custom-Agent/1.0' })).toEqual({
      'user-agent': 'Custom-Agent/1.0',
      accept: WEB_TRAFFIC_ACCEPT.json,
      'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
    });
  });
});
