import { createFileRoute } from '@tanstack/react-router';
import { isPublisherFingerprint, isSafeExternalUrl } from '@app/platform';
import { z } from 'zod';

const addLink = z.object({
  recipe: z.string().refine((url) => isSafeExternalUrl(url) && new URL(url).protocol === 'https:'),
  fp: z.string().refine(isPublisherFingerprint).optional(),
});

export const Route = createFileRoute('/providers/add')({
  validateSearch: (search: Record<string, unknown>) => {
    const { recipe, fp } = addLink.parse(search);
    return { recipe, ...(fp === undefined ? {} : { fp }) };
  },
});
