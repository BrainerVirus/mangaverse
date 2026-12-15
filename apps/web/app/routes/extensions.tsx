import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

const extensionsSearchSchema = z.object({
  install: z
    .union([z.literal(true), z.literal('1'), z.literal(1)])
    .transform(() => true)
    .catch(false),
  recipe: z
    .union([z.literal(true), z.literal('1'), z.literal(1)])
    .transform(() => true)
    .catch(false),
  key: z
    .union([z.literal(true), z.literal('1'), z.literal(1)])
    .transform(() => true)
    .catch(false),
  provider: z.string().optional(),
  /** S15 reinstall target: the recipe review must replace this same provider. */
  reinstall: z.string().min(1).max(256).optional().catch(undefined),
});

type ExtensionsSearch = {
  install?: boolean;
  recipe?: boolean;
  key?: boolean;
  provider?: string | undefined;
  reinstall?: string | undefined;
};

export const Route = createFileRoute('/extensions')({
  validateSearch: (search: Record<string, unknown>): ExtensionsSearch =>
    extensionsSearchSchema.parse(search),
});
