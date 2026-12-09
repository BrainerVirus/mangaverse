// The wire between a tab (the owner hub) and the browser data host Worker.
import type { AppResult } from '@app/shared';
import type { CacheBlobKeyRewrite, DataHostStatus } from '@app/db/browser';

export type BrowserHostRequest =
  | { readonly kind: 'status'; readonly id: number }
  | {
      readonly kind: 'open';
      readonly id: number;
      readonly snapshot: Uint8Array | null;
      readonly rewrites?: readonly CacheBlobKeyRewrite[];
    }
  | {
      readonly kind: 'call';
      readonly id: number;
      readonly method: string;
      readonly args: readonly unknown[];
    }
  | { readonly kind: 'flush'; readonly id: number };

export interface BrowserHostReply {
  readonly id: number;
  readonly result: AppResult<unknown>;
  /** The reply is durable: a write was flushed before it was sent. */
  readonly flushed: boolean;
}

export type BrowserHostEvent = { readonly kind: 'resync' };

export type BrowserHostStatus = DataHostStatus;

/** Messages the owner hub posts to announce itself to other tabs. */
export type BrowserOwnerMessage =
  | { readonly kind: 'owner'; readonly tabId: string }
  | { readonly kind: 'closed'; readonly tabId: string };

/** Requests and replies relayed between the owner tab and the other tabs. */
export type BrowserRemoteMessage =
  | {
      readonly kind: 'request';
      readonly tabId: string;
      readonly requestId: number;
      readonly request: BrowserHostRequest;
    }
  | {
      readonly kind: 'reply';
      readonly tabId: string;
      readonly requestId: number;
      readonly reply: BrowserHostReply;
    }
  | {
      readonly kind: 'event';
      readonly tabId: string;
      readonly sourceTabId: string;
      readonly event: BrowserHostEvent;
    };
