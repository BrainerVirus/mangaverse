import { RECIPE_LIMITS } from './constants.js';

/**
 * JSONPath-lite: a root expression starts at `json`; item expressions start at
 * the current item. Steps are `.key`, `["key"]`, `[index]` and `[]` (flatten one
 * array level). No filters, no scripts, no recursion.
 */
export type PathStep =
  | { readonly kind: 'key'; readonly key: string }
  | { readonly kind: 'index'; readonly index: number }
  | { readonly kind: 'flatten' };

export type PathParseFailure = {
  readonly ok: false;
  readonly reason: 'syntax' | 'root' | 'too_long';
  readonly at: number;
};

export type PathParseResult =
  | { readonly ok: true; readonly steps: readonly PathStep[] }
  | PathParseFailure;

function isKeyStart(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f ||
    code === 0x24
  );
}

function isKeyPart(code: number): boolean {
  return isKeyStart(code) || (code >= 0x30 && code <= 0x39) || code === 0x2d;
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

/**
 * Parses one path expression. `root` selects the full-document grammar, which
 * must begin with the literal `json`; otherwise the path is relative to an item.
 */
export function parseJsonPath(expression: string, root: boolean): PathParseResult {
  if (expression.length === 0) return { ok: false, reason: 'syntax', at: 0 };
  if (expression.length > RECIPE_LIMITS.templateLength) {
    return { ok: false, reason: 'too_long', at: 0 };
  }
  let index = 0;
  if (root) {
    if (!expression.startsWith('json')) return { ok: false, reason: 'root', at: 0 };
    index = 4;
  }
  const steps: PathStep[] = [];
  if (!root && isKeyStart(expression.charCodeAt(0))) {
    const start = index;
    index += 1;
    while (index < expression.length && isKeyPart(expression.charCodeAt(index))) {
      index += 1;
    }
    steps.push({ kind: 'key', key: expression.slice(start, index) });
  }
  while (index < expression.length) {
    const code = expression.charCodeAt(index);
    if (code === 0x2e) {
      index += 1;
      const start = index;
      if (index >= expression.length || !isKeyStart(expression.charCodeAt(index))) {
        return { ok: false, reason: 'syntax', at: start };
      }
      index += 1;
      while (index < expression.length && isKeyPart(expression.charCodeAt(index))) {
        index += 1;
      }
      steps.push({ kind: 'key', key: expression.slice(start, index) });
    } else if (code === 0x5b) {
      index += 1;
      if (index >= expression.length) return { ok: false, reason: 'syntax', at: index };
      if (expression.charCodeAt(index) === 0x5d) {
        steps.push({ kind: 'flatten' });
        index += 1;
      } else if (expression.charCodeAt(index) === 0x22) {
        index += 1;
        const start = index;
        while (index < expression.length && expression.charCodeAt(index) !== 0x22) {
          index += 1;
        }
        if (index >= expression.length || index === start) {
          return { ok: false, reason: 'syntax', at: start };
        }
        steps.push({ kind: 'key', key: expression.slice(start, index) });
        index += 1;
        if (index >= expression.length || expression.charCodeAt(index) !== 0x5d) {
          return { ok: false, reason: 'syntax', at: index };
        }
        index += 1;
      } else if (isDigit(expression.charCodeAt(index))) {
        const start = index;
        while (index < expression.length && isDigit(expression.charCodeAt(index))) {
          index += 1;
        }
        if (index >= expression.length || expression.charCodeAt(index) !== 0x5d) {
          return { ok: false, reason: 'syntax', at: index };
        }
        const parsed = Number(expression.slice(start, index));
        steps.push({ kind: 'index', index: parsed });
        index += 1;
      } else {
        return { ok: false, reason: 'syntax', at: index };
      }
    } else {
      return { ok: false, reason: 'syntax', at: index };
    }
    if (steps.length > RECIPE_LIMITS.pathSteps) {
      return { ok: false, reason: 'too_long', at: index };
    }
  }
  return { ok: true, steps };
}

export function isJsonRootPath(expression: string): boolean {
  return parseJsonPath(expression, true).ok;
}

export function isJsonItemPath(expression: string): boolean {
  return parseJsonPath(expression, false).ok;
}

export interface PathEvaluation {
  readonly values: readonly unknown[];
  readonly overflow: boolean;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(value: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

/**
 * Walks `steps` from `root`. `cap` bounds the intermediate result so a
 * pathological selector cannot allocate unbounded arrays; `overflow` lets the
 * engine report a limit error rather than silently truncating.
 */
export function evaluateJsonPath(
  root: unknown,
  steps: readonly PathStep[],
  cap: number = RECIPE_LIMITS.items * 4,
): PathEvaluation {
  let current: readonly unknown[] = [root];
  for (const step of steps) {
    const next: unknown[] = [];
    if (step.kind === 'key') {
      for (const value of current) {
        if (isRecord(value) && hasOwn(value, step.key)) {
          next.push(value[step.key]);
        }
      }
    } else if (step.kind === 'index') {
      for (const value of current) {
        if (Array.isArray(value) && step.index < value.length) {
          next.push(value[step.index]);
        }
      }
    } else {
      for (const value of current) {
        if (Array.isArray(value)) {
          for (const entry of value) next.push(entry);
        }
      }
    }
    if (next.length > cap) return { values: next.slice(0, cap), overflow: true };
    current = next;
    if (current.length === 0) break;
  }
  return { values: current, overflow: false };
}
