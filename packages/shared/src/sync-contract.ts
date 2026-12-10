/**
 * Client-facing contract for the Supabase sync schema (#225).
 *
 * The server schema lives in `supabase/migrations`; this file is the TypeScript view the
 * app can rely on once the sync client lands. It is types plus two lookup constants, so
 * it stays inside `@app/shared` rather than adding a package with no runtime of its own.
 *
 * `hlc` is canonical text: 16 zero-padded epoch milliseconds, a hyphen, then a 6-digit
 * counter (`0000017670000000-000000`). The server clamps a wall clock more than five
 * minutes ahead of its own and returns the stored value on push; clients should adopt
 * the returned `hlc` to calibrate.
 */

/** Collections that sync as whole records (spec 08-sync.md, table coverage). */
export const SYNC_COLLECTIONS = [
  'manga_identities',
  'manga_provider_mappings',
  'manga_titles',
  'categories',
  'library_entries',
  'library_category_memberships',
  'chapter_read_state',
  'reader_preferences',
  'theme_preferences',
  'themes',
  'saved_searches',
  'extension_registries',
  'installed_extensions',
  'tracking_links',
] as const;

export type SyncCollection = (typeof SYNC_COLLECTIONS)[number];

/** Collections merged per setting key; only keys marked shareable are sent. */
export const SYNC_PER_FIELD_COLLECTIONS = ['app_settings', 'provider_settings'] as const;

export type SyncPerFieldCollection = (typeof SYNC_PER_FIELD_COLLECTIONS)[number];

/** Canonical hybrid logical clock text. */
export type SyncHlc = string;

export interface SyncRecordRow {
  readonly collection: SyncCollection;
  readonly record_key: string;
  readonly hlc: SyncHlc;
  readonly device_id: string;
  readonly deleted: boolean;
  readonly deleted_at: string | null;
  readonly payload: Readonly<Record<string, unknown>> | null;
  readonly updated_at: string;
  /** Server revision used as the pull cursor. */
  readonly server_seq: number;
}

export interface SyncSettingFieldRow {
  readonly collection: SyncPerFieldCollection;
  readonly record_key: string;
  readonly field: string;
  readonly hlc: SyncHlc;
  readonly device_id: string;
  readonly value: unknown;
  readonly updated_at: string;
  /** Server revision used as the pull cursor. */
  readonly server_seq: number;
}

export interface SyncPullResult {
  readonly cursor: number;
  readonly has_more: boolean;
  readonly records: readonly SyncRecordRow[];
  readonly setting_fields: readonly SyncSettingFieldRow[];
  /**
   * Server wall time for this response, so a client learns the offset on a pull-only
   * sync too (FU6). Optional: an older server omits it and the client keeps its offset.
   */
  readonly server_time?: string;
}

export interface SyncRecordPush {
  readonly collection: SyncCollection;
  readonly record_key: string;
  readonly hlc: SyncHlc;
  readonly device_id: string;
  readonly deleted?: boolean;
  readonly payload?: Readonly<Record<string, unknown>> | null;
}

export interface SyncFieldPushValue {
  readonly hlc: SyncHlc;
  readonly device_id: string;
  readonly value?: unknown;
}

export interface SyncSettingsPush {
  readonly collection: SyncPerFieldCollection;
  readonly record_key: string;
  readonly fields: Readonly<Record<string, SyncFieldPushValue>>;
}

export type SyncPushInput = readonly (SyncRecordPush | SyncSettingsPush)[];

export interface SyncPushAccepted {
  readonly collection: string;
  readonly record_key: string;
  readonly field?: string;
  readonly hlc: SyncHlc;
  readonly server_seq: number;
}

export interface SyncPushRejected {
  readonly collection?: string;
  readonly record_key?: string;
  readonly field?: string;
  /** e.g. `stale`, `invalid_hlc`, `unsupported_collection`; servers may add reasons. */
  readonly reason: string;
}

export interface SyncPushResult {
  readonly accepted: readonly SyncPushAccepted[];
  readonly rejected: readonly SyncPushRejected[];
  readonly server_time: string;
}

export interface SyncAccountRow {
  readonly user_id: string;
  readonly generation: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface SyncDeviceRow {
  readonly user_id: string;
  readonly device_id: string;
  readonly cursor: number;
  readonly last_seen: string;
}

export interface SyncInviteRow {
  readonly id: string;
  readonly code_hash: string;
  readonly created_by: string;
  readonly created_at: string;
  readonly expires_at: string;
  readonly used_by: string | null;
  readonly used_at: string | null;
}

export interface SyncUsageRow {
  readonly user_id: string;
  readonly table_name: 'records' | 'setting_fields';
  readonly row_count: number;
  readonly payload_bytes: number;
}

export interface SyncDeleteResult {
  readonly generation: number;
}

export interface SyncRedeemInviteResult {
  readonly invite_id: string;
  readonly generation: number;
}

/** PostgREST RPC names and shapes on the `sync` schema. */
export interface SyncRpc {
  readonly pull: {
    readonly args: {
      readonly p_cursor?: number;
      readonly p_limit?: number;
    };
    readonly returns: SyncPullResult;
  };
  readonly push: {
    readonly args: {
      readonly p_records: SyncPushInput;
      readonly p_generation: number;
    };
    readonly returns: SyncPushResult;
  };
  readonly delete_my_data: {
    readonly args: Readonly<Record<string, never>>;
    readonly returns: SyncDeleteResult;
  };
  readonly redeem_invite: {
    readonly args: {
      readonly p_code: string;
    };
    readonly returns: SyncRedeemInviteResult;
  };
}

export type SyncRpcName = keyof SyncRpc;
