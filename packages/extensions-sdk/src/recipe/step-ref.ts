import { parseJsonPath } from './path.js';

/**
 * A bounded prior-step parameter reference (`${step0.body.data.id}`).
 *
 * The grammar is deliberately tiny and non-evaluating: one literal step index,
 * the literal `body` output channel, and one bounded JSON path-lite item path
 * into that step's parsed JSON response. There is no expression, template,
 * interpolation, header/status access or reference to a later step.
 */
export type RecipeStepRef =
  | { readonly ok: true; readonly stepIndex: number; readonly path: string }
  | { readonly ok: false; readonly reason: string };

const STEP_REF = /^\$\{step([0-9]{1,3})\.body\.([^{}]+)\}$/;

export function parseRecipeStepRef(value: string): RecipeStepRef {
  const match = STEP_REF.exec(value);
  if (match === null) {
    return {
      ok: false,
      reason: 'must be one ${stepN.body.<field-path>} reference (no expressions or other outputs)',
    };
  }
  const rawIndex = match[1] ?? '';
  if (rawIndex.length > 1 && rawIndex.startsWith('0')) {
    return { ok: false, reason: 'step index must not have leading zeros' };
  }
  const stepIndex = Number(rawIndex);
  if (!Number.isSafeInteger(stepIndex) || stepIndex < 0) {
    return { ok: false, reason: 'step index is invalid' };
  }
  const path = match[2] ?? '';
  if (path.length === 0 || !parseJsonPath(path, false).ok) {
    return {
      ok: false,
      reason: 'must select one bounded stage output field path (for example data.id)',
    };
  }
  return { ok: true, stepIndex, path };
}
