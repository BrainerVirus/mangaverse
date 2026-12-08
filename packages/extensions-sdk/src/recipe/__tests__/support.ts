import { readFileSync } from 'node:fs';

import type { AppResult } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';

import type { ProviderRequest } from '../../contract-types.js';
import type { ProviderRequestResponse } from '../../request-client.js';

/** Reads a recorded fixture or example relative to this test folder. */
export function loadText(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

export function loadJson(relativePath: string): unknown {
  return JSON.parse(loadText(relativePath)) as unknown;
}

export interface RecordedResponse {
  readonly body: string;
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
}

export type StubHandler = (url: string, request: ProviderRequest) => RecordedResponse | undefined;

export interface StubRequest {
  readonly request: (input: ProviderRequest) => Promise<AppResult<ProviderRequestResponse>>;
  readonly calls: ProviderRequest[];
}

/**
 * The injected request client, recorded: no network, a typed failure for an
 * unexpected URL, and every call visible to the test.
 */
export function createStubRequest(handler: StubHandler): StubRequest {
  const calls: ProviderRequest[] = [];
  const request = async (input: ProviderRequest): Promise<AppResult<ProviderRequestResponse>> => {
    calls.push(input);
    const recorded = handler(input.url, input);
    if (recorded === undefined) {
      return err(
        createAppError({
          code: 'test.fixture.missing',
          message: `No recorded response for ${input.url}`,
        }),
      );
    }
    if (recorded.status !== undefined && recorded.status >= 400) {
      return err(
        createAppError({
          code: 'extensions.sdk.request.http_error',
          message: `HTTP ${recorded.status}.`,
          details: { status: recorded.status },
        }),
      );
    }
    return ok({
      status: recorded.status ?? 200,
      headers: recorded.headers ?? {},
      bodyText: recorded.body,
    });
  };
  return { request, calls };
}

/** A handler that serves one body for every URL. */
export function singleResponse(body: string, status = 200): StubHandler {
  return () => ({ body, status });
}
