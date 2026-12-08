/**
 * Identity merge and redirect decisions (docs/overhaul/08-sync.md, "Identity and
 * references"). Pure: given the local identity/mapping rows and the mapping keys shared
 * with another device, decide which identity wins and which becomes a redirect.
 *
 * Rule: when the same provider mapping key exists for two identities, the lowest identity
 * UUID wins on every device and the other identity redirects to it ("becomes a redirect").
 * Mappings and every dependent then remap to the winner. Components are computed by
 * union-find so identity A that shares a key with B, and B with C, collapses to one winner.
 */

import { providerMappingKey } from './keys.js';

export interface IdentityRow {
  readonly id: string;
}

export interface MappingRow {
  readonly id: string;
  readonly providerId: string;
  readonly providerMangaId: string;
  readonly identityId: string;
}

export interface RedirectDecision {
  readonly fromId: string;
  readonly toId: string;
  /** `duplicate-mapping-key` when two identities claimed one mapping; otherwise merged. */
  readonly reason: 'duplicate-mapping-key' | 'merged';
}

export interface MappingMove {
  readonly mappingId: string;
  readonly fromId: string;
  readonly toId: string;
}

export interface IdentityMergePlan {
  /** Loser -> winner, one entry per absorbed identity. */
  readonly redirects: readonly RedirectDecision[];
  /** Mappings whose identity must move to the component winner. */
  readonly mappingMoves: readonly MappingMove[];
  /** Resolves any identity id (winner or loser) to the canonical winner. */
  resolve(id: string): string;
  /** True when `id` lost and must be treated as an alias of `resolve(id)`. */
  isRedirect(id: string): boolean;
}

function mappingKey(mapping: MappingRow): string {
  return providerMappingKey(mapping.providerId, mapping.providerMangaId);
}

/** "Lowest UUID" is a stable lexical comparison; UUIDs compare byte-for-byte. */
function lowerId(left: string, right: string): string {
  return left <= right ? left : right;
}

class Union {
  private readonly parent = new Map<string, string>();

  find(id: string): string {
    const seen = this.parent.get(id);
    if (seen === undefined || seen === id) {
      if (!this.parent.has(id)) this.parent.set(id, id);
      return id;
    }
    const root = this.find(seen);
    this.parent.set(id, root);
    return root;
  }

  union(a: string, b: string): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA === rootB) return;
    const winner = lowerId(rootA, rootB);
    const loser = winner === rootA ? rootB : rootA;
    this.parent.set(loser, winner);
  }
}

/**
 * Builds the merge plan from the identities and mappings currently known locally. Two
 * mappings with the same provider key but different identities link those identities.
 */
export function planIdentityMerge(
  identities: readonly IdentityRow[],
  mappings: readonly MappingRow[],
): IdentityMergePlan {
  const union = new Union();
  for (const identity of identities) union.find(identity.id);

  const firstByIdentityKey = new Map<string, string>();
  for (const mapping of mappings) {
    union.find(mapping.identityId);
    const key = mappingKey(mapping);
    const first = firstByIdentityKey.get(key);
    if (first === undefined) {
      firstByIdentityKey.set(key, mapping.identityId);
      continue;
    }
    union.union(first, mapping.identityId);
  }

  const rootToWinner = new Map<string, string>();
  const winnerOf = (id: string): string => {
    const root = union.find(id);
    const existing = rootToWinner.get(root);
    if (existing !== undefined) return existing;
    // The component winner is the lowest id in the component.
    const members = identities.filter((identity) => union.find(identity.id) === root);
    const winner = members.reduce(
      (lowest, member) => (lowest === undefined ? member.id : lowerId(lowest, member.id)),
      undefined as string | undefined,
    );
    const resolved = winner ?? root;
    rootToWinner.set(root, resolved);
    return resolved;
  };

  const seenRedirects = new Set<string>();
  const redirects: RedirectDecision[] = [];
  for (const identity of identities) {
    const winner = winnerOf(identity.id);
    if (winner === identity.id || seenRedirects.has(identity.id)) continue;
    seenRedirects.add(identity.id);
    redirects.push({ fromId: identity.id, toId: winner, reason: 'duplicate-mapping-key' });
  }

  const mappingMoves: MappingMove[] = [];
  for (const mapping of mappings) {
    const winner = winnerOf(mapping.identityId);
    if (winner !== mapping.identityId) {
      mappingMoves.push({
        mappingId: mapping.id,
        fromId: mapping.identityId,
        toId: winner,
      });
    }
  }

  return {
    redirects,
    mappingMoves,
    resolve: (id: string) => winnerOf(id),
    isRedirect: (id: string) => winnerOf(id) !== id,
  };
}
