/**
 * The gateway allowlist: the hosts of owner-approved recipes only, default-deny.
 *
 * Every entry must exist in an approved recipe's `domains` (see
 * `packages/extensions-sdk/src/recipe/examples/`). Extending this file is a
 * deploy-time decision: add the host here, review it, and ship a new Worker
 * version. A host that is not in this file is refused before any outbound
 * request, and a wildcard matches subdomains only, never the apex.
 *
 * Keep it small. The gateway uses the owner's shared IP and account, so a host
 * on this list is one the owner has decided is safe to fetch on every web
 * user's behalf (spec W5/W7).
 */
export interface ApprovedRecipeHosts {
  /** The recipe/provider id the hosts belong to, for operators reading the file. */
  readonly provider: string;
  readonly domains: readonly string[];
}

export const APPROVED_RECIPES: readonly ApprovedRecipeHosts[] = [
  {
    provider: 'mangadex-recipe',
    domains: ['api.mangadex.org', 'uploads.mangadex.org', '*.mangadex.network'],
  },
  {
    provider: 'comick-recipe',
    domains: ['api.comick.dev', 'meo.comick.pictures'],
  },
];

/** The flat host pattern list the policy checks. Frozen so a request cannot widen it. */
export const ALLOWED_HOSTS: readonly string[] = Object.freeze(
  APPROVED_RECIPES.flatMap((recipe) => recipe.domains),
);
