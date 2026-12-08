import { type HTMLElement, NodeType } from 'node-html-parser';

import { RECIPE_LIMITS } from './constants.js';

/**
 * A small CSS selector subset, parsed and matched here rather than handed to
 * the HTML parser's selector engine. Recipes are untrusted: the subset has no
 * pseudo-classes, no sibling combinators and no nesting, and the walk is bounded
 * by `RECIPE_LIMITS.selectorNodes`, so a hostile selector cannot blow up.
 *
 * Supported: tag names, `*`, `.class`, `#id`, `[attr]`, `[attr=value]`,
 * `[attr*=value]`, `[attr^=value]`, `[attr$=value]`, comma groups, descendant
 * (space) and child (`>`) combinators.
 */
export type AttributeOperator = 'exists' | 'equals' | 'contains' | 'startsWith' | 'endsWith';

export interface AttributeSelector {
  readonly name: string;
  readonly operator: AttributeOperator;
  readonly value?: string;
}

export interface CompoundSelector {
  readonly tag: string | null;
  readonly id: string | null;
  readonly classes: readonly string[];
  readonly attributes: readonly AttributeSelector[];
}

export type SelectorCombinator = 'descendant' | 'child';

export interface SelectorGroup {
  readonly compounds: readonly CompoundSelector[];
  /** `combinators[i]` joins `compounds[i]` and `compounds[i + 1]`. */
  readonly combinators: readonly SelectorCombinator[];
}

export type SelectorParseResult =
  | { readonly ok: true; readonly groups: readonly SelectorGroup[] }
  | { readonly ok: false; readonly reason: string; readonly at: number };

function isIdentStart(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f ||
    code === 0x2d
  );
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 0x30 && code <= 0x39);
}

function isWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function skipWhitespace(selector: string, start: number): number {
  let index = start;
  while (index < selector.length && isWhitespace(selector.charCodeAt(index))) index += 1;
  return index;
}

function readIdent(
  selector: string,
  start: number,
): { ok: true; value: string; next: number } | { ok: false; at: number } {
  if (start >= selector.length || !isIdentStart(selector.charCodeAt(start))) {
    return { ok: false, at: start };
  }
  let index = start + 1;
  while (index < selector.length && isIdentPart(selector.charCodeAt(index))) index += 1;
  return { ok: true, value: selector.slice(start, index).toLowerCase(), next: index };
}

function readAttributeValue(
  selector: string,
  start: number,
): { ok: true; value: string; next: number } | { ok: false; at: number } {
  if (start >= selector.length) return { ok: false, at: start };
  const quote = selector.charCodeAt(start);
  if (quote === 0x22 || quote === 0x27) {
    let index = start + 1;
    while (index < selector.length && selector.charCodeAt(index) !== quote) index += 1;
    if (index >= selector.length) return { ok: false, at: start };
    return { ok: true, value: selector.slice(start + 1, index), next: index + 1 };
  }
  let index = start;
  while (
    index < selector.length &&
    !isWhitespace(selector.charCodeAt(index)) &&
    selector.charCodeAt(index) !== 0x5d
  ) {
    index += 1;
  }
  if (index === start) return { ok: false, at: start };
  return { ok: true, value: selector.slice(start, index), next: index };
}

function parseCompound(
  selector: string,
  start: number,
):
  | { ok: true; compound: CompoundSelector; next: number }
  | { ok: false; reason: string; at: number } {
  let index = start;
  let tag: string | null = null;
  const classes: string[] = [];
  let id: string | null = null;
  const attributes: AttributeSelector[] = [];

  const code = selector.charCodeAt(index);
  if (code === 0x2a) {
    tag = '*';
    index += 1;
  } else if (isIdentStart(code)) {
    const ident = readIdent(selector, index);
    if (!ident.ok) return { ok: false, reason: 'invalid tag name', at: ident.at };
    tag = ident.value;
    index = ident.next;
  }

  while (index < selector.length) {
    const marker = selector.charCodeAt(index);
    if (marker === 0x2e || marker === 0x23) {
      const ident = readIdent(selector, index + 1);
      if (!ident.ok) return { ok: false, reason: 'invalid class or id', at: ident.at };
      if (marker === 0x2e) classes.push(ident.value);
      else id = ident.value;
      index = ident.next;
      continue;
    }
    if (marker === 0x5b) {
      index += 1;
      index = skipWhitespace(selector, index);
      const name = readIdent(selector, index);
      if (!name.ok) return { ok: false, reason: 'invalid attribute name', at: name.at };
      index = skipWhitespace(selector, name.next);
      if (index >= selector.length) {
        return { ok: false, reason: 'unterminated attribute selector', at: index };
      }
      if (selector.charCodeAt(index) === 0x5d) {
        attributes.push({ name: name.value, operator: 'exists' });
        index += 1;
        continue;
      }
      let operator: AttributeOperator;
      const opCode = selector.charCodeAt(index);
      if (opCode === 0x3d) {
        operator = 'equals';
        index += 1;
      } else if (
        (opCode === 0x2a || opCode === 0x5e || opCode === 0x24) &&
        selector.charCodeAt(index + 1) === 0x3d
      ) {
        operator = opCode === 0x2a ? 'contains' : opCode === 0x5e ? 'startsWith' : 'endsWith';
        index += 2;
      } else {
        return { ok: false, reason: 'unsupported attribute operator', at: index };
      }
      index = skipWhitespace(selector, index);
      const value = readAttributeValue(selector, index);
      if (!value.ok) return { ok: false, reason: 'invalid attribute value', at: value.at };
      index = skipWhitespace(selector, value.next);
      if (index >= selector.length || selector.charCodeAt(index) !== 0x5d) {
        return { ok: false, reason: 'unterminated attribute selector', at: index };
      }
      attributes.push({ name: name.value, operator, value: value.value });
      index += 1;
      continue;
    }
    break;
  }

  if (tag === null && id === null && classes.length === 0 && attributes.length === 0) {
    return { ok: false, reason: 'empty compound selector', at: start };
  }
  return {
    ok: true,
    compound: { tag, id, classes, attributes },
    next: index,
  };
}

/**
 * Parses a selector into groups. Rejects everything outside the documented
 * subset so the matcher (not a third-party selector engine) decides what runs.
 */
export function parseSelector(selector: string): SelectorParseResult {
  if (selector.length === 0) return { ok: false, reason: 'empty selector', at: 0 };
  if (selector.length > RECIPE_LIMITS.selectorLength) {
    return { ok: false, reason: 'selector too long', at: 0 };
  }
  const groups: SelectorGroup[] = [];
  let compounds: CompoundSelector[] = [];
  let combinators: SelectorCombinator[] = [];
  let index = 0;
  let steps = 0;

  while (index < selector.length) {
    index = skipWhitespace(selector, index);
    if (index >= selector.length) break;
    if (selector.charCodeAt(index) === 0x2c) {
      return { ok: false, reason: 'empty selector group', at: index };
    }
    const compound = parseCompound(selector, index);
    if (!compound.ok) return compound;
    compounds.push(compound.compound);
    steps += 1;
    if (steps > RECIPE_LIMITS.selectorSteps) {
      return { ok: false, reason: 'selector has too many steps', at: index };
    }
    index = compound.next;

    const beforeWhitespace = index;
    index = skipWhitespace(selector, index);
    const hadWhitespace = index > beforeWhitespace;
    if (index >= selector.length) break;
    const code = selector.charCodeAt(index);
    if (code === 0x2c) {
      groups.push({ compounds, combinators });
      compounds = [];
      combinators = [];
      index += 1;
      continue;
    }
    if (code === 0x3e) {
      combinators.push('child');
      index = skipWhitespace(selector, index + 1);
      if (index >= selector.length) return { ok: false, reason: 'dangling combinator', at: index };
      continue;
    }
    if (hadWhitespace) {
      combinators.push('descendant');
      continue;
    }
    return { ok: false, reason: 'unsupported selector syntax', at: index };
  }

  if (compounds.length === 0) return { ok: false, reason: 'empty selector', at: index };
  groups.push({ compounds, combinators });
  return { ok: true, groups };
}

function attributeMatches(element: HTMLElement, attribute: AttributeSelector): boolean {
  const value = element.getAttribute(attribute.name);
  if (attribute.operator === 'exists') return value !== undefined;
  if (value === undefined || attribute.value === undefined) return false;
  switch (attribute.operator) {
    case 'equals':
      return value === attribute.value;
    case 'contains':
      return value.includes(attribute.value);
    case 'startsWith':
      return value.startsWith(attribute.value);
    case 'endsWith':
      return value.endsWith(attribute.value);
  }
  return false;
}

function elementMatches(element: HTMLElement, compound: CompoundSelector): boolean {
  if (compound.tag !== null && compound.tag !== '*') {
    if (element.tagName.toLowerCase() !== compound.tag) return false;
  }
  if (compound.id !== null && element.getAttribute('id') !== compound.id) return false;
  for (const className of compound.classes) {
    if (!element.classList.contains(className)) return false;
  }
  for (const attribute of compound.attributes) {
    if (!attributeMatches(element, attribute)) return false;
  }
  return true;
}

function parentElement(element: HTMLElement): HTMLElement | null {
  const parent = element.parentNode;
  if (parent === null || parent.nodeType !== NodeType.ELEMENT_NODE) return null;
  return parent;
}

function matchesGroup(element: HTMLElement, group: SelectorGroup): boolean {
  let index = group.compounds.length - 1;
  const last = group.compounds[index];
  if (last === undefined || !elementMatches(element, last)) return false;
  let node: HTMLElement | null = element;
  while (index > 0) {
    const combinator = group.combinators[index - 1];
    const next = group.compounds[index - 1];
    if (combinator === undefined || next === undefined || node === null) return false;
    if (combinator === 'child') {
      node = parentElement(node);
      if (node === null || !elementMatches(node, next)) return false;
    } else {
      let ancestor = parentElement(node);
      while (ancestor !== null && !elementMatches(ancestor, next)) {
        ancestor = parentElement(ancestor);
      }
      if (ancestor === null) return false;
      node = ancestor;
    }
    index -= 1;
  }
  return true;
}

function matchesAny(element: HTMLElement, groups: readonly SelectorGroup[]): boolean {
  for (const group of groups) {
    if (matchesGroup(element, group)) return true;
  }
  return false;
}

export interface SelectorResult {
  readonly elements: readonly HTMLElement[];
  /** True when a bound stopped the walk before the tree ended. */
  readonly truncated: boolean;
}

function elementChildren(element: HTMLElement): readonly HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const child of element.childNodes) {
    if (child.nodeType === NodeType.ELEMENT_NODE) out.push(child as HTMLElement);
  }
  return out;
}

/**
 * Selects matching elements from `root`, in document order, bounded by node
 * count and result count. `includeRoot` lets a map selector match the item
 * element itself.
 */
export function selectElements(
  root: HTMLElement,
  groups: readonly SelectorGroup[],
  includeRoot: boolean,
  maxResults: number = RECIPE_LIMITS.items,
): SelectorResult {
  const elements: HTMLElement[] = [];
  let visited = 0;
  let truncated = false;
  const stack: HTMLElement[] = [];
  if (includeRoot) stack.push(root);
  const children = elementChildren(root);
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const child = children[index];
    if (child !== undefined) stack.push(child);
  }
  while (stack.length > 0) {
    const element = stack.pop();
    if (element === undefined) break;
    visited += 1;
    if (visited > RECIPE_LIMITS.selectorNodes) {
      truncated = true;
      break;
    }
    if (matchesAny(element, groups)) {
      elements.push(element);
      if (elements.length > maxResults) {
        truncated = true;
        break;
      }
    }
    const nested = elementChildren(element);
    for (let index = nested.length - 1; index >= 0; index -= 1) {
      const child = nested[index];
      if (child !== undefined) stack.push(child);
    }
  }
  return { elements, truncated };
}
