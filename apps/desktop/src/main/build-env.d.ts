// Build-time Supabase values injected by scripts/bundle-main.mjs. They are public
// (the anon key is publishable) and exist only so a packaged app carries the same sync
// config the renderer was compiled with. A runtime `SUPABASE_URL`/`SUPABASE_ANON_KEY`
// wins, which is how the Electron E2E points the host at its localhost stub.
declare const __MANGAVERSE_BUILD_SUPABASE_URL__: string | undefined;
declare const __MANGAVERSE_BUILD_SUPABASE_ANON_KEY__: string | undefined;
