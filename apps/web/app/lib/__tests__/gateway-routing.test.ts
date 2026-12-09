/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it } from 'vitest';

import {
  currentGatewayAccessToken,
  readGatewayConfig,
  rememberGatewayAccessToken,
  resolveGatewayConfig,
} from '../gateway-routing.js';

describe('resolveGatewayConfig', () => {
  it('returns null without a gateway URL', () => {
    expect(resolveGatewayConfig({})).toBeNull();
    expect(resolveGatewayConfig({ GATEWAY_URL: '   ' })).toBeNull();
  });

  it('rejects a non-http URL', () => {
    expect(resolveGatewayConfig({ GATEWAY_URL: 'ftp://gateway.test' })).toBeNull();
    expect(resolveGatewayConfig({ GATEWAY_URL: 'gateway.test' })).toBeNull();
  });

  it('strips trailing slashes and keeps the token getter', () => {
    const getAccessToken = () => 'token';
    const config = resolveGatewayConfig({ GATEWAY_URL: 'https://gateway.test//' }, getAccessToken);
    expect(config).not.toBeNull();
    expect(config?.url).toBe('https://gateway.test');
    expect(config?.getAccessToken()).toBe('token');
  });
});

describe('gateway access token', () => {
  beforeEach(() => {
    rememberGatewayAccessToken(undefined);
  });

  it('remembers a trimmed token and clears on sign-out', () => {
    rememberGatewayAccessToken('  token-value  ');
    expect(currentGatewayAccessToken()).toBe('token-value');
    rememberGatewayAccessToken(undefined);
    expect(currentGatewayAccessToken()).toBeUndefined();
    rememberGatewayAccessToken('');
    expect(currentGatewayAccessToken()).toBeUndefined();
  });

  it('reads only this build environment', () => {
    // The test build has no GATEWAY_URL unless the harness sets one.
    expect(readGatewayConfig()).toBeNull();
  });
});
