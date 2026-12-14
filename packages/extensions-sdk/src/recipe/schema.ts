import type { AppResult } from '@app/shared';
import { err, MAX_LANGUAGE_TAG_LENGTH, normalizeLanguageTag, ok } from '@app/shared';
import * as z from 'zod';

import {
  RECIPE_ALLOWED_HEADERS,
  RECIPE_LIMITS,
  RECIPE_MAP_FIELDS,
  RECIPE_MAX_TIMEOUT_MS,
  RECIPE_OPERATIONS,
  RECIPE_PARAM_TYPES,
  RECIPE_SCHEMA_VERSION,
  RECIPE_TRANSFORMS,
  type RecipeOperationName,
} from './constants.js';
import { isDeclaredRecipeHost, normalizeRecipeDomain } from './domain.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import { parseBoundedJson, utf8ByteLength } from './json.js';
import { isJsonItemPath, isJsonRootPath } from './path.js';
import { parseSelector } from './selectors.js';
import { parseTemplate } from './template.js';

const httpsUrlSchema = z.url({
  protocol: /^https$/,
  error: 'must be an https URL',
});

const rootPathSchema = z
  .string({ error: 'must be a JSON path' })
  .min(1)
  .max(512)
  .refine(isJsonRootPath, {
    error: 'must be a JSON path starting with json (for example json.data[])',
  });

const itemPathSchema = z
  .string({ error: 'must be a JSON path' })
  .min(1)
  .max(512)
  .refine(isJsonItemPath, {
    error: 'must be a JSON path relative to the item (for example title or data[0].id)',
  });

const selectorSchema = z
  .string({ error: 'must be a CSS selector' })
  .min(1)
  .max(RECIPE_LIMITS.selectorLength)
  .refine((value) => parseSelector(value).ok, {
    error: 'must be a supported CSS selector (tag, .class, #id, [attr], >, space, comma)',
  });

const templateSchema = z
  .string({ error: 'must be a template string' })
  .min(1)
  .max(RECIPE_LIMITS.templateLength)
  .refine((value) => parseTemplate(value).ok, { error: 'must contain well-formed {placeholders}' });

const transformSchema = z.enum(RECIPE_TRANSFORMS, {
  error: `must be one of: ${RECIPE_TRANSFORMS.join(', ')}`,
});

const paramNameSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(
    (name) => {
      const parsed = parseTemplate(`{${name}}`);
      return parsed.ok && parsed.names.length === 1 && parsed.names[0] === name;
    },
    { error: 'must be a placeholder name (letters, digits and _, starting with a letter or _)' },
  );

const contextNameSchema = z
  .string()
  .min(1)
  .max(32)
  .refine(
    (name) => {
      const parsed = parseTemplate(`{${name}}`);
      return parsed.ok && parsed.names.length === 1 && parsed.names[0] === name;
    },
    { error: 'must be a placeholder name (letters, digits and _, starting with a letter or _)' },
  );

function isAllDigits(value: string): boolean {
  if (value.length === 0) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x30 || code > 0x39) return false;
  }
  return true;
}

function isSemver(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 3 && parts.every(isAllDigits);
}

function isSlug(value: string): boolean {
  if (value.length === 0 || value.length > 64) return false;
  let previousHyphen = true;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const isLower = code >= 0x61 && code <= 0x7a;
    const isDigit = code >= 0x30 && code <= 0x39;
    if (isLower || isDigit) {
      previousHyphen = false;
      continue;
    }
    if (code === 0x2d && !previousHyphen) {
      previousHyphen = true;
      continue;
    }
    return false;
  }
  return !previousHyphen;
}

const paramSpecSchema = z
  .strictObject({
    type: z.enum(RECIPE_PARAM_TYPES, { error: 'must be string, integer or boolean' }),
    required: z.boolean().optional(),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    minLength: z.number().int().nonnegative().optional(),
    maxLength: z.number().int().nonnegative().optional(),
    enum: z
      .array(z.union([z.string(), z.number(), z.boolean()]))
      .min(1)
      .max(50)
      .optional(),
  })
  .superRefine((spec, ctx) => {
    if (spec.type === 'string') {
      if (spec.min !== undefined || spec.max !== undefined) {
        ctx.addIssue({ code: 'custom', message: 'min/max apply to integer params only' });
      }
      if (spec.minLength !== undefined && spec.maxLength !== undefined) {
        if (spec.minLength > spec.maxLength) {
          ctx.addIssue({ code: 'custom', message: 'minLength must not exceed maxLength' });
        }
      }
      if (spec.default !== undefined && typeof spec.default !== 'string') {
        ctx.addIssue({ code: 'custom', message: 'default must be a string', path: ['default'] });
      }
      if (spec.enum !== undefined && spec.enum.some((entry) => typeof entry !== 'string')) {
        ctx.addIssue({ code: 'custom', message: 'enum entries must be strings', path: ['enum'] });
      }
      return;
    }
    if (spec.type === 'integer') {
      if (spec.minLength !== undefined || spec.maxLength !== undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'minLength/maxLength apply to string params only',
        });
      }
      if (spec.min !== undefined && spec.max !== undefined && spec.min > spec.max) {
        ctx.addIssue({ code: 'custom', message: 'min must not exceed max' });
      }
      if (spec.default !== undefined) {
        if (typeof spec.default !== 'number' || !Number.isInteger(spec.default)) {
          ctx.addIssue({
            code: 'custom',
            message: 'default must be an integer',
            path: ['default'],
          });
        }
      }
      if (spec.enum !== undefined && spec.enum.some((entry) => !Number.isInteger(entry))) {
        ctx.addIssue({ code: 'custom', message: 'enum entries must be integers', path: ['enum'] });
      }
      return;
    }
    if (spec.min !== undefined || spec.max !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'min/max apply to integer params only' });
    }
    if (spec.minLength !== undefined || spec.maxLength !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'minLength/maxLength apply to string params only' });
    }
    if (spec.default !== undefined && typeof spec.default !== 'boolean') {
      ctx.addIssue({ code: 'custom', message: 'default must be a boolean', path: ['default'] });
    }
    if (spec.enum !== undefined && spec.enum.some((entry) => typeof entry !== 'boolean')) {
      ctx.addIssue({ code: 'custom', message: 'enum entries must be booleans', path: ['enum'] });
    }
  });

const paramsSchema = z.record(z.string(), paramSpecSchema).superRefine((params, ctx) => {
  for (const name of Object.keys(params)) {
    const parsed = parseTemplate(`{${name}}`);
    if (!parsed.ok || parsed.names[0] !== name) {
      ctx.addIssue({
        code: 'custom',
        message: 'param names must be letters, digits and _, starting with a letter or _',
        path: [name],
      });
    }
  }
});

const headersSchema = z
  .record(z.string(), z.string().max(RECIPE_LIMITS.headerLength))
  .superRefine((headers, ctx) => {
    const allowed: readonly string[] = RECIPE_ALLOWED_HEADERS;
    for (const [name, value] of Object.entries(headers)) {
      if (!allowed.includes(name.toLowerCase())) {
        ctx.addIssue({
          code: 'custom',
          message: `header is not allowed; use one of: ${RECIPE_ALLOWED_HEADERS.join(', ')}`,
          path: [name],
        });
      }
      // A CR/LF or other control character would let a value forge header lines
      // in any transport that does not reject it itself.
      let hasControl = false;
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code < 0x20 || code === 0x7f) hasControl = true;
      }
      if (hasControl) {
        ctx.addIssue({
          code: 'custom',
          message: 'header value must not contain control characters',
          path: [name],
        });
      }
    }
  });

const requestSchema = z
  .strictObject({
    method: z.literal('GET', { error: 'only GET is supported' }).default('GET'),
    url: z
      .string()
      .min(1)
      .max(RECIPE_LIMITS.urlLength)
      .refine((value) => value.startsWith('https://'), {
        error: 'must start with https:// (the scheme cannot be templated)',
      }),
    params: paramsSchema.default({}),
    headers: headersSchema.optional(),
    timeoutMs: z.number().int().min(1_000).max(RECIPE_MAX_TIMEOUT_MS).optional(),
  })
  .superRefine((request, ctx) => {
    const parsed = parseTemplate(request.url);
    if (!parsed.ok) {
      ctx.addIssue({ code: 'custom', message: parsed.reason, path: ['url'] });
      return;
    }
    const declared = Object.keys(request.params);
    for (const name of parsed.names) {
      if (!declared.includes(name)) {
        ctx.addIssue({
          code: 'custom',
          message: `placeholder {${name}} is not a declared param`,
          path: ['url'],
        });
      }
    }
  });

const pagePaginationSchema = z.strictObject({
  mode: z.literal('page'),
  pageParam: paramNameSchema,
  limitParam: paramNameSchema.optional(),
  totalPath: rootPathSchema.optional(),
});

const offsetPaginationSchema = z.strictObject({
  mode: z.literal('offset'),
  pageParam: paramNameSchema,
  limitParam: paramNameSchema,
  offsetParam: paramNameSchema,
  totalPath: rootPathSchema.optional(),
});

const cursorPaginationSchema = z.strictObject({
  mode: z.literal('cursor'),
  cursorParam: paramNameSchema,
  nextPagePath: rootPathSchema,
});

const paginationSchema = z.discriminatedUnion('mode', [
  pagePaginationSchema,
  offsetPaginationSchema,
  cursorPaginationSchema,
]);

const jsonMapValueSchema = z.union([
  itemPathSchema,
  z.strictObject({ path: itemPathSchema, transform: transformSchema.optional() }),
  z.strictObject({ template: templateSchema, transform: transformSchema.optional() }),
]);

const htmlMapValueSchema = z.strictObject({
  selector: selectorSchema.optional(),
  attr: z.string().min(1).max(64).optional(),
  transform: transformSchema.optional(),
});

const operationBaseFields = {
  request: requestSchema,
  baseUrl: httpsUrlSchema.optional(),
  pagination: paginationSchema.optional(),
};

const jsonOperationSchema = z.strictObject({
  response: z.literal('json'),
  ...operationBaseFields,
  items: rootPathSchema,
  context: z
    .record(contextNameSchema, rootPathSchema)
    .refine((value) => Object.keys(value).length <= RECIPE_LIMITS.contextEntries, {
      message: `context has more than ${RECIPE_LIMITS.contextEntries} entries`,
    })
    .optional(),
  map: z.record(z.string(), jsonMapValueSchema),
});

const htmlOperationSchema = z.strictObject({
  response: z.literal('html'),
  ...operationBaseFields,
  items: selectorSchema,
  map: z.record(z.string(), htmlMapValueSchema),
});

const operationSchema = z.discriminatedUnion('response', [
  jsonOperationSchema,
  htmlOperationSchema,
]);

export type RecipePagination = z.output<typeof paginationSchema>;
export type RecipeOperation = z.output<typeof operationSchema>;
export type RecipeParamSpec = z.output<typeof paramSpecSchema>;
export type RecipeRequest = z.output<typeof requestSchema>;
export type RecipeMapEntry = z.output<typeof jsonMapValueSchema>;
export type RecipeHtmlMapEntry = z.output<typeof htmlMapValueSchema>;

function addOperationIssue(
  ctx: z.RefinementCtx,
  operation: string,
  message: string,
  path: readonly (string | number)[],
): void {
  ctx.addIssue({
    code: 'custom',
    message: `${operation}.${path.join('.')}: ${message}`,
    path: ['operations', operation, ...path],
  });
}

function checkMapOperation(
  ctx: z.RefinementCtx,
  operation: RecipeOperationName,
  op: RecipeOperation,
): void {
  const fields = RECIPE_MAP_FIELDS[operation];
  const allowed = [...fields.required, ...fields.optional];
  for (const key of Object.keys(op.map)) {
    if (!allowed.includes(key)) {
      addOperationIssue(ctx, operation, `unknown map field "${key}"`, ['map', key]);
    }
  }
  for (const key of fields.required) {
    if (!(key in op.map)) {
      addOperationIssue(ctx, operation, `required map field "${key}" is missing`, ['map', key]);
    }
  }
  if (op.response === 'json') {
    const contextKeys = new Set(Object.keys(op.context ?? {}));
    for (const [key, entry] of Object.entries(op.map)) {
      if (typeof entry === 'string' || !('template' in entry)) continue;
      const parsed = parseTemplate(entry.template);
      if (!parsed.ok) {
        addOperationIssue(ctx, operation, parsed.reason, ['map', key, 'template']);
        continue;
      }
      for (const name of parsed.names) {
        if (name !== 'item' && !contextKeys.has(name)) {
          addOperationIssue(
            ctx,
            operation,
            `template placeholder {${name}} is not "item" or a declared context entry`,
            ['map', key, 'template'],
          );
        }
      }
    }
  }
}

function checkPaginationOperation(
  ctx: z.RefinementCtx,
  operation: RecipeOperationName,
  op: RecipeOperation,
): void {
  const pagination = op.pagination;
  if (pagination === undefined) return;
  const declared = op.request.params;
  const requireParam = (name: string, expected: 'integer' | 'string'): void => {
    const spec = declared[name];
    if (spec === undefined) {
      addOperationIssue(ctx, operation, `pagination param "${name}" is not declared`, [
        'pagination',
      ]);
      return;
    }
    if (spec.type !== expected) {
      addOperationIssue(ctx, operation, `pagination param "${name}" must be ${expected}`, [
        'pagination',
      ]);
    }
  };
  if (pagination.mode === 'page') {
    requireParam(pagination.pageParam, 'integer');
    if (pagination.limitParam !== undefined) requireParam(pagination.limitParam, 'integer');
    return;
  }
  if (pagination.mode === 'offset') {
    requireParam(pagination.pageParam, 'integer');
    requireParam(pagination.limitParam, 'integer');
    requireParam(pagination.offsetParam, 'integer');
    return;
  }
  requireParam(pagination.cursorParam, 'string');
}

function checkOperation(
  ctx: z.RefinementCtx,
  operation: RecipeOperationName,
  op: RecipeOperation,
  domains: readonly string[],
): void {
  checkMapOperation(ctx, operation, op);
  checkPaginationOperation(ctx, operation, op);
  if (op.baseUrl !== undefined) {
    if (!URL.canParse(op.baseUrl)) {
      addOperationIssue(ctx, operation, 'baseUrl is not a valid URL', ['baseUrl']);
    } else {
      const host = new URL(op.baseUrl).hostname;
      if (!isDeclaredRecipeHost(domains, host)) {
        addOperationIssue(ctx, operation, `baseUrl host "${host}" is not in domains`, ['baseUrl']);
      }
    }
  }
  const parsed = parseTemplate(op.request.url);
  if (parsed.ok) {
    const derived = new Set<string>();
    if (op.pagination?.mode === 'offset') derived.add(op.pagination.pageParam);
    for (const name of Object.keys(op.request.params)) {
      if (!parsed.names.includes(name) && !derived.has(name)) {
        addOperationIssue(
          ctx,
          operation,
          `declared param "${name}" is not used in the url template`,
          ['request', 'params', name],
        );
      }
    }
  }
  if (parsed.ok && parsed.names.length === 0 && URL.canParse(op.request.url)) {
    const host = new URL(op.request.url).hostname;
    if (!isDeclaredRecipeHost(domains, host)) {
      addOperationIssue(ctx, operation, `request host "${host}" is not in domains`, [
        'request',
        'url',
      ]);
    }
  }
}

const operationsSchema = z.strictObject({
  search: operationSchema.optional(),
  detail: operationSchema.optional(),
  chapters: operationSchema.optional(),
  pages: operationSchema.optional(),
});

const LANGUAGE_SYNTAX = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;

/**
 * Upstream codes that do not mean what `Intl` reads (`es-la` → `es-419`).
 * Provider-specific by design: the app keeps no table, and a recipe that does
 * not declare an alias gets plain canonicalization.
 */
const languageAliasesSchema = z
  .record(
    z.string().min(1).max(MAX_LANGUAGE_TAG_LENGTH),
    z.string().min(1).max(MAX_LANGUAGE_TAG_LENGTH),
  )
  .superRefine((aliases, ctx) => {
    const entries = Object.entries(aliases);
    if (entries.length > 32) {
      ctx.addIssue({ code: 'custom', message: 'languageAliases has too many entries' });
      return;
    }
    const seen = new Set<string>();
    for (const [raw, target] of entries) {
      if (!LANGUAGE_SYNTAX.test(raw)) {
        ctx.addIssue({
          code: 'custom',
          message: 'must be a language-tag-shaped code',
          path: [raw],
        });
        continue;
      }
      const lowered = raw.toLowerCase();
      if (seen.has(lowered)) {
        ctx.addIssue({ code: 'custom', message: 'duplicate alias', path: [raw] });
        continue;
      }
      seen.add(lowered);
      const canonical = normalizeLanguageTag(target);
      if (canonical === undefined || canonical !== target) {
        ctx.addIssue({ code: 'custom', message: 'must be a canonical language code', path: [raw] });
      }
    }
  });

const recipeDocumentSchema = z
  .strictObject({
    schemaVersion: z.literal(RECIPE_SCHEMA_VERSION, {
      error: `schemaVersion must be ${RECIPE_SCHEMA_VERSION}`,
    }),
    id: z.string().refine(isSlug, {
      error: 'must be a lowercase slug (a-z, 0-9, single hyphens)',
    }),
    name: z.string().min(1).max(120),
    version: z.string().refine(isSemver, { error: 'must be a three-part numeric version' }),
    source: httpsUrlSchema,
    domains: z
      .array(z.string(), { error: 'domains must be an array' })
      .min(1, { error: 'domains must not be empty' })
      .max(32, { error: 'domains has too many entries' })
      .superRefine((domains, ctx) => {
        const seen = new Set<string>();
        domains.forEach((domain, index) => {
          if (domain !== domain.toLowerCase()) {
            ctx.addIssue({ code: 'custom', message: 'must be lowercase', path: [index] });
            return;
          }
          const normalized = normalizeRecipeDomain(domain);
          if (!normalized.ok) {
            ctx.addIssue({ code: 'custom', message: normalized.reason, path: [index] });
            return;
          }
          if (seen.has(normalized.value)) {
            ctx.addIssue({ code: 'custom', message: 'duplicate domain', path: [index] });
            return;
          }
          seen.add(normalized.value);
        });
      }),
    languages: z
      .array(z.string().min(2).max(35), { error: 'languages must be an array' })
      .min(1, { error: 'languages must not be empty' }),
    languageAliases: languageAliasesSchema.optional(),
    contentFlags: z.strictObject({
      nsfw: z.boolean(),
      suggestive: z.boolean(),
      violence: z.boolean(),
    }),
    capabilities: z
      .array(z.enum(RECIPE_OPERATIONS), { error: 'capabilities must be an array of operations' })
      .min(1)
      .max(RECIPE_OPERATIONS.length),
    operations: operationsSchema,
  })
  .superRefine((recipe, ctx) => {
    const declared = new Set(recipe.capabilities);
    if (declared.size !== recipe.capabilities.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'capabilities must not repeat',
        path: ['capabilities'],
      });
    }
    const operationNames = RECIPE_OPERATIONS.filter(
      (name) => recipe.operations[name] !== undefined,
    );
    for (const name of operationNames) {
      if (!declared.has(name)) {
        ctx.addIssue({
          code: 'custom',
          message: `operation "${name}" is not declared in capabilities`,
          path: ['operations', name],
        });
      }
    }
    for (const name of recipe.capabilities) {
      if (recipe.operations[name] === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: `capability "${name}" has no operation`,
          path: ['operations', name],
        });
      }
    }
    if (operationNames.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'at least one operation is required',
        path: ['operations'],
      });
    }
    for (const name of operationNames) {
      const operation = recipe.operations[name];
      if (operation !== undefined) checkOperation(ctx, name, operation, recipe.domains);
    }
  });

export type Recipe = z.output<typeof recipeDocumentSchema>;

function estimateDocumentBytes(value: unknown): number | 'cycle' {
  const seen = new WeakSet<object>();
  let bytes = 0;
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (typeof entry === 'string') {
      bytes += utf8ByteLength(entry) + 2;
    } else if (entry === null || typeof entry === 'number' || typeof entry === 'boolean') {
      bytes += 8;
    } else if (typeof entry === 'object') {
      if (seen.has(entry)) return 'cycle';
      seen.add(entry);
      if (Array.isArray(entry)) {
        for (const item of entry) stack.push(item);
      } else {
        for (const [key, item] of Object.entries(entry)) {
          bytes += utf8ByteLength(key) + 4;
          stack.push(item);
        }
      }
    } else {
      bytes += 8;
    }
    if (bytes > RECIPE_LIMITS.documentBytes) return bytes;
  }
  return bytes;
}

function flattenIssues(issues: readonly z.ZodIssue[]): z.ZodIssue[] {
  const out: z.ZodIssue[] = [];
  for (const issue of issues) {
    if (issue.code === 'invalid_union') {
      for (const group of issue.errors) out.push(...flattenIssues(group));
      out.push(issue);
      continue;
    }
    out.push(issue);
  }
  return out;
}

function firstIssue(error: z.ZodError): { path: string; message: string } {
  let best: z.ZodIssue | undefined;
  for (const issue of flattenIssues(error.issues)) {
    if (best === undefined || issue.path.length > best.path.length) best = issue;
  }
  if (best === undefined) return { path: '', message: 'recipe is invalid' };
  const parts = best.path.map(String);
  if (best.code === 'unrecognized_keys') parts.push(...best.keys);
  return { path: parts.join('.'), message: best.message };
}

/**
 * Validates one untrusted recipe document. The returned `Recipe` is the only
 * value the engine interprets; anything else never reaches a request.
 */
export function validateRecipeDocument(input: unknown): AppResult<Recipe> {
  if (
    typeof input === 'object' &&
    input !== null &&
    !Array.isArray(input) &&
    'schemaVersion' in input &&
    (input as { readonly schemaVersion?: unknown }).schemaVersion !== RECIPE_SCHEMA_VERSION
  ) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.unsupportedVersion,
        `Recipe schemaVersion ${String(
          (input as { readonly schemaVersion?: unknown }).schemaVersion,
        )} is not supported (expected ${RECIPE_SCHEMA_VERSION}).`,
        { path: 'schemaVersion' },
      ),
    );
  }
  const size = estimateDocumentBytes(input);
  if (size === 'cycle') {
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, 'Recipe document contains a cycle.', {
        path: '$',
      }),
    );
  }
  if (size > RECIPE_LIMITS.documentBytes) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.documentTooLarge,
        `Recipe document exceeds ${RECIPE_LIMITS.documentBytes} bytes.`,
        { size },
      ),
    );
  }
  const parsed = recipeDocumentSchema.safeParse(input);
  if (!parsed.success) {
    const issue = firstIssue(parsed.error);
    return err(
      recipeError(
        RECIPE_ERROR_CODES.invalid,
        `Recipe is invalid${issue.path.length > 0 ? ` at ${issue.path}` : ''}: ${issue.message}`,
        { path: issue.path, reason: issue.message },
      ),
    );
  }
  return ok(parsed.data);
}

/** Parses and validates a serialized recipe document, enforcing the byte bound first. */
export function parseRecipeDocument(text: string): AppResult<Recipe> {
  const bytes = utf8ByteLength(text);
  if (bytes > RECIPE_LIMITS.documentBytes) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.documentTooLarge,
        `Recipe document exceeds ${RECIPE_LIMITS.documentBytes} bytes.`,
        { size: bytes },
      ),
    );
  }
  const parsed = parseBoundedJson(text, RECIPE_LIMITS.documentBytes);
  if (!parsed.ok) {
    if (parsed.reason === 'too_large') {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.documentTooLarge,
          `Recipe document exceeds ${RECIPE_LIMITS.documentBytes} bytes.`,
          { size: bytes },
        ),
      );
    }
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, 'Recipe document is not valid JSON.', {
        path: '$',
        offset: parsed.offset,
      }),
    );
  }
  return validateRecipeDocument(parsed.value);
}

export function isRecipeDocument(input: unknown): input is Recipe {
  return recipeDocumentSchema.safeParse(input).success;
}
