/**
 * Conservative structural validation for a pinned read-only GraphQL query
 * document (proposal §4 / §A.5 T4). This is not a general GraphQL parser: it
 * tokenizes strings, block strings and `#` comments correctly, then rejects the
 * constructs a recipe transport must never send: mutations, subscriptions,
 * fragment definitions/spreads/inline fragments, introspection fields, multiple
 * operations and batching. The same validator guards the recipe schema, the
 * host plan and desktop main policy so no layer relies on another's parse.
 */

function isGraphqlDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replaces GraphQL single-line strings, block strings and `#` comments with
 * whitespace while preserving all code tokens. Returns undefined for an
 * unterminated or malformed string literal.
 */
export function stripGraphqlStringsAndComments(document: string): string | undefined {
  let out = '';
  let index = 0;
  const length = document.length;
  while (index < length) {
    const char = document[index];
    if (char === '#') {
      index += 1;
      while (index < length && document[index] !== '\n' && document[index] !== '\r') {
        index += 1;
      }
      out += ' ';
      continue;
    }
    if (char === '"') {
      if (document.startsWith('"""', index)) {
        index += 3;
        let closed = false;
        while (index < length) {
          // In a block string `\"""` escapes a triple quote per the GraphQL spec.
          if (document[index] === '\\' && document.startsWith('"""', index + 1)) {
            index += 4;
            continue;
          }
          if (document.startsWith('"""', index)) {
            index += 3;
            closed = true;
            break;
          }
          index += 1;
        }
        if (!closed) return undefined;
      } else {
        index += 1;
        let closed = false;
        while (index < length) {
          const current = document[index];
          if (current === '\\') {
            if (index + 1 >= length) return undefined;
            index += 2;
            continue;
          }
          if (current === '\n' || current === '\r') return undefined;
          if (current === '"') {
            index += 1;
            closed = true;
            break;
          }
          index += 1;
        }
        if (!closed) return undefined;
      }
      out += ' ';
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

function dotTokenProblem(code: string): string | undefined {
  for (let index = 0; index < code.length; index += 1) {
    if (code[index] !== '.') continue;
    if (code.startsWith('...', index)) {
      return 'must not use fragment spreads or inline fragments';
    }
    const before = index > 0 ? code.charCodeAt(index - 1) : 0;
    const after = index + 1 < code.length ? code.charCodeAt(index + 1) : 0;
    if (!isGraphqlDigit(before) || !isGraphqlDigit(after)) {
      return 'must not contain malformed dot tokens or fragment spreads';
    }
  }
  return undefined;
}

/** Variable reference names (`$name`) outside strings and comments. */
export function graphqlDocumentVariableNames(document: string): readonly string[] {
  const code = stripGraphqlStringsAndComments(document);
  if (code === undefined) return [];
  const names: string[] = [];
  for (const match of code.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)) {
    const name = match[1];
    if (name !== undefined) names.push(name);
  }
  return names;
}

/**
 * Returns a problem message for a pinned document that is not a single
 * read-only named query, or undefined when it is structurally acceptable.
 */
export function readOnlyGraphqlDocumentProblem(
  document: string,
  operationName: string,
): string | undefined {
  const code = stripGraphqlStringsAndComments(document);
  if (code === undefined) return 'must be a complete GraphQL query document';
  const trimmed = code.trim();
  if (trimmed.length === 0) return 'must be a complete GraphQL query document';
  if (trimmed.startsWith('[')) return 'must not be a batched query';
  const spreadProblem = dotTokenProblem(code);
  if (spreadProblem !== undefined) return spreadProblem;
  // Variable names are not operation keywords: `$query` must not count as a
  // second `query` definition and `$mutation` is not a mutation.
  const withoutVariables = code.replace(/\$[A-Za-z_][A-Za-z0-9_]*/g, '$var');
  if (!new RegExp(`^query\\s+${escapeRegExp(operationName)}\\b`).test(withoutVariables.trim())) {
    return `must start with the named query "${operationName}"`;
  }
  if (/\b(mutation|subscription|fragment)\b/.test(withoutVariables)) {
    return 'must be a single read-only query without mutation, subscription or fragment definitions';
  }
  if (/__(schema|type|typename)\b/.test(withoutVariables)) {
    return 'must not request GraphQL introspection fields';
  }
  const queryDefinitions = withoutVariables.match(/\bquery\b/g) ?? [];
  if (queryDefinitions.length !== 1) {
    return 'must contain exactly one query operation';
  }
  return undefined;
}
