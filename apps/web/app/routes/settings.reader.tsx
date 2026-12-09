import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/settings/reader')({
  validateSearch: (search: Record<string, unknown>): { title?: string; chapter?: string } => {
    const title = typeof search.title === 'string' ? search.title.trim() : '';
    const chapter = typeof search.chapter === 'string' ? search.chapter.trim() : '';
    return title ? (chapter ? { title, chapter } : { title }) : {};
  },
});
