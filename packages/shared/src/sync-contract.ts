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
  /** A day (`2026-12-24`), not a moment. */
  readonly last_seen: string;
}

export interface SyncInviteRow {
  readonly id: string;
  readonly user_id: string;
  /** Null once the link is used, replaced or found expired. */
  readonly code_hash: string | null;
  readonly created_by: string | null;
  readonly created_at: string;
  readonly expires_at: string;
  readonly used_at: string | null;
  readonly revoked_at: string | null;
}

export interface SyncUsageRow {
  readonly user_id: string;
  readonly table_name: 'records' | 'setting_fields' | 'sealed_records';
  readonly row_count: number;
  readonly payload_bytes: number;
}

export interface SyncDeleteResult {
  readonly generation: number;
}

/**
 * The encrypted store (#764). Bytes travel as standard base64. `key_no` counts the account's
 * keys from 1 and is never reused; a call that names another key than the current one fails
 * with `SG004`, a wrong write proof with `SG005`, and a push that would grow the account
 * past its encrypted storage byte limit with `SG009` (`details` carries the limit in bytes).
 * All SQLSTATEs: `supabase/README.md`.
 */
export interface SealedRowWire {
  readonly tag: string;
  readonly hlc: SyncHlc;
  /** Lowercase: it is sealed into the row exactly as sent. */
  readonly device_id: string;
  readonly deleted: boolean;
  readonly body: string;
}

export interface SealedPullRow extends SealedRowWire {
  readonly key_no: number;
  readonly server_seq: number;
}

export interface SealedPullResult {
  readonly cursor: number;
  readonly has_more: boolean;
  readonly rows: readonly SealedPullRow[];
  readonly server_time: string;
}

export interface SealedPushResult {
  readonly accepted: readonly { readonly tag: string; readonly server_seq: number }[];
  /**
   * `clock_ahead`: over 5 minutes ahead of `server_time`; correct the clock, seal the row
   * again and retry. The server cannot rewrite it as `push` does. Others: `stale`,
   * `invalid_*`.
   */
  readonly rejected: readonly { readonly tag: string | null; readonly reason: string }[];
  readonly server_time: string;
}

export interface KeySlotRow {
  readonly slot_id: string;
  readonly kind: 'recovery' | 'transfer' | 'passkey';
  readonly key_no: number;
  readonly wrapped: string;
  /** Passkeys only. */
  readonly credential_id: string | null;
}

export interface KeyState {
  /** `null`: the account has no key. The next one is `last_key_no + 1`. */
  readonly key_no: number | null;
  readonly last_key_no: number;
  /** The readable tables are closed for this account. */
  readonly sealed: boolean;
  /** Of the current key and of every waiting copy. */
  readonly slots: readonly KeySlotRow[];
  /** Copies set aside by starting over. `cancel_start_over` brings one back until then. */
  readonly waiting: readonly { readonly key_no: number; readonly delete_after: string }[];
}

export interface NewKeyArgs {
  readonly p_key_no: number;
  /** SHA-256 of the write proof. The proof itself is only sent with later changes. */
  readonly p_write_hash: string;
  readonly p_recovery_slot_id: string;
  readonly p_recovery_wrapped: string;
}

interface WriteProofArgs {
  readonly p_write_proof: string;
}

interface CurrentKey {
  readonly key_no: number;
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
    /** Required once the account has a key. */
    readonly args: { readonly p_write_proof?: string };
    readonly returns: SyncDeleteResult;
  };
  readonly key_state: {
    readonly args: Readonly<Record<string, never>>;
    readonly returns: KeyState;
  };
  readonly create_key: { readonly args: NewKeyArgs; readonly returns: CurrentKey };
  readonly start_over: { readonly args: NewKeyArgs; readonly returns: CurrentKey };
  readonly cancel_start_over: { readonly args: WriteProofArgs; readonly returns: CurrentKey };
  readonly change_key: {
    readonly args: WriteProofArgs & NewKeyArgs;
    readonly returns: CurrentKey;
  };
  readonly put_key_slot: {
    readonly args: WriteProofArgs & {
      readonly p_slot_id: string;
      readonly p_kind: KeySlotRow['kind'];
      readonly p_wrapped: string;
      readonly p_credential_id?: string;
    };
    readonly returns: { readonly slot_id: string; readonly expires_at: string | null };
  };
  readonly delete_key_slot: {
    readonly args: WriteProofArgs & { readonly p_slot_id: string };
    readonly returns: { readonly deleted: boolean };
  };
  readonly push_sealed: {
    readonly args: WriteProofArgs & {
      readonly p_rows: readonly SealedRowWire[];
      readonly p_generation: number;
      readonly p_key_no: number;
    };
    readonly returns: SealedPushResult;
  };
  readonly pull_sealed: {
    readonly args: {
      readonly p_key_no: number;
      readonly p_cursor?: number;
      readonly p_limit?: number;
    };
    readonly returns: SealedPullResult;
  };
  readonly finish_sealing: {
    /** The pull cursor of the readable rows this device copied and checked. */
    readonly args: WriteProofArgs & { readonly p_last_seq: number };
    readonly returns: { readonly sealed: true };
  };
}

export type SyncRpcName = keyof SyncRpc;
