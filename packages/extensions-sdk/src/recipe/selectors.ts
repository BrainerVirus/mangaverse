import { type HTMLElement, type Node, NodeType } from 'node-html-parser';

import { RECIPE_LIMITS } from './constants.js';

/**
 * A small CSS selector subset, parsed and matched here rather than handed to
 * the HTML parser's selector engine. Recipes are untrusted.
 *
 * v1 (the default, frozen) supports tag names, `*`, `.class`, `#id`, `[attr]`,
 * `[attr=value]`, `[attr*=value]`, `[attr^=value]`, `[attr$=value]`, comma
 * groups, descendant (space) and child (`>`).
 *
 * v2 (`{ extended: true }`) adds adjacent/general sibling combinators (`+`/`~`)
 * and four bounded pseudo-classes:
 * - `:not(<compound>)` — a single compound without pseudo-classes or combinators
 * - `:nth-child(<n>|odd|even|An+B)` — 1-based element sibling position
 * - `:contains("text"|text)` — literal case-sensitive descendant text
 * - `:has(<compound>)` — one bounded descendant matching that compound
 *
 * Nested/recursive pseudo-classes are rejected at parse time. Every walk shares
 * one node budget (`selectorNodes`) and one text-character budget
 * (`selectorTextChars`) across the outer traversal and every inner predicate;
 * inner predicates never reset a cap.
 */
type AttributeOperator = 'exists' | 'equals' | 'contains' | 'startsWith' | 'endsWith';

interface AttributeSelector {
  readonly name: string;
  readonly operator: AttributeOperator;
  readonly value?: string;
}

type NthFormula =
  | { readonly kind: 'index'; readonly index: number }
  | { readonly kind: 'odd' }
  | { readonly kind: 'even' }
  | { readonly kind: 'anb'; readonly a: number; readonly b: number };

type SelectorPseudo =
  | { readonly kind: 'not'; readonly compound: CompoundSelector }
  | { readonly kind: 'nth-child'; readonly formula: NthFormula }
  | { readonly kind: 'contains'; readonly text: string }
  | { readonly kind: 'has'; readonly compound: CompoundSelector };

interface CompoundSelector {
  readonly tag: string | null;
  readonly id: string | null;
  readonly classes: readonly string[];
  readonly attributes: readonly AttributeSelector[];
  readonly pseudos: readonly SelectorPseudo[];
}

type SelectorCombinator = 'descendant' | 'child' | 'adjacent' | 'sibling';

export interface SelectorGroup {
  readonly compounds: readonly CompoundSelector[];
  /** `combinators[i]` joins `compounds[i]` and `compounds[i + 1]`. */
  readonly combinators: readonly SelectorCombinator[];
}

export type SelectorParseResult =
  | { readonly ok: true; readonly groups: readonly SelectorGroup[] }
  | { readonly ok: false; readonly reason: string; readonly at: number };

export interface SelectorParseOptions {
  /** Accept the v2 additions. Defaults to false so v1 stays frozen. */
  readonly extended?: boolean;
}

interface ParseState {
  readonly extended: boolean;
  pseudos: number;
}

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

function parseNthFormula(raw: string): NthFormula | undefined {
  let formula = '';
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index);
    if (!isWhitespace(code)) formula += raw.charAt(index).toLowerCase();
  }
  if (formula.length === 0) return undefined;
  if (formula === 'odd') return { kind: 'odd' };
  if (formula === 'even') return { kind: 'even' };
  let allDigits = true;
  for (let index = 0; index < formula.length; index += 1) {
    const code = formula.charCodeAt(index);
    if (code < 0x30 || code > 0x39) {
      allDigits = false;
      break;
    }
  }
  if (allDigits) {
    if (formula.length > 9) return undefined;
    const index = Number(formula);
    if (!Number.isSafeInteger(index) || index < 1) return undefined;
    return { kind: 'index', index };
  }
  const nIndex = formula.indexOf('n');
  if (nIndex < 0 || formula.indexOf('n', nIndex + 1) >= 0) return undefined;
  const aText = formula.slice(0, nIndex);
  const bText = formula.slice(nIndex + 1);
  let a: number;
  if (aText === '' || aText === '+') a = 1;
  else if (aText === '-') a = -1;
  else {
    if (aText.length > 5) return undefined;
    const digits = aText.startsWith('+') || aText.startsWith('-') ? aText.slice(1) : aText;
    if (digits.length === 0) return undefined;
    for (let index = 0; index < digits.length; index += 1) {
      const code = digits.charCodeAt(index);
      if (code < 0x30 || code > 0x39) return undefined;
    }
    a = Number(aText);
    if (!Number.isSafeInteger(a) || a === 0) return undefined;
  }
  let b = 0;
  if (bText.length > 0) {
    if (bText.charCodeAt(0) !== 0x2b && bText.charCodeAt(0) !== 0x2d) return undefined;
    if (bText.length > 6) return undefined;
    for (let index = 1; index < bText.length; index += 1) {
      const code = bText.charCodeAt(index);
      if (code < 0x30 || code > 0x39) return undefined;
    }
    b = Number(bText);
    if (!Number.isSafeInteger(b)) return undefined;
  }
  return { kind: 'anb', a, b };
}

function parseRestrictedCompound(
  selector: string,
  start: number,
  state: ParseState,
):
  | { ok: true; compound: CompoundSelector; next: number }
  | { ok: false; reason: string; at: number } {
  const parsed = parseCompound(selector, start, state, false);
  if (!parsed.ok) return parsed;
  if (
    parsed.compound.tag === null &&
    parsed.compound.id === null &&
    parsed.compound.classes.length === 0 &&
    parsed.compound.attributes.length === 0
  ) {
    return { ok: false, reason: 'empty pseudo-class argument', at: start };
  }
  return parsed;
}

function readContainsArgument(
  selector: string,
  start: number,
): { ok: true; text: string; next: number } | { ok: false; reason: string; at: number } {
  if (start >= selector.length) {
    return { ok: false, reason: 'unterminated :contains argument', at: start };
  }
  const quote = selector.charCodeAt(start);
  if (quote === 0x22 || quote === 0x27) {
    let text = '';
    let index = start + 1;
    while (index < selector.length) {
      const code = selector.charCodeAt(index);
      if (code === quote) {
        index += 1;
        const after = skipWhitespace(selector, index);
        if (after >= selector.length || selector.charCodeAt(after) !== 0x29) {
          return { ok: false, reason: 'unterminated :contains argument', at: index };
        }
        if (text.length === 0) {
          return { ok: false, reason: 'empty :contains argument', at: start };
        }
        return { ok: true, text, next: after + 1 };
      }
      if (code === 0x5c) {
        index += 1;
        if (index >= selector.length) {
          return { ok: false, reason: 'unterminated :contains escape', at: index };
        }
        text += selector.charAt(index);
        index += 1;
        continue;
      }
      text += selector.charAt(index);
      index += 1;
    }
    return { ok: false, reason: 'unterminated :contains argument', at: start };
  }
  let index = start;
  while (index < selector.length && selector.charCodeAt(index) !== 0x29) index += 1;
  if (index >= selector.length) {
    return { ok: false, reason: 'unterminated :contains argument', at: start };
  }
  const text = selector.slice(start, index).trim();
  if (text.length === 0) {
    return { ok: false, reason: 'empty :contains argument', at: start };
  }
  return { ok: true, text, next: index + 1 };
}

function parsePseudo(
  selector: string,
  start: number,
  state: ParseState,
): { ok: true; pseudo: SelectorPseudo; next: number } | { ok: false; reason: string; at: number } {
  if (!state.extended) {
    return { ok: false, reason: 'unsupported selector syntax', at: start };
  }
  const ident = readIdent(selector, start + 1);
  if (!ident.ok) return { ok: false, reason: 'invalid pseudo-class', at: ident.at };
  let index = ident.next;
  if (index >= selector.length || selector.charCodeAt(index) !== 0x28) {
    return { ok: false, reason: 'pseudo-class requires parentheses', at: index };
  }
  index += 1;
  index = skipWhitespace(selector, index);
  let pseudo: SelectorPseudo;
  if (ident.value === 'not') {
    const inner = parseRestrictedCompound(selector, index, state);
    if (!inner.ok) return inner;
    index = skipWhitespace(selector, inner.next);
    if (index >= selector.length || selector.charCodeAt(index) !== 0x29) {
      return { ok: false, reason: 'unterminated :not argument', at: index };
    }
    index += 1;
    pseudo = { kind: 'not', compound: inner.compound };
  } else if (ident.value === 'has') {
    const inner = parseRestrictedCompound(selector, index, state);
    if (!inner.ok) return inner;
    index = skipWhitespace(selector, inner.next);
    if (index >= selector.length || selector.charCodeAt(index) !== 0x29) {
      return { ok: false, reason: 'unterminated :has argument', at: index };
    }
    index += 1;
    pseudo = { kind: 'has', compound: inner.compound };
  } else if (ident.value === 'nth-child') {
    const close = selector.indexOf(')', index);
    if (close < 0) {
      return { ok: false, reason: 'unterminated :nth-child argument', at: index };
    }
    const formula = parseNthFormula(selector.slice(index, close));
    if (formula === undefined) {
      return { ok: false, reason: 'unsupported :nth-child formula', at: index };
    }
    index = close + 1;
    pseudo = { kind: 'nth-child', formula };
  } else if (ident.value === 'contains') {
    const argument = readContainsArgument(selector, index);
    if (!argument.ok) return argument;
    index = argument.next;
    pseudo = { kind: 'contains', text: argument.text };
  } else {
    return { ok: false, reason: 'unsupported pseudo-class', at: start };
  }
  state.pseudos += 1;
  if (state.pseudos > RECIPE_LIMITS.selectorPseudos) {
    return { ok: false, reason: 'selector has too many pseudo-classes', at: start };
  }
  return { ok: true, pseudo, next: index };
}

function parseCompound(
  selector: string,
  start: number,
  state: ParseState,
  allowPseudos: boolean,
):
  | { ok: true; compound: CompoundSelector; next: number }
  | { ok: false; reason: string; at: number } {
  let index = start;
  let tag: string | null = null;
  const classes: string[] = [];
  let id: string | null = null;
  const attributes: AttributeSelector[] = [];
  const pseudos: SelectorPseudo[] = [];
  let compoundPseudos = 0;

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
    if (marker === 0x3a) {
      if (!allowPseudos || !state.extended) {
        return { ok: false, reason: 'unsupported selector syntax', at: index };
      }
      const pseudo = parsePseudo(selector, index, state);
      if (!pseudo.ok) return pseudo;
      compoundPseudos += 1;
      if (compoundPseudos > RECIPE_LIMITS.selectorPseudosPerCompound) {
        return { ok: false, reason: 'compound has too many pseudo-classes', at: index };
      }
      pseudos.push(pseudo.pseudo);
      index = pseudo.next;
      continue;
    }
    break;
  }

  if (tag === null && id === null && classes.length === 0 && attributes.length === 0) {
    return { ok: false, reason: 'empty compound selector', at: start };
  }
  return {
    ok: true,
    compound: { tag, id, classes, attributes, pseudos },
    next: index,
  };
}

/**
 * Parses a selector into groups. Rejects everything outside the documented
 * subset so the matcher (not a third-party selector engine) decides what runs.
 */
export function parseSelector(
  selector: string,
  options: SelectorParseOptions = {},
): SelectorParseResult {
  if (selector.length === 0) return { ok: false, reason: 'empty selector', at: 0 };
  if (selector.length > RECIPE_LIMITS.selectorLength) {
    return { ok: false, reason: 'selector too long', at: 0 };
  }
  const state: ParseState = { extended: options.extended === true, pseudos: 0 };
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
    const compound = parseCompound(selector, index, state, true);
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
    if (state.extended && code === 0x2b) {
      combinators.push('adjacent');
      index = skipWhitespace(selector, index + 1);
      if (index >= selector.length) return { ok: false, reason: 'dangling combinator', at: index };
      continue;
    }
    if (state.extended && code === 0x7e) {
      combinators.push('sibling');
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

interface MatchBudget {
  nodes: number;
  textChars: number;
  exhausted: boolean;
}

interface SiblingInfo {
  readonly elements: readonly HTMLElement[];
  readonly index: number;
}

interface MatchState {
  readonly budget: MatchBudget;
  readonly countVisits: boolean;
  readonly siblings: WeakMap<HTMLElement, SiblingInfo>;
}

function consumeNode(state: MatchState): boolean {
  if (state.budget.exhausted) return false;
  if (!state.countVisits) return true;
  if (state.budget.nodes <= 0) {
    state.budget.exhausted = true;
    return false;
  }
  state.budget.nodes -= 1;
  return true;
}

function consumeOuterNode(state: MatchState): boolean {
  if (state.budget.exhausted) return false;
  if (state.budget.nodes <= 0) {
    state.budget.exhausted = true;
    return false;
  }
  state.budget.nodes -= 1;
  return true;
}

function parentElement(element: HTMLElement): HTMLElement | null {
  const parent = element.parentNode;
  if (parent === null || parent.nodeType !== NodeType.ELEMENT_NODE || parent.tagName === null) {
    return null;
  }
  return parent;
}

function elementChildren(element: HTMLElement): readonly HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const child of element.childNodes) {
    if (child.nodeType === NodeType.ELEMENT_NODE) out.push(child as HTMLElement);
  }
  return out;
}

function siblingInfoFor(element: HTMLElement, state: MatchState): SiblingInfo | undefined {
  const cached = state.siblings.get(element);
  if (cached !== undefined) return cached;
  // Allow the synthetic document root container (tagName === null) so top-level
  // fragment elements still enumerate their siblings for +, ~ and :nth-child().
  const rawParent = element.parentNode;
  const parent =
    rawParent !== null && rawParent.nodeType === NodeType.ELEMENT_NODE ? rawParent : null;
  if (parent === null) {
    const info: SiblingInfo = { elements: [element], index: 0 };
    state.siblings.set(element, info);
    return info;
  }
  const elements: HTMLElement[] = [];
  let found = -1;
  for (const child of parent.childNodes) {
    if (child.nodeType !== NodeType.ELEMENT_NODE) continue;
    if (!consumeNode(state)) return undefined;
    if (child === element) found = elements.length;
    elements.push(child as HTMLElement);
  }
  if (found < 0) found = 0;
  for (let index = 0; index < elements.length; index += 1) {
    const sibling = elements[index];
    if (sibling !== undefined) state.siblings.set(sibling, { elements, index });
  }
  return state.siblings.get(element);
}

function nthFormulaMatches(formula: NthFormula, position: number): boolean {
  switch (formula.kind) {
    case 'index':
      return position === formula.index;
    case 'odd':
      return position % 2 === 1;
    case 'even':
      return position % 2 === 0;
    case 'anb': {
      const delta = position - formula.b;
      if (delta % formula.a !== 0) return false;
      const k = delta / formula.a;
      return Number.isInteger(k) && k >= 0;
    }
  }
}

function containsText(element: HTMLElement, needle: string, state: MatchState): boolean {
  let tail = '';
  const stack: Node[] = [];
  for (let index = element.childNodes.length - 1; index >= 0; index -= 1) {
    const first = element.childNodes[index];
    if (first !== undefined) stack.push(first);
  }
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    if (!consumeNode(state)) return false;
    if (current.nodeType === NodeType.TEXT_NODE) {
      const text = current.text;
      if (text.length === 0) continue;
      if (state.budget.textChars <= 0) {
        state.budget.exhausted = true;
        return false;
      }
      if (text.length > state.budget.textChars) {
        // A single hostile text node cannot make the predicate scan unbounded text.
        state.budget.exhausted = true;
        return false;
      }
      state.budget.textChars -= text.length;
      const windowText = tail + text;
      if (windowText.includes(needle)) return true;
      const keep = needle.length - 1;
      tail = keep > 0 ? windowText.slice(Math.max(0, windowText.length - keep)) : '';
      continue;
    }
    if (current.nodeType === NodeType.ELEMENT_NODE) {
      for (let index = current.childNodes.length - 1; index >= 0; index -= 1) {
        const child = current.childNodes[index];
        if (child !== undefined) stack.push(child);
      }
    }
  }
  return false;
}

function elementMatches(
  element: HTMLElement,
  compound: CompoundSelector,
  state: MatchState,
): boolean {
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
  for (const pseudo of compound.pseudos) {
    if (state.budget.exhausted) return false;
    switch (pseudo.kind) {
      case 'not':
        if (elementMatches(element, pseudo.compound, state)) return false;
        break;
      case 'nth-child': {
        const info = siblingInfoFor(element, state);
        if (info === undefined) return false;
        if (!nthFormulaMatches(pseudo.formula, info.index + 1)) return false;
        break;
      }
      case 'contains':
        if (!containsText(element, pseudo.text, state)) return false;
        break;
      case 'has': {
        let matched = false;
        const stack: HTMLElement[] = [];
        const children = elementChildren(element);
        for (let index = children.length - 1; index >= 0; index -= 1) {
          const child = children[index];
          if (child !== undefined) stack.push(child);
        }
        while (stack.length > 0) {
          const candidate = stack.pop();
          if (candidate === undefined) break;
          if (!consumeNode(state)) return false;
          if (elementMatches(candidate, pseudo.compound, state)) {
            matched = true;
            break;
          }
          const nested = elementChildren(candidate);
          for (let index = nested.length - 1; index >= 0; index -= 1) {
            const child = nested[index];
            if (child !== undefined) stack.push(child);
          }
        }
        if (!matched) return false;
        break;
      }
    }
  }
  return true;
}

function matchesGroup(element: HTMLElement, group: SelectorGroup, state: MatchState): boolean {
  let index = group.compounds.length - 1;
  const last = group.compounds[index];
  if (last === undefined || !elementMatches(element, last, state)) return false;
  let node: HTMLElement | null = element;
  while (index > 0) {
    const combinator = group.combinators[index - 1];
    const next = group.compounds[index - 1];
    if (combinator === undefined || next === undefined || node === null) return false;
    if (state.budget.exhausted) return false;
    if (combinator === 'child') {
      if (!consumeNode(state)) return false;
      node = parentElement(node);
      if (node === null || !elementMatches(node, next, state)) return false;
    } else if (combinator === 'adjacent' || combinator === 'sibling') {
      const info = siblingInfoFor(node, state);
      if (info === undefined) return false;
      if (combinator === 'adjacent') {
        if (info.index === 0) return false;
        const previous = info.elements[info.index - 1];
        if (previous === undefined) return false;
        if (!consumeNode(state)) return false;
        if (!elementMatches(previous, next, state)) return false;
        node = previous;
      } else {
        let matched: HTMLElement | null = null;
        for (let siblingIndex = info.index - 1; siblingIndex >= 0; siblingIndex -= 1) {
          if (!consumeNode(state)) return false;
          const candidate = info.elements[siblingIndex];
          if (candidate === undefined) continue;
          if (elementMatches(candidate, next, state)) {
            matched = candidate;
            break;
          }
        }
        if (matched === null) return false;
        node = matched;
      }
    } else {
      let ancestor = parentElement(node);
      while (ancestor !== null) {
        if (!consumeNode(state)) return false;
        if (elementMatches(ancestor, next, state)) break;
        ancestor = parentElement(ancestor);
      }
      if (ancestor === null) return false;
      node = ancestor;
    }
    index -= 1;
  }
  return true;
}

function matchesAny(
  element: HTMLElement,
  groups: readonly SelectorGroup[],
  state: MatchState,
): boolean {
  for (const group of groups) {
    if (state.budget.exhausted) return false;
    if (matchesGroup(element, group, state)) return true;
  }
  return false;
}

export interface SelectorResult {
  readonly elements: readonly HTMLElement[];
  /** True when a bound (budget or result cap) stopped the walk before the tree ended. */
  readonly truncated: boolean;
  /** True when the node/text budget was exhausted (distinct from a result cap). */
  readonly budgetExceeded: boolean;
}

export interface SelectElementsOptions {
  /** Count matcher work against the shared budget (v2 selectors). */
  readonly extended?: boolean;
}

/**
 * Selects matching elements from `root`, in document order, bounded by node
 * count and result count. `includeRoot` lets a map selector match the item
 * element itself. One budget is shared across the outer walk and every nested
 * predicate (`:not`/`:has`/sibling/nth-child/contains) for the whole call.
 */
function groupsUseExtendedFeatures(groups: readonly SelectorGroup[]): boolean {
  for (const group of groups) {
    for (const combinator of group.combinators) {
      if (combinator === 'adjacent' || combinator === 'sibling') return true;
    }
    for (const compound of group.compounds) {
      if (compound.pseudos.length > 0) return true;
    }
  }
  return false;
}

export function selectElements(
  root: HTMLElement,
  groups: readonly SelectorGroup[],
  includeRoot: boolean,
  maxResults: number = RECIPE_LIMITS.items,
  options: SelectElementsOptions = {},
): SelectorResult {
  const elements: HTMLElement[] = [];
  let truncated = false;
  let budgetExceeded = false;
  const state: MatchState = {
    budget: {
      nodes: RECIPE_LIMITS.selectorNodes,
      textChars: RECIPE_LIMITS.selectorTextChars,
      exhausted: false,
    },
    countVisits: options.extended === true || groupsUseExtendedFeatures(groups),
    siblings: new WeakMap(),
  };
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
    if (!consumeOuterNode(state)) {
      truncated = true;
      budgetExceeded = true;
      break;
    }
    if (matchesAny(element, groups, state)) {
      elements.push(element);
      if (elements.length > maxResults) {
        truncated = true;
        break;
      }
    }
    if (state.budget.exhausted) {
      truncated = true;
      budgetExceeded = true;
      break;
    }
    const nested = elementChildren(element);
    for (let index = nested.length - 1; index >= 0; index -= 1) {
      const child = nested[index];
      if (child !== undefined) stack.push(child);
    }
  }
  return { elements, truncated, budgetExceeded };
}
