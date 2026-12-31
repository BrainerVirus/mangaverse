import * as React from 'react';
import { ChevronDown, TriangleAlert } from '../icons/index.js';
import { cn } from '../lib/cn.js';
import { useStateReducer } from '../hooks/use-state-reducer.js';

export interface SettingsSectionProps {
  title: string;
  /** Only when the names and answers below cannot say it themselves (DESIGN.md §7.3). */
  description?: string;
  children: React.ReactNode;
  /** Starts folded behind its heading, which becomes the toggle. */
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

function SectionTitle({ title, danger }: { readonly title: string; readonly danger: boolean }) {
  return (
    <span className="flex items-center gap-2">
      {danger ? <TriangleAlert aria-hidden className="size-4 text-destructive" /> : null}
      <span className={cn(danger && 'text-destructive')}>{title}</span>
    </span>
  );
}

/**
 * A titled group: on the page itself on a phone, and on its own soft surface (`surface-wide`, never an
 * outline) from the tablet class up.
 */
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
  const help =
    description !== undefined && isOpen ? (
      <p className="max-w-prose type-meta text-muted-foreground">{description}</p>
    ) : null;

  if (!collapsed) {
    return (
      <section data-settings-section="" className="flex w-full min-w-0 flex-col gap-2 surface-wide">
        <h2 className="type-heading text-foreground">
          <SectionTitle title={title} danger={danger} />
        </h2>
        {help}
        <div>{children}</div>
      </section>
    );
  }

  // No gap here: it would stay behind under a folded body, so the body holds its own space.
  return (
    <section data-settings-section="" className="flex w-full min-w-0 flex-col surface-wide">
      {/* DESIGN.md §4: the heading wraps the toggle, never the reverse. The h2 stays static and
          in the heading outline; the button inside it owns the expanded state and names the body
          it folds. The button inherits the heading's type (preflight `font: inherit`). */}
      <h2 className="type-heading text-foreground">
        <button
          type="button"
          onClick={() => dispatch('toggle')}
          className="flex min-h-11 w-full items-center justify-between rounded-control text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          aria-expanded={isOpen}
          // Only while the body is mounted: a reference to a missing id is invalid ARIA.
          aria-controls={hasOpened ? bodyId : undefined}
        >
          <SectionTitle title={title} danger={danger} />
          <ChevronDown
            aria-hidden
            className={cn(
              'size-4 transition-transform duration-200 motion-reduce:transition-none',
              !isOpen && '-rotate-90',
            )}
          />
        </button>
      </h2>
      {help}
      {hasOpened ? (
        <div id={bodyId} className="collapsible-grid" data-open={isOpen}>
          {/* Clip, not hidden: `hidden` is still a scroll container, so focusing or scrolling to a
              control while the row opens would scroll the body inside it and slide the control
              out from under the pointer. */}
          <div className="min-h-0 overflow-clip" inert={!isOpen}>
            <div className="pt-2">{children}</div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
