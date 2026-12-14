import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * The interpreter is trusted, app-owned code. It still must not acquire ambient
 * capabilities: the worker's only channel is the typed RPC port, and the host
 * owns `fetch`, credentials and storage. This static check is the dependency
 * guard the proposal asks for beside the real egress tests.
 */

const FILES = [
  'engine.ts',
  'worker-runtime.ts',
  'rpc.ts',
  'canonical.ts',
  'language-plan.ts',
  'paging.ts',
  'plan.ts',
  'request-url.ts',
] as const;

const FORBIDDEN: readonly { readonly pattern: RegExp; readonly label: string }[] = [
  { pattern: /\bfetch\s*\(/, label: 'fetch' },
  { pattern: /new\s+XMLHttpRequest\b/, label: 'XMLHttpRequest' },
  { pattern: /new\s+WebSocket\b/, label: 'WebSocket' },
  { pattern: /\bimport\s*\(/, label: 'dynamic import' },
  { pattern: /\beval\s*\(/, label: 'eval' },
  { pattern: /new\s+Function\b/, label: 'Function constructor' },
  { pattern: /\blocalStorage\b/, label: 'localStorage' },
  { pattern: /\bindexedDB\b/, label: 'indexedDB' },
  { pattern: /\bdocument\s*\.\s*cookie\b/, label: 'document.cookie' },
];

describe('recipe worker sandbox surface', () => {
  for (const file of FILES) {
    it(`${file} has no ambient network, storage or code-loading API`, () => {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      for (const forbidden of FORBIDDEN) {
        expect(source, `${file} uses ${forbidden.label}`).not.toMatch(forbidden.pattern);
      }
    });
  }
});
