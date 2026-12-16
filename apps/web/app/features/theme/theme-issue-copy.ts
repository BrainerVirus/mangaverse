import { msg } from '@lingui/core/macro';
import { i18n } from '@/i18n/runtime';

import type { ThemeValidationIssue } from './theme-definition.js';

/**
 * The sentence an issue shows, in the active catalog, chosen by its stable code.
 * An issue without a code the editor words (a structural `schema` issue) keeps
 * the validator's own text.
 */
export function themeIssueStatement(issue: ThemeValidationIssue): string {
  switch (issue.code) {
    case 'unknown-key': {
      const key = issue.subject ?? '';
      return i18n._(msg({ id: 'theme.issue.unknownKey', message: `Unrecognized key: ${key}` }));
    }
    case 'css-color':
      return i18n._(msg({ id: 'theme.issue.cssColor', message: 'Must be a CSS Color 4 value.' }));
    case 'shadow':
      return i18n._(
        msg({ id: 'theme.issue.shadow', message: 'Must be a box-shadow of lengths and colors.' }),
      );
    case 'radius':
      return i18n._(msg({ id: 'theme.issue.radius', message: 'Must be a px or rem length.' }));
    case 'edge-width':
      return i18n._(msg({ id: 'theme.issue.edgeWidth', message: 'Must be 0.5px to 4px.' }));
    case 'built-in-id': {
      const id = issue.subject ?? '';
      return i18n._(
        msg({
          id: 'theme.issue.builtInId',
          message: `Built-in theme id "${id}" cannot be imported; use a custom:<id> id.`,
        }),
      );
    }
    case 'custom-id':
      return i18n._(
        msg({ id: 'theme.issue.customId', message: 'Imported themes must use a custom:<id> id.' }),
      );
    default:
      return issue.message;
  }
}

/** `path: statement`, or the statement alone for a document-level issue. */
export function themeIssueText(issue: ThemeValidationIssue): string {
  const statement = themeIssueStatement(issue);
  return issue.path === '' ? statement : `${issue.path}: ${statement}`;
}
