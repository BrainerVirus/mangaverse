import { asc, eq } from 'drizzle-orm';
import {
  LIBRARY_VIEW_PREDICATE_VERSION,
  createAppError,
  err,
  ok,
  parseBoundedJson,
  toLibraryViewId,
  validateLibraryFilter,
  validateLibraryViewName,
  validateLibraryViewPredicate,
  type AppResult,
  type LibraryFilter,
  type LibrarySavedView,
  type LibraryViewId,
  type LibraryViewPredicateV1,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { libraryViews } from '../schema.js';
import { withTransaction } from '../transactions.js';

/** Bounded size of the stored predicate JSON; a valid filter is far smaller. */
const MAX_PREDICATE_BYTES = 64 * 1024;

function newId(): string {
  return crypto.randomUUID();
}

function parseStoredPredicate(raw: unknown): LibraryViewPredicateV1 | undefined {
  if (typeof raw !== 'string') return undefined;
  const parsed = parseBoundedJson(raw, MAX_PREDICATE_BYTES);
  if (!parsed.ok) return undefined;
  const validated = validateLibraryViewPredicate(parsed.value);
  return validated.ok ? validated.value : undefined;
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function nameConflict(db: AppDrizzleDb, name: string, exemptId?: LibraryViewId): boolean {
  return db
    .select({ id: libraryViews.id, name: libraryViews.name })
    .from(libraryViews)
    .all()
    .some((row) => row.id !== exemptId && sameName(row.name, name));
}

function viewNameError(db: AppDrizzleDb, input: unknown, exemptId?: LibraryViewId) {
  const name = validateLibraryViewName(input);
  if (!name.ok) return { error: name.error } as const;
  if (nameConflict(db, name.value, exemptId)) {
    return {
      error: createAppError({
        code: 'db.library.view_name_duplicate',
        message: 'A saved view with this name already exists.',
      }),
    } as const;
  }
  return { name: name.value } as const;
}

/**
 * Every readable saved view in chip order. A row whose stored predicate is
 * malformed (bad JSON, unknown field, unsupported version) or whose name is
 * unusable is skipped instead of failing the list.
 */
export async function listLibraryViews(db: AppDrizzleDb): Promise<LibrarySavedView[]> {
  const rows = db
    .select()
    .from(libraryViews)
    .orderBy(asc(libraryViews.sortIndex), asc(libraryViews.createdAt), asc(libraryViews.id))
    .all();
  const out: LibrarySavedView[] = [];
  for (const row of rows) {
    const predicate = parseStoredPredicate(row.filterJson);
    if (predicate === undefined) continue;
    const name = validateLibraryViewName(row.name);
    if (!name.ok) continue;
    out.push({
      id: toLibraryViewId(row.id),
      name: name.value,
      filter: predicate.filter,
      position: row.sortIndex,
      ...(row.createdAt.length > 0 ? { createdAt: row.createdAt } : {}),
      ...(row.updatedAt.length > 0 ? { updatedAt: row.updatedAt } : {}),
    });
  }
  return out;
}

export interface CreateLibraryViewInput {
  readonly name: string;
  readonly filter: LibraryFilter;
}

/**
 * Appends a saved view. Local-only: there is deliberately no sync outbox hook
 * here (owner decision O8d); backups carry the rows through export/restore.
 */
export async function createLibraryView(
  db: AppDrizzleDb,
  input: CreateLibraryViewInput,
): Promise<AppResult<LibraryViewId>> {
  const checked = viewNameError(db, input.name);
  if ('error' in checked) return err(checked.error);
  const filter = validateLibraryFilter(input.filter);
  if (!filter.ok) return err(filter.error);

  const rows = db.select({ sortIndex: libraryViews.sortIndex }).from(libraryViews).all();
  const nextIndex = rows.reduce((max, row) => Math.max(max, row.sortIndex), -1) + 1;
  const id = toLibraryViewId(newId());
  const now = new Date().toISOString();
  const predicate: LibraryViewPredicateV1 = {
    version: LIBRARY_VIEW_PREDICATE_VERSION,
    filter: filter.value,
  };
  const filterJson = JSON.stringify(predicate);
  withTransaction(db, (tx) => {
    tx.insert(libraryViews)
      .values({
        id,
        name: checked.name,
        filterJson,
        sortIndex: nextIndex,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });
  return ok(id);
}

export async function renameLibraryView(
  db: AppDrizzleDb,
  id: LibraryViewId,
  input: { readonly name: string },
): Promise<AppResult<void>> {
  const existing = db
    .select({ id: libraryViews.id })
    .from(libraryViews)
    .where(eq(libraryViews.id, id))
    .get();
  if (existing === undefined) {
    return err(
      createAppError({ code: 'db.library.view_missing', message: 'Saved view not found.' }),
    );
  }
  const checked = viewNameError(db, input.name, id);
  if ('error' in checked) return err(checked.error);
  withTransaction(db, (tx) => {
    tx.update(libraryViews)
      .set({ name: checked.name, updatedAt: new Date().toISOString() })
      .where(eq(libraryViews.id, id))
      .run();
  });
  return ok(undefined);
}

export async function deleteLibraryView(
  db: AppDrizzleDb,
  id: LibraryViewId,
): Promise<AppResult<void>> {
  const existing = db
    .select({ id: libraryViews.id })
    .from(libraryViews)
    .where(eq(libraryViews.id, id))
    .get();
  if (existing === undefined) {
    return err(
      createAppError({ code: 'db.library.view_missing', message: 'Saved view not found.' }),
    );
  }
  withTransaction(db, (tx) => {
    tx.delete(libraryViews).where(eq(libraryViews.id, id)).run();
  });
  return ok(undefined);
}
