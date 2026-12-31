import {
  NavList,
  NavRow,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
} from '@app/design-system';
import type { IconComponent } from '@app/design-system/icons';
import type { ReactNode } from 'react';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';

export interface SettingsNavItem {
  readonly label: string;
  /** The answer in force, when the row stands for one. A row that only leads somewhere has none. */
  readonly value?: string;
  readonly to: string;
  readonly icon: IconComponent;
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

export function SettingsIndexPage(props: SettingsIndexPageProps) {
  return (
    <LocaleScope>
      <LocalizedSettingsIndexPage {...props} />
    </LocaleScope>
  );
}

function LocalizedSettingsIndexPage({
  sections,
  currentPath,
  detail,
  onNavigate,
}: SettingsIndexPageProps) {
  const { t } = useLingui();
  const split = detail !== undefined;
  const renderSection = (section: SettingsIndexPageProps['sections'][number]) => (
    <section
      key={section.title}
      aria-label={section.title}
      className={split ? 'flex flex-col gap-1' : 'flex flex-col gap-1 surface-wide'}
    >
      <h2 className="type-heading text-foreground">{section.title}</h2>
      <NavList surface={split ? 'sidebar' : 'page'}>
        {section.items.map((item) => {
          const Icon = item.icon;
          const { label, value } = item;
          return (
            <NavRow
              key={item.to}
              title={item.label}
              // Beside a page the index is names only; the page holds the answers.
              {...(value !== undefined && !split ? { value, valuePlacement: 'end' as const } : {})}
              icon={<Icon />}
              compact={split}
              chevron={!split}
              current={currentPath === item.to}
              render={
                <button
                  type="button"
                  aria-label={
                    value === undefined
                      ? label
                      : t({
                          id: 'settings.nav.row',
                          comment:
                            'Accessible name of a settings hub row: its label, then its current value.',
                          message: `${label}, ${value}`,
                        })
                  }
                  onClick={() => onNavigate(item.to)}
                />
              }
            />
          );
        })}
      </NavList>
    </section>
  );
  return (
    <PageContainer {...(split ? { variant: 'wide' } : { variant: 'read', columns: 2 })}>
      <section
        aria-label={t({ id: 'settings.hub', message: `Settings` })}
        className="@container/settings flex flex-col gap-4"
      >
        {/* Split view: the leaf page owns the heading; the hub header would paint a second one. */}
        {split ? null : <PageHeader title={t({ id: 'settings.hub', message: `Settings` })} />}

        <div className={split ? 'flex gap-8' : ''}>
          <nav
            aria-label={t({ id: 'settings.sections', message: `Settings sections` })}
            className={
              split
                ? 'sticky top-8 hidden w-60 shrink-0 flex-col gap-6 self-start @settings-split/settings:flex'
                : undefined
            }
          >
            {split ? (
              sections.map(renderSection)
            ) : (
              <PageColumns snug>
                {/* The first group is the longest; the others share the second column. */}
                <PageColumn>{sections.slice(0, 1).map(renderSection)}</PageColumn>
                <PageColumn>{sections.slice(1).map(renderSection)}</PageColumn>
              </PageColumns>
            )}
          </nav>
          {split ? (
            // The page brings its own frame, so this one gives its margins back: above and below
            // always, and at the sides with no list there. A line stands between list and page.
            <div className="-my-4 min-h-dvh min-w-0 flex-1 border-border @max-settings-split/settings:page-bleed tablet:-my-6 desktop:-my-8 @settings-split/settings:border-s">
              {detail}
            </div>
          ) : null}
        </div>
      </section>
    </PageContainer>
  );
}
