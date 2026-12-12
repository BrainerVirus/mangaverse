import { lingui } from '@lingui/vite-plugin';

// The desktop renderer tests also import the web router directly from source.
export function webLingui() {
  return lingui({ cwd: import.meta.dirname, macroTransform: true, failOnCompileError: true });
}
