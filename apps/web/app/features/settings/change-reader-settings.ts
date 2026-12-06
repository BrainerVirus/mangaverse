import type { AppDrizzleDb, ChangeReaderSettingsInput } from '@app/db';

/** Orders submissions from the reader, full settings, and onboarding in a renderer. */
export const READER_SETTINGS_MUTATION_SCOPE = 'reader-settings';

/** The routed repository merges or resets in the host rather than in the renderer. */
export async function writeReaderSettings(
  db: AppDrizzleDb,
  input: ChangeReaderSettingsInput,
): Promise<void> {
  const { changeReaderSettings } = await import('@app/db');
  const result = await changeReaderSettings(db, input);
  if (!result.ok) throw new Error(result.error.message);
}
