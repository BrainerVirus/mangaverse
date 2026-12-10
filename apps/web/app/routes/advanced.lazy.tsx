import { createLazyFileRoute, Link, Outlet, useChildMatches } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  PageContainer,
  PageHeader,
} from '@app/design-system';
import { SETTINGS_NAV_SECTIONS } from '@/features/settings';

export const Route = createLazyFileRoute('/advanced')({
  component: AdvancedRoute,
});

const ADVANCED_TOOLS = SETTINGS_NAV_SECTIONS.filter((section) => section.title === 'Advanced')
  .flatMap((section) => section.items)
  .filter((item) => item.to !== '/advanced');

function AdvancedRoute() {
  // The matches on screen, not the URL: the URL moves when a navigation starts, and reading it
  // here swapped the hub for an empty outlet (a blank frame) until the next page committed.
  const hasChildPage = useChildMatches({ select: (matches) => matches.length > 0 });

  if (hasChildPage) {
    return <Outlet />;
  }

  return (
    <PageContainer variant="read">
      <section aria-label="Advanced" className="flex flex-col gap-6">
        <PageHeader
          title="Advanced"
          description="Tools for customizing themes, troubleshooting, and moving titles between providers."
        />
        <div className="grid gap-3">
          {ADVANCED_TOOLS.map((item) => (
            <Card key={item.to} className="transition-colors hover:bg-muted/40">
              <Link to={item.to} className="block w-full text-left">
                <CardHeader className="flex flex-row items-center justify-between gap-4 pb-2">
                  <div>
                    <CardTitle level={2} className="text-base">
                      {item.label}
                    </CardTitle>
                    <CardDescription>{item.description}</CardDescription>
                  </div>
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </CardHeader>
              </Link>
            </Card>
          ))}
        </div>
      </section>
    </PageContainer>
  );
}
