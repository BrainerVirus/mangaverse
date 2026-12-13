import { NavList, NavRow, PageContainer, PageHeader } from '@app/design-system';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface SettingsNavItem {
  readonly label: string;
  readonly value: string;
  readonly to: string;
  readonly icon: LucideIcon;
}

export interface SettingsIndexPageProps {
  readonly sections: readonly {
    readonly title: string;
    readonly items: readonly SettingsNavItem[];
  }[];
  readonly currentPath?: string;
  readonly detail?: ReactNode;
  onNavigate: (to: string) => void;
}

export function SettingsIndexPage({
  sections,
  currentPath,
  detail,
  onNavigate,
}: SettingsIndexPageProps) {
  const split = detail !== undefined;
  return (
    <PageContainer variant="wide">
      <section aria-label="Settings" className="@container/settings flex flex-col gap-4">
        {/* Split view: the leaf page owns the heading; the hub header would paint a second one. */}
        {split ? null : (
          <PageHeader
            title="Settings"
            description="Manage app behavior, reading defaults, and data."
          />
        )}

        <div className={split ? 'flex gap-6' : ''}>
          <nav
            aria-label="Settings sections"
            className={
              split
                ? 'hidden w-70 shrink-0 flex-col gap-4 @settings-split/settings:flex'
                : 'grid grid-cols-1 gap-6 @3xl/settings:grid-cols-2'
            }
          >
            {sections.map((section) => (
              <section
                key={section.title}
                aria-label={section.title}
                className="flex flex-col gap-2"
              >
                <h2 className="type-heading text-foreground">{section.title}</h2>
                <NavList>
                  {section.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavRow
                        key={item.to}
                        title={item.label}
                        value={item.value}
                        icon={<Icon />}
                        current={currentPath === item.to}
                        render={
                          <button
                            type="button"
                            aria-label={`${item.label}, ${item.value}`}
                            onClick={() => onNavigate(item.to)}
                          />
                        }
                      />
                    );
                  })}
                </NavList>
              </section>
            ))}
          </nav>
          {split ? <div className="min-w-0 flex-1">{detail}</div> : null}
        </div>
      </section>
    </PageContainer>
  );
}
