import { PageContainer, Skeleton } from '@app/design-system';
import { createLazyFileRoute, Navigate } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';

export const Route = createLazyFileRoute('/advanced/developer')({
  component: DeveloperRoute,
});

const DeveloperPage = import.meta.env.DEVELOPER_TOOLS
  ? lazy(async () => ({
      default: (await import('@/features/developer/DeveloperPage.js')).DeveloperPage,
    }))
  : null;

function DeveloperRoute() {
  if (DeveloperPage === null) return <Navigate to="/advanced" replace />;
  return (
    <Suspense
      fallback={
        <PageContainer variant="read">
          <Skeleton className="h-7 w-48" />
        </PageContainer>
      }
    >
      <DeveloperPage />
    </Suspense>
  );
}
