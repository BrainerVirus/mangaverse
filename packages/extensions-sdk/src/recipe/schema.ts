import type { AppResult } from '@app/shared';
import {
  err,
  graphqlDocumentVariableNames,
  MAX_LANGUAGE_TAG_LENGTH,
  normalizeLanguageTag,
  ok,
  readOnlyGraphqlDocumentProblem,
} from '@app/shared';
import * as z from 'zod';

import {
  isRecipeBrowseOperation,
  isRecipeSearchShapedOperation,
  RECIPE_ALLOWED_HEADERS,
  RECIPE_CLIENT_FILTER_FIELDS,
  RECIPE_CLIENT_FILTER_MATCH_MODES,
  RECIPE_CLIENT_FILTER_MAX_CACHE_TTL_MS,
  RECIPE_CLIENT_FILTER_MIN_CACHE_TTL_MS,
  RECIPE_CONTEXT_HEADERS,
  RECIPE_LIMITS,
  RECIPE_MAP_FIELDS,
  RECIPE_SCORE_SCALES,
  RECIPE_V2_DETAIL_FIELDS,
  RECIPE_V2_MAP_FIELDS,
  RECIPE_MAX_TIMEOUT_MS,
  RECIPE_OPERATIONS,
  RECIPE_PARAM_TYPES,
  RECIPE_REQUEST_METHODS,
  RECIPE_SCHEMA_VERSION,
  RECIPE_SCHEMA_VERSION_V1,
  RECIPE_SUPPORTED_SCHEMA_VERSIONS,
  RECIPE_TRANSFORM_STRING_NAMES_V2,
  RECIPE_TRANSFORMS_V1,
  type RecipeOperationName,
} from './constants.js';
import { isDeclaredRecipeHost, normalizeRecipeDomain } from './domain.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import { parseBoundedJson, utf8ByteLength } from './json.js';
import { isJsonItemPath, isJsonRootPath } from './path.js';
import { parseSelector } from './selectors.js';
import { parseTemplate } from './template.js';
import { parseRecipeStepRef } from './step-ref.js';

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

/** One path, or up to three for a source that answers in more than one shape: the first match wins. */
const jsonItemsSchema = z.union([rootPathSchema, z.array(rootPathSchema).min(2).max(3)], {
  error: 'must be a JSON path, or two or three of them',
});

const itemPathSchema = z
  .string({ error: 'must be a JSON path' })
  .min(1)
  .max(512)
  .refine(isJsonItemPath, {
    error: 'must be a JSON path relative to the item (for example title or data[0].id)',
  });

const selectorSchemaV1 = z
  .string({ error: 'must be a CSS selector' })
  .min(1)
  .max(RECIPE_LIMITS.selectorLength)
  .refine((value) => parseSelector(value).ok, {
    error: 'must be a supported CSS selector (tag, .class, #id, [attr], >, space, comma)',
  });

const selectorSchemaV2 = z
  .string({ error: 'must be a CSS selector' })
  .min(1)
  .max(RECIPE_LIMITS.selectorLength)
  .refine((value) => parseSelector(value, { extended: true }).ok, {
    error:
      'must be a supported v2 CSS selector (tag, .class, #id, [attr], >, space, comma, +, ~, :not, :nth-child, :contains, :has)',
  });

const templateSchema = z
  .string({ error: 'must be a template string' })
  .min(1)
  .max(RECIPE_LIMITS.templateLength)
  .refine((value) => parseTemplate(value).ok, { error: 'must contain well-formed {placeholders}' });

const transformSchemaV1 = z.enum(RECIPE_TRANSFORMS_V1, {
  error: `must be one of: ${RECIPE_TRANSFORMS_V1.join(', ')}`,
});

const transformNameV2Schema = z.enum(RECIPE_TRANSFORM_STRING_NAMES_V2, {
  error: `must be one of: ${RECIPE_TRANSFORM_STRING_NAMES_V2.join(', ')} or a bounded descriptor`,
});

const transformDescriptorV2Schema = z.union([
  z.strictObject({
    name: z.literal('path-segment'),
    index: z
      .number()
      .int()
      .min(0)
      .max(RECIPE_LIMITS.transformParts - 1)
      .optional(),
  }),
  z.strictObject({
    name: z.literal('split'),
    separator: z.string().min(1).max(RECIPE_LIMITS.transformSeparatorLength),
    index: z
      .number()
      .int()
      .min(0)
      .max(RECIPE_LIMITS.transformParts - 1),
  }),
  z.strictObject({
    name: z.literal('replace'),
    pattern: z.string().min(1).max(RECIPE_LIMITS.transformPatternLength),
    replacement: z.string().max(RECIPE_LIMITS.transformReplacementLength),
  }),
]);

const transformSchemaV2 = z.union([transformNameV2Schema, transformDescriptorV2Schema]);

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

const paramSpecSchemaV2 = z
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
    /** A bounded prior-step parameter ref (`${step0.body.data.id}`), v2 multi-step only. */
    from: z.string().min(1).max(RECIPE_LIMITS.templateLength).optional(),
  })
  .superRefine((spec, ctx) => {
    const { from: _ignoredFrom, ...baseSpec } = spec;
    const base = paramSpecSchema.safeParse(baseSpec);
    if (!base.success) {
      for (const issue of base.error.issues) {
        ctx.addIssue({
          code: 'custom',
          message: issue.message,
          path: issue.path,
        });
      }
    }
    if (spec.from === undefined) return;
    const ref = parseRecipeStepRef(spec.from);
    if (!ref.ok) {
      ctx.addIssue({ code: 'custom', message: ref.reason, path: ['from'] });
    }
    if (spec.default !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'a referenced param cannot also declare a default',
        path: ['default'],
      });
    }
  });

const paramsSchemaV2 = z.record(z.string(), paramSpecSchemaV2).superRefine((params, ctx) => {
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
      const lower = name.toLowerCase();
      if (!allowed.includes(lower)) {
        ctx.addIssue({
          code: 'custom',
          message: `header is not allowed; use one of: ${RECIPE_ALLOWED_HEADERS.join(', ')}`,
          path: [name],
        });
      }
      if (lower === 'x-requested-with' && value !== 'XMLHttpRequest') {
        ctx.addIssue({
          code: 'custom',
          message: 'x-requested-with header must be "XMLHttpRequest"',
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

const requestUrlField = z
  .string()
  .min(1)
  .max(RECIPE_LIMITS.urlLength)
  .refine((value) => value.startsWith('https://'), {
    error: 'must start with https:// (the scheme cannot be templated)',
  });

const requestShape = {
  url: requestUrlField,
  params: paramsSchema.default({}),
  headers: headersSchema.optional(),
  timeoutMs: z.number().int().min(1_000).max(RECIPE_MAX_TIMEOUT_MS).optional(),
};

const requestShapeV2 = {
  ...requestShape,
  params: paramsSchemaV2.default({}),
};

function refineRequest(
  request: { readonly url: string; readonly params: Readonly<Record<string, unknown>> },
  ctx: z.RefinementCtx,
): void {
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
}

const requestSchema = z
  .strictObject({
    method: z.literal('GET', { error: 'only GET is supported' }).default('GET'),
    ...requestShape,
  })
  .superRefine(refineRequest);

/**
 * A v2 request makes the method explicit (the host refuses anything but GET even
 * if a future schema could name another) and refuses host interpolation and
 * fragments. The path and query template is the operation's request plan.
 */
const bodyFieldNameSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value), {
    error: 'must be a safe field name',
  });

const bodyFieldValueSchema = z.union([
  z.string().max(RECIPE_LIMITS.bodyValueLength),
  z.number().refine(Number.isFinite, { error: 'must be a finite number' }),
  z.boolean(),
  z.strictObject({ param: paramNameSchema }),
]);

const bodyFieldsSchema = z
  .record(bodyFieldNameSchema, bodyFieldValueSchema)
  .refine((fields) => Object.keys(fields).length <= RECIPE_LIMITS.requestBodyFields, {
    message: `body has more than ${RECIPE_LIMITS.requestBodyFields} fields`,
  });

const graphqlOperationNameSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(value), {
    error: 'must be a GraphQL operation name',
  });

const graphqlBodySchema = z
  .strictObject({
    kind: z.literal('graphql'),
    operationName: graphqlOperationNameSchema,
    document: z.string().min(1).max(RECIPE_LIMITS.graphqlDocumentLength),
    variables: bodyFieldsSchema.optional(),
  })
  .superRefine((body, ctx) => {
    const problem = readOnlyGraphqlDocumentProblem(body.document, body.operationName);
    if (problem !== undefined) {
      ctx.addIssue({ code: 'custom', message: problem, path: ['document'] });
      return;
    }
    const declaredVariables = new Set(Object.keys(body.variables ?? {}));
    for (const name of graphqlDocumentVariableNames(body.document)) {
      if (!declaredVariables.has(name)) {
        ctx.addIssue({
          code: 'custom',
          message: `GraphQL variable $${name} is not declared in variables`,
          path: ['variables'],
        });
        return;
      }
    }
  });

const bodyV2Schema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('form'), fields: bodyFieldsSchema }),
  z.strictObject({ kind: z.literal('json'), fields: bodyFieldsSchema }),
  graphqlBodySchema,
]);

const sessionSlotNameSchema = z
  .string()
  .min(1)
  .max(32)
  .refine((value) => /^[a-z0-9][a-z0-9-]*$/.test(value), {
    error: 'must be a lowercase slot name',
  });

const requestStateSchema = z
  .strictObject({
    cookies: z.literal('isolated').optional(),
    token: z
      .strictObject({
        slot: sessionSlotNameSchema,
        header: z.enum(['authorization', 'cookie']),
        scheme: z.enum(['bearer']).optional(),
      })
      .refine((token) => token.scheme === undefined || token.header === 'authorization', {
        message: 'scheme applies to the authorization header only',
        path: ['scheme'],
      })
      .optional(),
  })
  .refine((state) => state.cookies !== undefined || state.token !== undefined, {
    message: 'state must declare cookies or a token slot',
  });

function checkBodyValueParams(
  fields: Readonly<Record<string, unknown>>,
  params: Readonly<Record<string, unknown>>,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
): void {
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'object' && value !== null && 'param' in value) {
      const param = (value as { readonly param?: unknown }).param;
      if (typeof param !== 'string' || !Object.prototype.hasOwnProperty.call(params, param)) {
        ctx.addIssue({
          code: 'custom',
          message: `body field "${name}" references an undeclared param`,
          path: [...path, name],
        });
      }
    }
  }
}

function refineRequestV2(
  request: {
    readonly url: string;
    readonly params: Readonly<Record<string, unknown>>;
    readonly method: string;
    readonly body?: unknown;
  },
  ctx: z.RefinementCtx,
): void {
  refineRequest(request, ctx);
  const authority = /^https:\/\/([^/?#]+)/.exec(request.url)?.[1];
  if (authority === undefined || authority.includes('{')) {
    ctx.addIssue({
      code: 'custom',
      message: 'the request host must be a static https origin',
      path: ['url'],
    });
  } else if (authority.includes(':')) {
    ctx.addIssue({
      code: 'custom',
      message: 'the request host must not carry a port',
      path: ['url'],
    });
  }
  if (request.url.includes('#')) {
    ctx.addIssue({
      code: 'custom',
      message: 'a request URL may not carry a fragment',
      path: ['url'],
    });
  }
  const query = request.url.includes('?') ? request.url.slice(request.url.indexOf('?') + 1) : '';
  for (const part of query.split('&')) {
    const name = part.split('=')[0] ?? '';
    if (name.includes('{')) {
      ctx.addIssue({
        code: 'custom',
        message: 'a query parameter name may not be templated',
        path: ['url'],
      });
    }
  }
  const body = request.body as
    | { readonly kind: string; readonly fields?: unknown; readonly variables?: unknown }
    | undefined;
  if (request.method === 'POST') {
    if (body === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'a POST request must declare its body',
        path: ['body'],
      });
    }
  } else if (body !== undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'only POST requests may declare a body',
      path: ['body'],
    });
  }
  if (body !== undefined) {
    if (body.kind === 'graphql') {
      checkBodyValueParams(
        (body.variables ?? {}) as Readonly<Record<string, unknown>>,
        request.params,
        ctx,
        ['body', 'variables'],
      );
    } else {
      checkBodyValueParams(body.fields as Readonly<Record<string, unknown>>, request.params, ctx, [
        'body',
        'fields',
      ]);
    }
  }
}

const requestV2Schema = z
  .strictObject({
    method: z.enum(RECIPE_REQUEST_METHODS, { error: 'must be GET, HEAD or POST' }).default('GET'),
    ...requestShapeV2,
    body: bodyV2Schema.optional(),
    contextHeaders: z
      .array(z.enum(RECIPE_CONTEXT_HEADERS))
      .max(RECIPE_CONTEXT_HEADERS.length)
      .refine((headers) => new Set(headers).size === headers.length, {
        message: 'contextHeaders must not repeat',
      })
      .optional(),
    state: requestStateSchema.optional(),
  })
  .superRefine(refineRequestV2);

const languageQueryParamSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((name) => /^[A-Za-z0-9_.[\]]+$/.test(name), {
    error: 'must be a query parameter name',
  });

const languagePlanSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('none') }),
  z.strictObject({
    mode: z.literal('one'),
    queryParam: languageQueryParamSchema,
  }),
  z.strictObject({
    mode: z.literal('repeated'),
    queryParam: languageQueryParamSchema,
  }),
  z.strictObject({
    mode: z.literal('full-feed'),
    localFilter: z.literal('chapter-language').optional(),
  }),
]);

export type RecipeLanguagePlan = z.output<typeof languagePlanSchema>;

/**
 * One ordered v2 request step (at most `RECIPE_LIMITS.steps` per operation).
 * A step is its own reviewed request plan — method, https origin/path template,
 * params (with typed prior-step refs), headers, optional POST body, desktop
 * context/state declarations and an optional language grant — so the host can
 * validate every final intent against the exact step that emitted it.
 */
const stepV2Schema = z
  .strictObject({
    method: z.enum(RECIPE_REQUEST_METHODS, { error: 'must be GET, HEAD or POST' }).default('GET'),
    ...requestShapeV2,
    body: bodyV2Schema.optional(),
    contextHeaders: z
      .array(z.enum(RECIPE_CONTEXT_HEADERS))
      .max(RECIPE_CONTEXT_HEADERS.length)
      .refine((headers) => new Set(headers).size === headers.length, {
        message: 'contextHeaders must not repeat',
      })
      .optional(),
    state: requestStateSchema.optional(),
    language: languagePlanSchema.optional(),
  })
  .superRefine(refineRequestV2);

export type RecipeStepV2 = z.output<typeof stepV2Schema>;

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

const literalEqualsSchema = z.union([
  z.string().max(RECIPE_LIMITS.stringLength),
  z.number().refine(Number.isFinite, { error: 'must be a finite number' }),
  z.boolean(),
  z.null(),
]);

const firstWhereSchema = z.strictObject({
  field: itemPathSchema,
  equals: literalEqualsSchema,
  select: itemPathSchema.optional(),
});

const jsonPathSelectionV2Schema = z
  .strictObject({
    path: itemPathSchema,
    transform: transformSchemaV2.optional(),
    sortBy: itemPathSchema.optional(),
    order: z.enum(['asc', 'desc']).optional(),
    select: itemPathSchema.optional(),
    firstWhere: firstWhereSchema.optional(),
  })
  .superRefine((selection, ctx) => {
    if (selection.sortBy === undefined) {
      if (selection.order !== undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'order requires sortBy',
          path: ['order'],
        });
      }
      if (selection.select !== undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'select requires sortBy',
          path: ['select'],
        });
      }
    }
    if (selection.select !== undefined && selection.firstWhere !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'select cannot be combined with firstWhere (use firstWhere.select)',
        path: ['select'],
      });
    }
  });

const itemFilterSchema = z.union([
  z.strictObject({
    field: itemPathSchema,
    equals: literalEqualsSchema,
  }),
  z.strictObject({
    field: itemPathSchema,
    exists: z.boolean(),
  }),
]);

const jsonMapValueSchema = z.union([
  itemPathSchema,
  z.strictObject({ path: itemPathSchema, transform: transformSchemaV1.optional() }),
  z.strictObject({ template: templateSchema, transform: transformSchemaV1.optional() }),
]);

const jsonMapValueV2Schema = z.union([
  itemPathSchema,
  jsonPathSelectionV2Schema,
  z.strictObject({
    template: templateSchema,
    values: z
      .record(contextNameSchema, itemPathSchema)
      .refine((value) => Object.keys(value).length <= RECIPE_LIMITS.contextEntries, {
        message: `values has more than ${RECIPE_LIMITS.contextEntries} entries`,
      })
      .optional(),
    transform: transformSchemaV2.optional(),
  }),
]);

const htmlMapValueSchema = z.strictObject({
  selector: selectorSchemaV1.optional(),
  attr: z.string().min(1).max(64).optional(),
  transform: transformSchemaV1.optional(),
});

const htmlMapValueV2Schema = z.strictObject({
  selector: selectorSchemaV2.optional(),
  attr: z.string().min(1).max(64).optional(),
  transform: transformSchemaV2.optional(),
});

const operationBaseFields = {
  request: requestSchema,
  baseUrl: httpsUrlSchema.optional(),
  pagination: paginationSchema.optional(),
  /**
   * Host-derived per-page Referer opt-in. Only the `pages` operation may
   * declare it; the engine derives `referer = <op origin>/` for its pages.
   */
  imageReferer: z.literal('origin').optional(),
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
  items: selectorSchemaV1,
  map: z.record(z.string(), htmlMapValueSchema),
});

const operationSchema = z.discriminatedUnion('response', [
  jsonOperationSchema,
  htmlOperationSchema,
]);

const clientFilterSchema = z.strictObject({
  fields: z
    .array(z.enum(RECIPE_CLIENT_FILTER_FIELDS), {
      error: `fields must be an array of: ${RECIPE_CLIENT_FILTER_FIELDS.join(', ')}`,
    })
    .min(1, { error: 'fields must not be empty' })
    .max(RECIPE_CLIENT_FILTER_FIELDS.length)
    .refine((fields) => new Set(fields).size === fields.length, {
      message: 'fields must not repeat',
    }),
  match: z
    .enum(RECIPE_CLIENT_FILTER_MATCH_MODES, {
      error: `match must be one of: ${RECIPE_CLIENT_FILTER_MATCH_MODES.join(', ')}`,
    })
    .optional(),
  cacheTtlMs: z
    .number()
    .int({ error: 'cacheTtlMs must be an integer' })
    .min(RECIPE_CLIENT_FILTER_MIN_CACHE_TTL_MS, {
      error: `cacheTtlMs must be at least ${RECIPE_CLIENT_FILTER_MIN_CACHE_TTL_MS}`,
    })
    .max(RECIPE_CLIENT_FILTER_MAX_CACHE_TTL_MS, {
      error: `cacheTtlMs must not exceed ${RECIPE_CLIENT_FILTER_MAX_CACHE_TTL_MS}`,
    })
    .optional(),
});

const operationV2BaseFields = {
  request: requestV2Schema.optional(),
  /** Ordered multi-step request plan; mutually exclusive with `request`. */
  steps: z
    .array(stepV2Schema)
    .min(1)
    .max(RECIPE_LIMITS.steps, {
      message: `an operation may declare at most ${RECIPE_LIMITS.steps} steps`,
    })
    .optional(),
  baseUrl: httpsUrlSchema.optional(),
  pagination: paginationSchema.optional(),
  language: languagePlanSchema.optional(),
  /**
   * Declarative client-side search/filter over a static catalog index. Only
   * allowed on a v2 single-request GET `search` operation.
   */
  clientFilter: clientFilterSchema.optional(),
  /** Host-derived per-page Referer opt-in. Only the `pages` operation may declare it. */
  imageReferer: z.literal('origin').optional(),
  /** The top of the source's own score range for `communityScore`; 10 when left out. */
  scoreScale: z.literal(RECIPE_SCORE_SCALES).optional(),
};

const jsonOperationV2Schema = z.strictObject({
  response: z.literal('json'),
  ...operationV2BaseFields,
  items: jsonItemsSchema,
  itemFilter: itemFilterSchema.optional(),
  context: z
    .record(contextNameSchema, rootPathSchema)
    .refine((value) => Object.keys(value).length <= RECIPE_LIMITS.contextEntries, {
      message: `context has more than ${RECIPE_LIMITS.contextEntries} entries`,
    })
    .optional(),
  map: z.record(z.string(), jsonMapValueV2Schema),
});

const htmlOperationV2Schema = z
  .strictObject({
    response: z.literal('html'),
    ...operationV2BaseFields,
    /** CSS selector for an embedded JSON `<script>` element (for example `script#__NEXT_DATA__`). */
    jsonScript: selectorSchemaV2.optional(),
    items: z.union([selectorSchemaV2, jsonItemsSchema]),
    itemFilter: itemFilterSchema.optional(),
    context: z
      .record(contextNameSchema, rootPathSchema)
      .refine((value) => Object.keys(value).length <= RECIPE_LIMITS.contextEntries, {
        message: `context has more than ${RECIPE_LIMITS.contextEntries} entries`,
      })
      .optional(),
    map: z.record(z.string(), z.unknown()),
  })
  .superRefine((op, ctx) => {
    if (op.jsonScript !== undefined) {
      const parsedItems = jsonItemsSchema.safeParse(op.items);
      if (!parsedItems.success) {
        for (const issue of parsedItems.error.issues) {
          ctx.addIssue({ code: 'custom', message: issue.message, path: ['items', ...issue.path] });
        }
      }
      for (const [key, entry] of Object.entries(op.map)) {
        const parsedEntry = jsonMapValueV2Schema.safeParse(entry);
        if (!parsedEntry.success) {
          const first = parsedEntry.error.issues[0];
          ctx.addIssue({
            code: 'custom',
            message: first?.message ?? 'invalid json map entry',
            path: ['map', key, ...(first?.path ?? [])],
          });
        }
      }
      return;
    }
    if (op.itemFilter !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'itemFilter on an HTML operation requires jsonScript',
        path: ['itemFilter'],
      });
    }
    if (op.context !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'context on an HTML operation requires jsonScript',
        path: ['context'],
      });
    }
    const parsedItems = selectorSchemaV2.safeParse(op.items);
    if (!parsedItems.success) {
      for (const issue of parsedItems.error.issues) {
        ctx.addIssue({ code: 'custom', message: issue.message, path: ['items', ...issue.path] });
      }
    }
    for (const [key, entry] of Object.entries(op.map)) {
      const parsedEntry = htmlMapValueV2Schema.safeParse(entry);
      if (!parsedEntry.success) {
        const first = parsedEntry.error.issues[0];
        ctx.addIssue({
          code: 'custom',
          message: first?.message ?? 'invalid html map entry',
          path: ['map', key, ...(first?.path ?? [])],
        });
      }
    }
  });

const operationV2Schema = z.discriminatedUnion('response', [
  jsonOperationV2Schema,
  htmlOperationV2Schema,
]);

const GENRE_SECTION_ID_PATTERN = /^genre-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Checks that a `browseGenre` parameter value is a safe identifier or slug with
 * no URL delimiters, path traversal, percent-encoding or control characters.
 */
export function isSafeRecipeGenreValue(value: string): boolean {
  if (value.length === 0 || value.length > RECIPE_LIMITS.genreParamLength) return false;
  if (value.trim() !== value) return false;
  if (value === '.' || value === '..' || value.includes('..')) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const char = value[index];
    if (
      code <= 0x1f ||
      code === 0x7f ||
      char === '/' ||
      char === '\\' ||
      char === '?' ||
      char === '#' ||
      char === '&' ||
      char === ';' ||
      char === '@' ||
      char === '%' ||
      char === ':'
    ) {
      return false;
    }
  }
  return true;
}

const genreSectionItemSchema = z.strictObject({
  id: z
    .string({ error: 'genre id must be a string' })
    .min(1)
    .max(64)
    .refine((value) => GENRE_SECTION_ID_PATTERN.test(value), {
      error: 'genre id must be a lowercase slug starting with genre- (for example genre-action)',
    }),
  title: z.string({ error: 'genre title must be a string' }).min(1).max(80),
  genre: z
    .string({ error: 'genre param value must be a string' })
    .min(1)
    .max(RECIPE_LIMITS.genreParamLength)
    .refine(isSafeRecipeGenreValue, {
      error:
        'genre value must not contain slashes, backslashes, URL delimiters, percent signs, control characters or dot segments',
    }),
});

/**
 * Optional Discover section declarations. Each section explicitly references a
 * declared browse operation of the same kind; a missing capability/section is
 * omitted, never downgraded to a generic search.
 */
const sectionsSchema = z.strictObject({
  latest: z
    .strictObject({
      operation: z.literal('browseLatest', {
        error: 'latest must reference the browseLatest operation',
      }),
    })
    .optional(),
  popular: z
    .strictObject({
      operation: z.literal('browsePopular', {
        error: 'popular must reference the browsePopular operation',
      }),
    })
    .optional(),
  trending: z
    .strictObject({
      operation: z.literal('browseTrending', {
        error: 'trending must reference the browseTrending operation',
      }),
    })
    .optional(),
  recent: z
    .strictObject({
      operation: z.literal('browseRecent', {
        error: 'recent must reference the browseRecent operation',
      }),
    })
    .optional(),
  topRated: z
    .strictObject({
      operation: z.literal('browseTopRated', {
        error: 'topRated must reference the browseTopRated operation',
      }),
    })
    .optional(),
  finished: z
    .strictObject({
      operation: z.literal('browseFinished', {
        error: 'finished must reference the browseFinished operation',
      }),
    })
    .optional(),
  genres: z
    .strictObject({
      operation: z.literal('browseGenre', {
        error: 'genres must reference the browseGenre operation',
      }),
      items: z
        .array(genreSectionItemSchema, { error: 'genres.items must be an array' })
        .min(1, { error: 'genres.items must not be empty' })
        .max(RECIPE_LIMITS.genres, {
          error: `genres.items may declare at most ${RECIPE_LIMITS.genres} entries`,
        })
        .superRefine((items, ctx) => {
          const seen = new Set<string>();
          items.forEach((item, index) => {
            if (seen.has(item.id)) {
              ctx.addIssue({
                code: 'custom',
                message: `duplicate genre id "${item.id}"`,
                path: [index, 'id'],
              });
              return;
            }
            seen.add(item.id);
          });
        }),
    })
    .optional(),
});

export type RecipeGenreSectionItem = z.output<typeof genreSectionItemSchema>;

export type RecipeClientFilter = z.output<typeof clientFilterSchema>;
export type RecipePagination = z.output<typeof paginationSchema>;
export type RecipeSections = z.output<typeof sectionsSchema>;
export type RecipeOperation = z.output<typeof operationSchema>;
export type RecipeOperationV2 = z.output<typeof operationV2Schema>;
export type RecipeParamSpec = z.output<typeof paramSpecSchema>;
export type RecipeRequest = z.output<typeof requestSchema>;
export type RecipeRequestV2 = z.output<typeof requestV2Schema>;
export type RecipeParamSpecV2 = z.output<typeof paramSpecSchemaV2>;
export type RecipeRequestBodyV2 = z.output<typeof bodyV2Schema>;
export type RecipeRequestState = z.output<typeof requestStateSchema>;
export type RecipeMapEntry = z.output<typeof jsonMapValueSchema>;
export type RecipeMapEntryV2 = z.output<typeof jsonMapValueV2Schema>;
export type RecipeHtmlMapEntry = z.output<typeof htmlMapValueSchema>;
export type RecipeHtmlMapEntryV2 = z.output<typeof htmlMapValueV2Schema>;
export type RecipeTransformV2 = z.output<typeof transformSchemaV2>;
export type RecipeFirstWhere = z.output<typeof firstWhereSchema>;

/** One normalized step plan of a validated v2 operation (default single step). */
export interface RecipeOperationStepPlan {
  readonly index: number;
  readonly request: RecipeRequestV2;
  readonly language?: RecipeLanguagePlan;
}

/**
 * Returns the reviewed ordered request steps of a v2 operation. A single-step
 * operation keeps its existing `request` (and operation-level `language`) as
 * implicit step 0 with no behavior change; explicit `steps` are returned in
 * order with their own request plan and effective language grant (the final
 * step inherits operation-level `language` only when it does not declare one).
 */
export function recipeOperationSteps(op: RecipeOperationV2): readonly RecipeOperationStepPlan[] {
  if (op.steps !== undefined) {
    const last = op.steps.length - 1;
    return op.steps.map((step, index) => {
      const { language, ...request } = step;
      const effectiveLanguage = language ?? (index === last ? op.language : undefined);
      return {
        index,
        request: request as RecipeRequestV2,
        ...(effectiveLanguage !== undefined ? { language: effectiveLanguage } : {}),
      };
    });
  }
  if (op.request === undefined) return [];
  return [
    {
      index: 0,
      request: op.request,
      ...(op.language !== undefined ? { language: op.language } : {}),
    },
  ];
}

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
  op: RecipeOperation | RecipeOperationV2,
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
  if (op.response === 'json' || ('jsonScript' in op && op.jsonScript !== undefined)) {
    const contextKeys = new Set(Object.keys(op.context ?? {}));
    for (const [key, entry] of Object.entries(op.map)) {
      if (typeof entry !== 'object' || entry === null || !('template' in entry)) continue;
      const templateEntry = entry as {
        readonly template: string;
        readonly values?: Readonly<Record<string, string>>;
      };
      const parsed = parseTemplate(templateEntry.template);
      if (!parsed.ok) {
        addOperationIssue(ctx, operation, parsed.reason, ['map', key, 'template']);
        continue;
      }
      const valueKeys = new Set(
        templateEntry.values !== undefined ? Object.keys(templateEntry.values) : [],
      );
      for (const name of parsed.names) {
        if (name !== 'item' && !contextKeys.has(name) && !valueKeys.has(name)) {
          addOperationIssue(
            ctx,
            operation,
            `template placeholder {${name}} is not "item", a template value or a declared context entry`,
            ['map', key, 'template'],
          );
        }
      }
    }
  }
}

function checkScoreScale(
  ctx: z.RefinementCtx,
  operation: RecipeOperationName,
  op: RecipeOperationV2,
): void {
  if (op.scoreScale === undefined || 'communityScore' in op.map) return;
  addOperationIssue(ctx, operation, 'scoreScale needs a communityScore map field', ['scoreScale']);
}

const CLIENT_FILTER_LOCAL_PARAMS = ['query', 'page', 'limit', 'offset'] as const;

function checkClientFilter(
  ctx: z.RefinementCtx,
  operation: RecipeOperationName,
  op: RecipeOperationV2,
): void {
  const filter = op.clientFilter;
  if (filter === undefined) return;
  if (operation !== 'search') {
    addOperationIssue(ctx, operation, 'clientFilter is only allowed on the search operation', [
      'clientFilter',
    ]);
    return;
  }
  if (op.steps !== undefined) {
    addOperationIssue(
      ctx,
      operation,
      'clientFilter search operations are single-request and cannot declare steps',
      ['steps'],
    );
  }
  if (op.request !== undefined && op.request.method !== 'GET') {
    addOperationIssue(ctx, operation, 'clientFilter search operations must use GET', [
      'request',
      'method',
    ]);
  }
  if (op.pagination !== undefined) {
    addOperationIssue(
      ctx,
      operation,
      'clientFilter handles pagination locally and cannot be combined with server pagination',
      ['pagination'],
    );
  }
  if (op.request !== undefined) {
    for (const localName of CLIENT_FILTER_LOCAL_PARAMS) {
      if (Object.prototype.hasOwnProperty.call(op.request.params, localName)) {
        addOperationIssue(
          ctx,
          operation,
          `param "${localName}" is handled locally by clientFilter and must not be declared in request.params`,
          ['request', 'params', localName],
        );
      }
    }
  }
  for (const field of filter.fields) {
    if (!(field in op.map)) {
      addOperationIssue(ctx, operation, `clientFilter field "${field}" must be declared in map`, [
        'clientFilter',
        'fields',
      ]);
    }
  }
}

function checkPaginationOperation(
  ctx: z.RefinementCtx,
  operation: RecipeOperationName,
  op: RecipeOperation | RecipeOperationV2,
  declared: Readonly<Record<string, unknown>> | undefined,
): void {
  const pagination = op.pagination;
  if (pagination === undefined) return;
  if (declared === undefined) return;
  const requireParam = (name: string, expected: 'integer' | 'string'): void => {
    const spec = declared[name] as { readonly type?: string } | undefined;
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
  op: RecipeOperation | RecipeOperationV2,
  domains: readonly string[],
): void {
  checkMapOperation(ctx, operation, op);
  const explicitSteps = 'steps' in op ? op.steps : undefined;
  const singleRequest = 'request' in op ? op.request : undefined;
  if (explicitSteps !== undefined && singleRequest !== undefined) {
    addOperationIssue(ctx, operation, 'declare either request or steps, not both', ['steps']);
  }
  if (explicitSteps === undefined && singleRequest === undefined) {
    addOperationIssue(ctx, operation, 'an operation needs a request or steps', ['request']);
  }
  if (isRecipeBrowseOperation(operation) && explicitSteps !== undefined) {
    addOperationIssue(
      ctx,
      operation,
      'browse operations are single-request and cannot declare steps',
      ['steps'],
    );
  }
  const steps: Array<{
    readonly request: RecipeRequestV2;
    readonly index: number;
    readonly explicit: boolean;
  }> =
    explicitSteps !== undefined
      ? explicitSteps.map((step, index) => ({
          request: step as RecipeRequestV2,
          index,
          explicit: true,
        }))
      : singleRequest !== undefined
        ? [{ request: singleRequest as RecipeRequestV2, index: 0, explicit: false }]
        : [];
  const finalStep = steps[steps.length - 1];
  checkPaginationOperation(ctx, operation, op, finalStep?.request.params);
  if (
    isRecipeBrowseOperation(operation) &&
    steps.length > 0 &&
    steps[0]!.request.method !== 'GET'
  ) {
    addOperationIssue(ctx, operation, 'browse operations must use GET', ['request', 'method']);
  }
  if (operation === 'browseGenre' && steps.length > 0) {
    const genreParam = steps[0]!.request.params['genre'];
    if (genreParam === undefined) {
      addOperationIssue(ctx, operation, 'browseGenre must declare a string "genre" param', [
        'request',
        'params',
        'genre',
      ]);
    } else if (genreParam.type !== 'string') {
      addOperationIssue(ctx, operation, 'browseGenre "genre" param must be a string', [
        'request',
        'params',
        'genre',
        'type',
      ]);
    } else {
      if (typeof genreParam.default === 'string' && !isSafeRecipeGenreValue(genreParam.default)) {
        addOperationIssue(
          ctx,
          operation,
          'browseGenre "genre" default must be a safe genre value',
          ['request', 'params', 'genre', 'default'],
        );
      }
      if (genreParam.enum !== undefined) {
        genreParam.enum.forEach((entry, index) => {
          if (typeof entry === 'string' && !isSafeRecipeGenreValue(entry)) {
            addOperationIssue(
              ctx,
              operation,
              'browseGenre "genre" enum entries must be safe genre values',
              ['request', 'params', 'genre', 'enum', index],
            );
          }
        });
      }
    }
  }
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
  if (operation !== 'pages' && op.imageReferer !== undefined) {
    addOperationIssue(ctx, operation, 'imageReferer is only allowed on the pages operation', [
      'imageReferer',
    ]);
  }
  for (const step of steps) {
    const derived = new Set<string>();
    if (op.pagination?.mode === 'offset' && step === finalStep) {
      derived.add(op.pagination.pageParam);
    }
    const parsed = parseTemplate(step.request.url);
    if (parsed.ok) {
      const body = step.request.body;
      if (body !== undefined) {
        const fields = body.kind === 'graphql' ? body.variables : body.fields;
        for (const value of Object.values(fields ?? {})) {
          if (typeof value === 'object' && value !== null && 'param' in value) {
            derived.add(value.param);
          }
        }
      }
      for (const name of Object.keys(step.request.params)) {
        const spec = step.request.params[name] as { readonly from?: unknown } | undefined;
        const from = spec?.from;
        if (typeof from === 'string') {
          const ref = parseRecipeStepRef(from);
          if (ref.ok && ref.stepIndex >= step.index) {
            addOperationIssue(
              ctx,
              operation,
              `param "${name}" must reference an earlier declared step (no self or forward references)`,
              step.explicit
                ? ['steps', step.index, 'params', name, 'from']
                : ['request', 'params', name, 'from'],
            );
          }
        }
        if (!parsed.names.includes(name) && !derived.has(name)) {
          addOperationIssue(
            ctx,
            operation,
            `declared param "${name}" is not used in the url template`,
            step.explicit ? ['steps', step.index, 'params', name] : ['request', 'params', name],
          );
        }
      }
    }
    if (parsed.ok && parsed.names.length === 0 && URL.canParse(step.request.url)) {
      const host = new URL(step.request.url).hostname;
      if (!isDeclaredRecipeHost(domains, host)) {
        addOperationIssue(
          ctx,
          operation,
          `request host "${host}" is not in domains`,
          step.explicit ? ['steps', step.index, 'url'] : ['request', 'url'],
        );
      }
    }
  }
}

/**
 * A v2 language grant is part of the request plan: its query name may not
 * already be a declared request param or a literal query parameter, a chapter
 * full feed must filter locally, and a local filter belongs only to chapters.
 */
function checkLanguagePlanFor(
  ctx: z.RefinementCtx,
  operation: RecipeOperationName,
  plan: RecipeLanguagePlan | undefined,
  request: RecipeRequestV2,
  path: readonly (string | number)[],
): void {
  if (plan === undefined || plan.mode === 'none') return;
  if (plan.mode === 'full-feed') {
    if (operation !== 'chapters') {
      addOperationIssue(ctx, operation, 'full-feed is only supported for chapters', path);
      return;
    }
    if (plan.localFilter === undefined) {
      addOperationIssue(
        ctx,
        operation,
        'a full-feed chapters operation must declare localFilter: chapter-language',
        path,
      );
    }
    return;
  }
  if (Object.prototype.hasOwnProperty.call(request.params, plan.queryParam)) {
    addOperationIssue(
      ctx,
      operation,
      `language query param "${plan.queryParam}" is also a declared request param`,
      [...path, 'queryParam'],
    );
    return;
  }
  const queryStart = request.url.indexOf('?');
  if (queryStart >= 0) {
    const query = request.url.slice(queryStart + 1);
    const names = new URLSearchParams(query).keys();
    for (const name of names) {
      if (name === plan.queryParam) {
        addOperationIssue(
          ctx,
          operation,
          `language query param "${plan.queryParam}" already appears in the URL template`,
          [...path, 'queryParam'],
        );
        return;
      }
    }
  }
}

function checkLanguagePlan(
  ctx: z.RefinementCtx,
  operation: RecipeOperationName,
  op: RecipeOperationV2,
): void {
  if (op.steps !== undefined) {
    const last = op.steps.length - 1;
    for (let index = 0; index < op.steps.length; index += 1) {
      const step = op.steps[index]!;
      const { language, ...request } = step;
      checkLanguagePlanFor(ctx, operation, language, request as RecipeRequestV2, [
        'steps',
        index,
        'language',
      ]);
    }
    if (op.language !== undefined) {
      if (op.steps[last]?.language !== undefined) {
        addOperationIssue(
          ctx,
          operation,
          'language is already declared by the final step; declare it once',
          ['language'],
        );
      } else {
        const { ...finalRequest } = op.steps[last]!;
        checkLanguagePlanFor(ctx, operation, op.language, finalRequest as RecipeRequestV2, [
          'language',
        ]);
      }
    }
    return;
  }
  if (op.request === undefined) return;
  checkLanguagePlanFor(ctx, operation, op.language, op.request, ['language']);
}

const operationsSchema = z.strictObject({
  search: operationSchema.optional(),
  detail: operationSchema.optional(),
  chapters: operationSchema.optional(),
  pages: operationSchema.optional(),
});

const operationsV2Schema = z.strictObject({
  search: operationV2Schema.optional(),
  detail: operationV2Schema.optional(),
  chapters: operationV2Schema.optional(),
  pages: operationV2Schema.optional(),
  browseLatest: operationV2Schema.optional(),
  browsePopular: operationV2Schema.optional(),
  browseTrending: operationV2Schema.optional(),
  browseRecent: operationV2Schema.optional(),
  browseTopRated: operationV2Schema.optional(),
  browseFinished: operationV2Schema.optional(),
  browseGenre: operationV2Schema.optional(),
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

const recipeLanguagesV1Schema = z
  .array(z.string().min(2).max(35), { error: 'languages must be an array' })
  .min(1, { error: 'languages must not be empty' });

/**
 * A v2 document declares canonical language codes only: they are the values a
 * `repeated` all-languages request may put on the wire, so an upstream alias
 * belongs in `languageAliases`, never in this list.
 */
const recipeLanguagesV2Schema = z
  .array(z.string().min(2).max(MAX_LANGUAGE_TAG_LENGTH), { error: 'languages must be an array' })
  .min(1, { error: 'languages must not be empty' })
  .max(64, { error: 'languages has too many entries' })
  .superRefine((languages, ctx) => {
    const seen = new Set<string>();
    languages.forEach((language, index) => {
      const canonical = normalizeLanguageTag(language);
      if (canonical === undefined || canonical !== language) {
        ctx.addIssue({
          code: 'custom',
          message: 'must be a canonical language code',
          path: [index],
        });
        return;
      }
      if (seen.has(language)) {
        ctx.addIssue({ code: 'custom', message: 'duplicate language', path: [index] });
        return;
      }
      seen.add(language);
    });
  });

const contentFlagsSchema = z.strictObject({
  nsfw: z.boolean(),
  suggestive: z.boolean(),
  violence: z.boolean(),
});

const capabilitiesSchema = z
  .array(z.enum(RECIPE_OPERATIONS), { error: 'capabilities must be an array of operations' })
  .min(1)
  .max(RECIPE_OPERATIONS.length);

const recipeIdentityShape = {
  id: z.string().refine(isSlug, {
    error: 'must be a lowercase slug (a-z, 0-9, single hyphens)',
  }),
  name: z.string().min(1).max(120),
  version: z.string().refine(isSemver, { error: 'must be a three-part numeric version' }),
  source: httpsUrlSchema,
  /**
   * Host-derived cover Referer opt-in: cover images derived from this recipe
   * carry `<source origin>/` as their Referer. `source` is already https-only,
   * so the derived referer is always an https root origin; no free text.
   */
  imageReferer: z.literal('origin').optional(),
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
  languageAliases: languageAliasesSchema.optional(),
  contentFlags: contentFlagsSchema,
  capabilities: capabilitiesSchema,
};

interface RecipeOperationSet {
  readonly capabilities: readonly RecipeOperationName[];
  readonly operations: Readonly<Record<string, RecipeOperation | RecipeOperationV2 | undefined>>;
  readonly domains: readonly string[];
  readonly sections?: RecipeSections | undefined;
}

function checkRecipeOperations(
  recipe: RecipeOperationSet,
  ctx: z.RefinementCtx,
  languagePlan: boolean,
): void {
  const declared = new Set(recipe.capabilities);
  if (declared.size !== recipe.capabilities.length) {
    ctx.addIssue({
      code: 'custom',
      message: 'capabilities must not repeat',
      path: ['capabilities'],
    });
  }
  const operationNames = RECIPE_OPERATIONS.filter((name) => recipe.operations[name] !== undefined);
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
    if (operation === undefined) continue;
    checkOperation(ctx, name, operation, recipe.domains);
    if (languagePlan) {
      checkLanguagePlan(ctx, name, operation as RecipeOperationV2);
      checkScoreScale(ctx, name, operation as RecipeOperationV2);
      checkClientFilter(ctx, name, operation as RecipeOperationV2);
    } else {
      const newer = isRecipeSearchShapedOperation(name)
        ? RECIPE_V2_MAP_FIELDS
        : name === 'detail'
          ? RECIPE_V2_DETAIL_FIELDS
          : [];
      for (const key of newer) {
        if (key in operation.map) {
          addOperationIssue(ctx, name, `map field "${key}" needs schemaVersion 2`, ['map', key]);
        }
      }
    }
  }
  if (languagePlan && recipe.sections !== undefined) {
    const sectionOperation = (
      section: 'latest' | 'popular' | 'trending' | 'recent' | 'topRated' | 'finished',
    ): void => {
      const reference = recipe.sections?.[section]?.operation;
      if (reference === undefined) return;
      if (recipe.operations[reference] === undefined || !declared.has(reference)) {
        ctx.addIssue({
          code: 'custom',
          message: `section "${section}" references an undeclared operation "${reference}"`,
          path: ['sections', section, 'operation'],
        });
      }
    };
    sectionOperation('latest');
    sectionOperation('popular');
    sectionOperation('trending');
    sectionOperation('recent');
    sectionOperation('topRated');
    sectionOperation('finished');

    const genresSection = recipe.sections.genres;
    if (genresSection !== undefined) {
      const reference = genresSection.operation;
      const genreOp = recipe.operations[reference] as RecipeOperationV2 | undefined;
      if (genreOp === undefined || !declared.has(reference)) {
        ctx.addIssue({
          code: 'custom',
          message: `section "genres" references an undeclared operation "${reference}"`,
          path: ['sections', 'genres', 'operation'],
        });
      } else {
        const genreSpec = genreOp.request?.params['genre'];
        if (genreSpec !== undefined && genreSpec.type === 'string') {
          genresSection.items.forEach((item, index) => {
            if (genreSpec.minLength !== undefined && item.genre.length < genreSpec.minLength) {
              ctx.addIssue({
                code: 'custom',
                message: `genre "${item.id}" value is shorter than browseGenre genre minLength`,
                path: ['sections', 'genres', 'items', index, 'genre'],
              });
            }
            if (genreSpec.maxLength !== undefined && item.genre.length > genreSpec.maxLength) {
              ctx.addIssue({
                code: 'custom',
                message: `genre "${item.id}" value exceeds browseGenre genre maxLength`,
                path: ['sections', 'genres', 'items', index, 'genre'],
              });
            }
            if (genreSpec.enum !== undefined && !genreSpec.enum.includes(item.genre)) {
              ctx.addIssue({
                code: 'custom',
                message: `genre "${item.id}" value "${item.genre}" is not in browseGenre genre enum`,
                path: ['sections', 'genres', 'items', index, 'genre'],
              });
            }
          });
        }
      }
    }
  }
}

const recipeDocumentV1Schema = z
  .strictObject({
    schemaVersion: z.literal(RECIPE_SCHEMA_VERSION_V1, {
      error: `schemaVersion must be ${RECIPE_SCHEMA_VERSION_V1}`,
    }),
    ...recipeIdentityShape,
    languages: recipeLanguagesV1Schema,
    operations: operationsSchema,
  })
  .superRefine((recipe, ctx) => checkRecipeOperations(recipe, ctx, false));

const recipeDocumentV2Schema = z
  .strictObject({
    schemaVersion: z.literal(RECIPE_SCHEMA_VERSION, {
      error: `schemaVersion must be ${RECIPE_SCHEMA_VERSION}`,
    }),
    ...recipeIdentityShape,
    languages: recipeLanguagesV2Schema,
    operations: operationsV2Schema,
    sections: sectionsSchema.optional(),
  })
  .superRefine((recipe, ctx) => checkRecipeOperations(recipe, ctx, true));

export type RecipeV1 = z.output<typeof recipeDocumentV1Schema>;
export type RecipeV2 = z.output<typeof recipeDocumentV2Schema>;
/** One recipe document in either supported format. */
export type Recipe = RecipeV1 | RecipeV2;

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
  const schemaVersion =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as { readonly schemaVersion?: unknown }).schemaVersion
      : undefined;
  if (
    typeof input === 'object' &&
    input !== null &&
    !Array.isArray(input) &&
    'schemaVersion' in input &&
    !(RECIPE_SUPPORTED_SCHEMA_VERSIONS as readonly unknown[]).includes(schemaVersion)
  ) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.unsupportedVersion,
        `Recipe schemaVersion ${String(schemaVersion)} is not supported (expected ${RECIPE_SUPPORTED_SCHEMA_VERSIONS.join(' or ')}).`,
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
  const parsed =
    schemaVersion === RECIPE_SCHEMA_VERSION_V1
      ? recipeDocumentV1Schema.safeParse(input)
      : schemaVersion === RECIPE_SCHEMA_VERSION
        ? recipeDocumentV2Schema.safeParse(input)
        : recipeDocumentV1Schema.safeParse(input);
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
  const schemaVersion =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as { readonly schemaVersion?: unknown }).schemaVersion
      : undefined;
  if (schemaVersion === RECIPE_SCHEMA_VERSION_V1)
    return recipeDocumentV1Schema.safeParse(input).success;
  if (schemaVersion === RECIPE_SCHEMA_VERSION)
    return recipeDocumentV2Schema.safeParse(input).success;
  return false;
}
