export const syncQueryKeys = {
  all: ['sync'] as const,
  overview: () => ['sync', 'overview'] as const,
};
