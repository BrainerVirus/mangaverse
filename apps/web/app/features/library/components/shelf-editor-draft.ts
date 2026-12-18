import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import {
  LIBRARY_SHELF_UNREAD_MAX,
  LIBRARY_VIEW_NAME_MAX_LENGTH,
  toCategoryId,
  toProviderId,
  validateLibraryShelfPredicate,
  type LibrarySavedView,
  type LibraryShelfMatch,
  type LibraryShelfPredicate,
  type LibraryShelfRule,
  type LibraryShelfRuleField,
  type LibraryStatus,
} from '@app/shared';

export type DraftRule = (
  | { readonly field: 'query'; readonly op: 'contains'; readonly value: string }
  | {
      readonly field: 'category';
      readonly op: 'in' | 'not_in';
      readonly values: readonly string[];
    }
  | {
      readonly field: 'status';
      readonly op: 'in' | 'not_in';
      readonly values: readonly LibraryStatus[];
    }
  | { readonly field: 'favorite'; readonly op: 'is'; readonly value: boolean }
  | {
      readonly field: 'provider';
      readonly op: 'in' | 'not_in';
      readonly values: readonly string[];
    }
  | { readonly field: 'unreadCount'; readonly op: 'gte' | 'lte'; readonly value: string }
  | { readonly field: 'progress'; readonly op: 'gte' | 'lte'; readonly value: string }
) & { readonly id: string };

interface DraftState {
  readonly name: string;
  readonly match: LibraryShelfMatch;
  readonly rules: readonly DraftRule[];
  readonly attempted: boolean;
  readonly submitting: boolean;
  readonly error: string | undefined;
}

export const draftReducer = (state: DraftState, patch: Partial<DraftState>): DraftState => ({
  ...state,
  ...patch,
});

let ruleSequence = 0;

function nextRuleId(): string {
  ruleSequence += 1;
  return `rule-${ruleSequence}`;
}

export function defaultRuleFor(field: LibraryShelfRuleField): DraftRule {
  const id = nextRuleId();
  switch (field) {
    case 'query':
      return { id, field: 'query', op: 'contains', value: '' };
    case 'category':
      return { id, field: 'category', op: 'in', values: [] };
    case 'status':
      return { id, field: 'status', op: 'in', values: ['reading'] };
    case 'favorite':
      return { id, field: 'favorite', op: 'is', value: true };
    case 'provider':
      return { id, field: 'provider', op: 'in', values: [] };
    case 'unreadCount':
      return { id, field: 'unreadCount', op: 'gte', value: '1' };
    case 'progress':
      return { id, field: 'progress', op: 'gte', value: '0' };
  }
}

function draftFromRule(rule: LibraryShelfRule): DraftRule {
  const id = nextRuleId();
  switch (rule.field) {
    case 'query':
      return { id, field: 'query', op: 'contains', value: rule.value };
    case 'category':
      return { id, field: 'category', op: rule.op, values: [...rule.values] };
    case 'status':
      return { id, field: 'status', op: rule.op, values: [...rule.values] };
    case 'favorite':
      return { id, field: 'favorite', op: 'is', value: rule.value };
    case 'provider':
      return { id, field: 'provider', op: rule.op, values: [...rule.values] };
    case 'unreadCount':
      return { id, field: 'unreadCount', op: rule.op, value: String(rule.value) };
    case 'progress':
      return { id, field: 'progress', op: rule.op, value: String(rule.value) };
  }
}

export function initialDraft(shelf: LibrarySavedView | undefined): DraftState {
  return shelf === undefined
    ? {
        name: '',
        match: 'all',
        rules: [],
        attempted: false,
        submitting: false,
        error: undefined,
      }
    : {
        name: shelf.name,
        match: shelf.predicate.match,
        rules: shelf.predicate.rules.map(draftFromRule),
        attempted: false,
        submitting: false,
        error: undefined,
      };
}

const SHELF_MESSAGES = {
  emptyName: msg({
    id: 'library.savedViews.emptyName',
    message: 'View name cannot be empty.',
  }),
  nameTooLong: msg({
    id: 'library.shelves.nameTooLong',
    message: 'View name must be at most 64 characters.',
  }),
  ruleQueryRequired: msg({
    id: 'library.shelves.ruleQueryRequired',
    message: 'Enter text to match in the title.',
  }),
  ruleValuesRequired: msg({
    id: 'library.shelves.ruleValuesRequired',
    message: 'Choose at least one option for this rule.',
  }),
  ruleUnreadInvalid: msg({
    id: 'library.shelves.ruleUnreadInvalid',
    message: 'Enter a whole number of unread chapters.',
  }),
  ruleProgressInvalid: msg({
    id: 'library.shelves.ruleProgressInvalid',
    message: 'Enter a whole percentage from 0 to 100.',
  }),
  ruleInvalid: msg({
    id: 'library.shelves.ruleInvalid',
    message: 'Check the shelf rules and try again.',
  }),
} as const satisfies Record<string, MessageDescriptor>;

interface DraftValidation {
  readonly nameError: MessageDescriptor | undefined;
  readonly ruleErrors: readonly (MessageDescriptor | undefined)[];
  readonly predicate: LibraryShelfPredicate | undefined;
  readonly formError: MessageDescriptor | undefined;
}

export function validateShelfDraft(draft: DraftState): DraftValidation {
  const trimmedName = draft.name.trim();
  const nameError =
    trimmedName.length === 0
      ? SHELF_MESSAGES.emptyName
      : trimmedName.length > LIBRARY_VIEW_NAME_MAX_LENGTH
        ? SHELF_MESSAGES.nameTooLong
        : undefined;

  const ruleErrors: (MessageDescriptor | undefined)[] = [];
  const parsedRules: LibraryShelfRule[] = [];
  for (const rule of draft.rules) {
    ruleErrors.push(parseDraftRule(rule, parsedRules));
  }
  const validation =
    nameError === undefined && ruleErrors.every((error) => error === undefined)
      ? validateLibraryShelfPredicate({
          version: 2,
          match: draft.match,
          rules: parsedRules,
        })
      : undefined;
  const predicate = validation?.ok ? validation.value : undefined;
  const formError =
    validation !== undefined && !validation.ok ? SHELF_MESSAGES.ruleInvalid : undefined;
  return { nameError, ruleErrors, predicate, formError };
}

function parseDraftRule(
  rule: DraftRule,
  parsedRules: LibraryShelfRule[],
): MessageDescriptor | undefined {
  switch (rule.field) {
    case 'query': {
      const value = rule.value.trim();
      if (value.length === 0) return SHELF_MESSAGES.ruleQueryRequired;
      parsedRules.push({ field: 'query', op: 'contains', value });
      return undefined;
    }
    case 'category': {
      if (rule.values.length === 0) return SHELF_MESSAGES.ruleValuesRequired;
      parsedRules.push({
        field: 'category',
        op: rule.op,
        values: rule.values.map((id) => toCategoryId(id)),
      });
      return undefined;
    }
    case 'status': {
      if (rule.values.length === 0) return SHELF_MESSAGES.ruleValuesRequired;
      parsedRules.push({ field: 'status', op: rule.op, values: rule.values });
      return undefined;
    }
    case 'favorite':
      parsedRules.push({ field: 'favorite', op: 'is', value: rule.value });
      return undefined;
    case 'provider': {
      if (rule.values.length === 0) return SHELF_MESSAGES.ruleValuesRequired;
      parsedRules.push({
        field: 'provider',
        op: rule.op,
        values: rule.values.map((id) => toProviderId(id)),
      });
      return undefined;
    }
    case 'unreadCount': {
      const raw = rule.value.trim();
      const value = Number(raw);
      if (
        raw.length === 0 ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > LIBRARY_SHELF_UNREAD_MAX
      ) {
        return SHELF_MESSAGES.ruleUnreadInvalid;
      }
      parsedRules.push({ field: 'unreadCount', op: rule.op, value });
      return undefined;
    }
    case 'progress': {
      const raw = rule.value.trim();
      const value = Number(raw);
      if (raw.length === 0 || !Number.isInteger(value) || value < 0 || value > 100) {
        return SHELF_MESSAGES.ruleProgressInvalid;
      }
      parsedRules.push({ field: 'progress', op: rule.op, value });
      return undefined;
    }
  }
}
