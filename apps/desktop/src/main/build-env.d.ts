// Build-time Supabase values injected by scripts/bundle-main.mjs. They are public
// (the anon key is publishable) and exist only so a packaged app carries the same sync
// config the renderer was compiled with. The profile decides whether a runtime
// `SUPABASE_URL`/`SUPABASE_ANON_KEY` may override them (see data-host-process.ts).
declare const __MANGAVERSE_BUILD_PROFILE__: string | undefined;
declare const __MANGAVERSE_BUILD_SUPABASE_URL__: string | undefined;
declare const __MANGAVERSE_BUILD_SUPABASE_ANON_KEY__: string | undefined;
