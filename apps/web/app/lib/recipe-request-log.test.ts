import type { RecipeRunEvent } from '@app/extensions';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  readRequestLog,
  recordRecipeEvent,
  redactBody,
  redactUrl,
  REQUEST_LOG_CAP,
  setRequestRecording,
} from './recipe-request-log.js';

const request = (step: number, bodyPreview = 'ok'): RecipeRunEvent => ({
  kind: 'request',
  providerId: 'kumo',
  operation: 'search',
  at: 1,
  step,
  method: 'GET',
  url: 'https://kumo.example/find?q=one&token=abc&page=2',
  status: 200,
  bodyPreview,
});

describe('the request log', () => {
  beforeEach(() => {
    setRequestRecording(false);
  });

  it('keeps nothing while developer mode is off, and forgets when it is turned off', () => {
    recordRecipeEvent(request(1));
    expect(readRequestLog()).toEqual([]);
    setRequestRecording(true);
    recordRecipeEvent(request(1));
    expect(readRequestLog()).toHaveLength(1);
    setRequestRecording(false);
    expect(readRequestLog()).toEqual([]);
  });

  it('keeps the last fifty, newest first', () => {
    setRequestRecording(true);
    for (let step = 0; step < REQUEST_LOG_CAP + 5; step += 1) recordRecipeEvent(request(step));
    const kept = readRequestLog();
    expect(kept).toHaveLength(REQUEST_LOG_CAP);
    expect(kept[0]).toMatchObject({ step: REQUEST_LOG_CAP + 4 });
  });

  it('shows what was asked without what signs a reader in', () => {
    expect(redactUrl('https://me:pw@kumo.example/find?q=one&token=abc&page=2#x')).toBe(
      'https://kumo.example/find?q=one&token=[redacted]&page=2',
    );
    expect(redactUrl('https://kumo.example/find?signature=a&apiKey=b&sid=c')).not.toMatch(/=[abc]/);
  });

  it('masks secrets in a page and in data, and keeps 4 KB of the rest', () => {
    const page =
      '<input name="_token" value="s3cret"><meta content="s3cret" name="csrf-token"><h1>One</h1>';
    expect(redactBody(page)).not.toContain('s3cret');
    expect(redactBody(page)).toContain('<h1>One</h1>');
    const data = '{"title":"One","access_token":"s3cret","email":"me@mail.example"}';
    expect(redactBody(data)).toContain('"title":"One"');
    expect(redactBody(data)).not.toMatch(/s3cret|me@mail/);
    expect(redactBody('x'.repeat(9_000))).toHaveLength(4_096);
  });

  it('shows the results as the app got them', () => {
    setRequestRecording(true);
    recordRecipeEvent({
      kind: 'result',
      providerId: 'kumo',
      operation: 'search',
      at: 1,
      count: 7,
      results: [{ title: 'One' }],
    });
    expect(readRequestLog()[0]).toMatchObject({ count: 7, text: expect.stringContaining('"One"') });
  });
});
