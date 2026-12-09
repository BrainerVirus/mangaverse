import { createLazyFileRoute } from '@tanstack/react-router';
import { DesignSystemPage } from '../components/design-system/DesignSystemPage.js';

export const Route = createLazyFileRoute('/design-system')({
  component: DesignSystemRoute,
});

function DesignSystemRoute() {
  return <DesignSystemPage />;
}
