import type { LocalDataHandle } from '@/data/local-data-handle';
import { changeReaderSettings, type ChangeReaderSettingsInput } from '@/data/settings-repository';

/** Orders submissions from the reader, full settings, and onboarding in a renderer. */
export const READER_SETTINGS_MUTATION_SCOPE = 'reader-settings';

/** The routed repository merges or resets in the host rather than in the renderer. */
export async function writeReaderSettings(
  db: LocalDataHandle,
  input: ChangeReaderSettingsInput,
): Promise<void> {
  const result = await changeReaderSettings(db, input);
  if (!result.ok) throw new Error(result.error.message);
}
