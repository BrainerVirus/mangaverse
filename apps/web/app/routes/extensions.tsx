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
});

type ExtensionsSearch = {
  install?: boolean;
  recipe?: boolean;
};

export const Route = createFileRoute('/extensions')({
  validateSearch: (search: Record<string, unknown>): ExtensionsSearch =>
    extensionsSearchSchema.parse(search),
});
