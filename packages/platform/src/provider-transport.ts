import { readOnlyGraphqlDocumentProblem } from '@app/shared';
import * as z from 'zod';

/**
 * Per-install desktop transport policy (S14b, proposal §4 / §A.5 T4). The
 * renderer mirrors the reviewed v2 operation declarations into main so main can
 * enforce the same method, origin/path/query, header, body and state grants as
 * the renderer host. The policy is a lookup table, not authority: main checks
 * every field against its own allowlist, address and budget rules before I/O.
 */

export const PROVIDER_TRANSPORT_METHODS = ['GET', 'HEAD', 'POST'] as const;
export type ProviderTransportMethod = (typeof PROVIDER_TRANSPORT_METHODS)[number];

export const PROVIDER_CONTEXT_HEADERS = ['referer', 'origin', 'user-agent'] as const;
export type ProviderContextHeader = (typeof PROVIDER_CONTEXT_HEADERS)[number];

export const PROVIDER_BODY_KINDS = ['form', 'json', 'graphql'] as const;
export type ProviderTransportBodyKind = (typeof PROVIDER_BODY_KINDS)[number];

/** Largest POST body a reviewed v2 operation may send; mirrors the recipe cap. */
export const PROVIDER_TRANSPORT_MAX_BODY_BYTES = 16 * 1024;

export const PROVIDER_BODY_CONTENT_TYPES: Readonly<Record<ProviderTransportBodyKind, string>> = {
  form: 'application/x-www-form-urlencoded',
  json: 'application/json',
  graphql: 'application/json',
};

const providerBodyValueSchema = z.union([
  z.string().max(1024),
  z.number().refine(Number.isFinite, { error: 'must be a finite number' }),
  z.boolean(),
  z.strictObject({ param: z.string().min(1).max(64) }),
]);

const providerBodyFieldsSchema = z
  .record(
    z
      .string()
      .min(1)
      .max(64)
      .refine((value) => /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value)),
    providerBodyValueSchema,
  )
  .refine((fields) => Object.keys(fields).length <= 32, { message: 'too many body fields' });

export const providerTransportBodySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('form'), fields: providerBodyFieldsSchema }),
  z.strictObject({ kind: z.literal('json'), fields: providerBodyFieldsSchema }),
  z
    .strictObject({
      kind: z.literal('graphql'),
      operationName: z
        .string()
        .min(1)
        .max(64)
        .refine((value) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)),
      document: z.string().min(1).max(8192),
      variables: providerBodyFieldsSchema.optional(),
    })
    .superRefine((body, ctx) => {
      const problem = readOnlyGraphqlDocumentProblem(body.document, body.operationName);
      if (problem !== undefined) {
        ctx.addIssue({ code: 'custom', message: problem, path: ['document'] });
      }
    }),
]);
export type ProviderTransportBody = z.output<typeof providerTransportBodySchema>;

export const providerTransportStateSchema = z
  .strictObject({
    cookies: z.literal('isolated').optional(),
    token: z
      .strictObject({
        slot: z
          .string()
          .min(1)
          .max(32)
          .refine((value) => /^[a-z0-9][a-z0-9-]*$/.test(value)),
        header: z.enum(['authorization', 'cookie']),
        scheme: z.enum(['bearer']).optional(),
      })
      .optional(),
  })
  .refine((state) => state.cookies !== undefined || state.token !== undefined, {
    message: 'state must declare cookies or a token slot',
  });
export type ProviderTransportState = z.output<typeof providerTransportStateSchema>;

export const providerQueryGrantSchema = z.strictObject({
  literalValues: z.array(z.string().max(2048)).max(32).optional(),
  dynamic: z.boolean().optional(),
  maxValues: z.number().int().min(1).max(64).optional(),
});
export type ProviderQueryGrant = z.output<typeof providerQueryGrantSchema>;

export const providerParamSpecSchema = z.strictObject({
  type: z.enum(['string', 'integer', 'boolean']),
  min: z.number().optional(),
  max: z.number().optional(),
  minLength: z.number().int().nonnegative().optional(),
  maxLength: z.number().int().nonnegative().optional(),
  enum: z
    .array(z.union([z.string(), z.number(), z.boolean()]))
    .max(50)
    .optional(),
});
export type ProviderParamSpec = z.output<typeof providerParamSpecSchema>;

const providerOperationStepTransportSchema = z.strictObject({
  method: z.enum(PROVIDER_TRANSPORT_METHODS),
  url: z
    .string()
    .min(8)
    .max(2048)
    .refine((value) => value.startsWith('https://'), { error: 'must be an https template' }),
  response: z.enum(['html', 'json']).optional(),
  params: z.record(z.string().min(1).max(64), providerParamSpecSchema).optional(),
  query: z.record(z.string().min(1).max(64), providerQueryGrantSchema).optional(),
  headers: z
    .record(
      z
        .string()
        .min(1)
        .max(64)
        .refine((value) => /^[A-Za-z0-9-]+$/.test(value)),
      z.string().max(512),
    )
    .refine((headers) => Object.keys(headers).length <= 4, { message: 'too many headers' })
    .optional(),
  contextHeaders: z
    .array(z.enum(PROVIDER_CONTEXT_HEADERS))
    .max(PROVIDER_CONTEXT_HEADERS.length)
    .refine((headers) => new Set(headers).size === headers.length)
    .optional(),
  state: providerTransportStateSchema.optional(),
  body: providerTransportBodySchema.optional(),
});
export type ProviderOperationTransport = z.output<typeof providerOperationStepTransportSchema>;

/** A single reviewed request plan or an ordered multi-step plan (at most three steps). */
export const providerOperationTransportSchema = z.union([
  providerOperationStepTransportSchema,
  z.strictObject({
    steps: z
      .array(providerOperationStepTransportSchema)
      .min(1)
      .max(3, { message: 'too many request steps' }),
  }),
]);
export type ProviderOperationPlan = z.output<typeof providerOperationTransportSchema>;

export const providerTransportPolicySchema = z.strictObject({
  sourceUrl: z.string().max(2048).optional(),
  operations: z.strictObject({
    search: providerOperationTransportSchema.optional(),
    detail: providerOperationTransportSchema.optional(),
    chapters: providerOperationTransportSchema.optional(),
    pages: providerOperationTransportSchema.optional(),
    browseLatest: providerOperationTransportSchema.optional(),
    browsePopular: providerOperationTransportSchema.optional(),
    browseTrending: providerOperationTransportSchema.optional(),
    browseRecent: providerOperationTransportSchema.optional(),
    browseTopRated: providerOperationTransportSchema.optional(),
    browseFinished: providerOperationTransportSchema.optional(),
    browseGenre: providerOperationTransportSchema.optional(),
  }),
});
export type ProviderTransportPolicy = z.output<typeof providerTransportPolicySchema>;

/**
 * A per-install Electron session partition name bound to installation identity
 * and reviewed digest. A digest change yields a new partition, so cookies from
 * the previous recipe revision can never bleed into the new install.
 */
export function providerPartitionName(providerId: string, digest?: string): string {
  const normalizedId =
    providerId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '-')
      .slice(0, 64) || 'provider';
  const normalizedDigest =
    digest === undefined
      ? ''
      : digest
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 24);
  return `persist:mv-provider-${normalizedId}-${normalizedDigest === '' ? 'default' : normalizedDigest}`;
}
