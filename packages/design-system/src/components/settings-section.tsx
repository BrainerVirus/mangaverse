import * as React from 'react';
import { ChevronDown, AlertTriangle } from 'lucide-react';
import { cn } from '../lib/cn.js';
import { useStateReducer } from '../hooks/use-state-reducer.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.js';

export interface SettingsSectionProps {
  title: string;
  description?: string;
  children: React.ReactNode;
  collapsed?: boolean;
  danger?: boolean;
}

interface SectionState {
  readonly isOpen: boolean;
  /** Once opened the body stays mounted, so closing can ease the height down instead of cutting. */
  readonly hasOpened: boolean;
}

/** The only event is a toggle; the reducer needs no payload. */
function sectionReducer(state: SectionState, _toggle: 'toggle'): SectionState {
  return { isOpen: !state.isOpen, hasOpened: true };
}

export function SettingsSection({
  title,
  description,
  children,
  collapsed = false,
  danger = false,
}: SettingsSectionProps) {
  const [{ isOpen, hasOpened }, dispatch] = useStateReducer(sectionReducer, {
    isOpen: !collapsed,
    hasOpened: !collapsed,
  });
  const bodyId = React.useId();
  const bodyMounted = collapsed ? hasOpened : isOpen;

  return (
    // Compact by default (DESIGN density budget): the card's 16px interior with a 12px step from
    // the header to the body, so a settings page reads as one rhythm of divided rows.
    <Card className={cn('w-full', danger && 'border-destructive/40')}>
      <CardHeader className="pb-3">
        {/* DESIGN.md §4: the heading wraps the toggle, never the reverse. The h2 stays static and
            in the heading outline; the button inside it owns the expanded state and names the body
            it folds. The button inherits the heading's type (preflight `font: inherit`). */}
        <CardTitle level={2} size="heading">
          <button
            type="button"
            onClick={() => dispatch('toggle')}
            className={cn(
              'flex w-full items-center justify-between text-left',
              'rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
            )}
            aria-expanded={isOpen}
            // Only while the body is mounted: a reference to a missing id is invalid ARIA.
            aria-controls={bodyMounted ? bodyId : undefined}
          >
            <span className="flex items-center gap-2">
              {danger ? <AlertTriangle aria-hidden className="size-4 text-destructive" /> : null}
              <span className={cn(danger && 'text-destructive')}>{title}</span>
            </span>
            {collapsed ? (
              <ChevronDown
                aria-hidden
                className={cn(
                  'size-4 transition-transform duration-200 motion-reduce:transition-none',
                  !isOpen && '-rotate-90',
                )}
              />
            ) : null}
          </button>
        </CardTitle>
        {description && isOpen ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>

      {collapsed ? (
        hasOpened ? (
          <div id={bodyId} className="collapsible-grid" data-open={isOpen}>
            {/* Clip, not hidden: `hidden` is still a scroll container, so focusing or scrolling to a
                control while the row opens would scroll the body inside it and slide the control
                out from under the pointer. */}
            <div className="min-h-0 overflow-clip" inert={!isOpen}>
              <CardContent className="pt-0">{children}</CardContent>
            </div>
          </div>
        ) : null
      ) : isOpen ? (
        // A section that is not collapsible keeps its original behaviour: its body renders in
        // plain flow and the header still folds it, with no clipping wrapper and nothing that
        // could ease in from zero height when the page loads.
        <CardContent id={bodyId} className="pt-0">
          {children}
        </CardContent>
      ) : null}
    </Card>
  );
}
