/** The part of the Edge Functions runtime used here, for `pnpm typecheck` without Deno. */
declare const Deno: {
  readonly env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};
