const APP_VERSION_ARGUMENT = '--mangaverse-app-version=';

/**
 * Main hands the version to the sandboxed preload as a renderer argument
 * (`webPreferences.additionalArguments`), so the page can read it without an IPC round trip.
 */
export function appVersionArgument(version: string): string {
  return `${APP_VERSION_ARGUMENT}${version}`;
}

export function readAppVersionArgument(argv: readonly string[]): string | undefined {
  const argument = argv.find((value) => value.startsWith(APP_VERSION_ARGUMENT));
  return argument?.slice(APP_VERSION_ARGUMENT.length) || undefined;
}
