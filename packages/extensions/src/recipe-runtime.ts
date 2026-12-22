import type { AppResult, ContentSelection } from '@app/shared';
import type { Recipe, RecipeOperationName, RecipeRuntimeResultMap } from '@app/extensions-sdk';

/**
 * The port a recipe-backed provider uses to execute one operation. The app's
 * implementation is a worker host (`recipe-runtime-host.ts`); tests may provide
 * a loopback or a stub. Providers never see `fetch`, the gate or the worker.
 */

export interface RecipeRuntimeRunContext {
  /** Cancels the job; the host never forwards this signal into the worker. */
  readonly signal?: AbortSignal;
  /** Interactive surfaces bound how long they wait for a rate-limit slot. */
  readonly timeoutMs?: number;
  readonly maxGateWaitMs?: number;
  /** Told how old each response says it is; stays on the host, never sent to the worker. */
  readonly onAnswerAge?: (ageMs: number) => void;
  /** The user's per-request rate override, applied by the host's gate. */
  readonly requestsPerMinute?: number;
  /**
   * The resolved atomic content choice. Only a v2 document receives it; a v1
   * job keeps its frozen request shape.
   */
  readonly contentSelection?: ContentSelection;
  /** Opaque v2 chapter continuation for the next bounded feed pass. */
  readonly continuation?: string;
}

export interface RecipeRuntimePort {
  run<K extends RecipeOperationName>(
    operation: K,
    params: Readonly<Record<string, unknown>>,
    context?: RecipeRuntimeRunContext,
  ): Promise<AppResult<RecipeRuntimeResultMap[K]>>;
}

export interface RecipeRuntimeInstallation {
  readonly providerId: string;
  /** SHA-256 of the canonical recipe document from the install record. */
  readonly digest: string;
  readonly recipe: Recipe;
  /**
   * Monotonic renderer revision for this binding. Re-registering the install
   * table increments it, so a provider that captured an older revision cannot
   * run through a newer worker.
   */
  readonly revision: number;
}
