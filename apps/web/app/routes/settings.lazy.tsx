import { createLazyFileRoute, Outlet, useChildMatches, useNavigate } from '@tanstack/react-router';
import { SETTINGS_NAV_SECTIONS, SettingsIndexPage } from '@/features/settings';

export const Route = createLazyFileRoute('/settings')({
  component: SettingsRoute,
});

function SettingsRoute() {
  const navigate = useNavigate();
  // The matches on screen, not the URL: the URL moves when a navigation starts, and reading it
  // here swapped the hub for an empty outlet (a blank frame) until the next page committed.
  const hasChildPage = useChildMatches({ select: (matches) => matches.length > 0 });

  if (hasChildPage) {
    return <Outlet />;
  }

  return (
    <SettingsIndexPage
      sections={SETTINGS_NAV_SECTIONS}
      onNavigate={(to) => void navigate({ to })}
    />
  );
}
