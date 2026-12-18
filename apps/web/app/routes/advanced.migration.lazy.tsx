import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { MigrationPage } from '@/features/migration/index.js';

import { useMigrationController } from '../queries/use-migration-controller.js';

export const Route = createLazyFileRoute('/advanced/migration')({
  component: MigrationRoute,
});

function MigrationRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate();

  return (
    <MigrationPage
      {...useMigrationController(search, {
        onStepChange: (step) =>
          void navigate({
            to: '/advanced/migration',
            search: (previous) => ({ ...previous, step }),
          }),
      })}
      onClearHandoff={() => void navigate({ to: '/advanced/migration', search: {}, replace: true })}
    />
  );
}
