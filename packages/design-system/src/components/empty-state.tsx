import * as React from 'react';
import { useRef } from 'react';
import { useGSAP } from '@gsap/react';
import { fadeIn } from '../motion/index.js';
import { useReducedMotion } from '../motion/index.js';
import { BookX, Database, Search, ChevronRight, Archive } from 'lucide-react';
import { cn } from '../lib/cn.js';
import { StateFrame } from './state-frame.js';
import { Button } from './ui/button.js';

export type EmptyStateType =
  | 'no-library'
  | 'no-provider'
  | 'no-results'
  | 'search-prompt'
  | 'manga-not-found'
  | 'chapter-not-found'
  | 'provider-not-found'
  | 'no-chapters'
  | 'no-backups';

export interface EmptyStateProps {
  type: EmptyStateType;
  /** Localised heading; falls back to the type's English default. */
  title?: string;
  /** Localised body; falls back to the type's English default. */
  description?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
}

const emptyStateConfig: Record<
  EmptyStateType,
  { icon: React.ReactNode; title: string; description: string }
> = {
  'no-library': {
    icon: <BookX className="size-12 text-muted-foreground" />,
    title: 'Your shelf is empty',
    description: 'Start by adding manga to your library from a provider.',
  },
  'no-provider': {
    icon: <Database className="size-12 text-muted-foreground" />,
    title: 'No provider installed',
    description: 'Install a provider to start discovering and reading manga.',
  },
  'no-results': {
    icon: <Search className="size-12 text-muted-foreground" />,
    title: 'No results found',
    description: 'Try adjusting your search or browse for different content.',
  },
  'search-prompt': {
    icon: <Search className="size-12 text-muted-foreground" />,
    title: 'Search your manga',
    description: 'Type a title to search your library and your enabled sources.',
  },
  'manga-not-found': {
    icon: <BookX className="size-12 text-muted-foreground" />,
    title: 'Manga not found',
    description:
      'This title is not saved on this device. It may have been removed, or the link is wrong.',
  },
  'chapter-not-found': {
    icon: <BookX className="size-12 text-muted-foreground" />,
    title: 'Chapter not found',
    description:
      'This chapter is not saved on this device. It may have been removed, or the link is wrong.',
  },
  'provider-not-found': {
    icon: <Database className="size-12 text-muted-foreground" />,
    title: 'Provider not found',
    description:
      'This provider is not installed on this device. It may have been removed, or the link is wrong.',
  },
  'no-chapters': {
    icon: <ChevronRight className="size-12 text-muted-foreground" />,
    title: 'No chapters available',
    description: "This manga doesn't have any chapters from this provider yet.",
  },
  'no-backups': {
    icon: <Archive className="size-12 text-muted-foreground" />,
    title: 'No backups found',
    description: 'Create a backup to restore your library and settings later.',
  },
};

export function EmptyState({ type, title, description, action }: EmptyStateProps) {
  const ref = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const config = emptyStateConfig[type];

  useGSAP(
    () => {
      if (!ref.current) return;
      fadeIn(ref.current, { reducedMotion });
    },
    { scope: ref, dependencies: [reducedMotion, type] },
  );

  return (
    <StateFrame
      ref={ref}
      padding="compact"
      align="center"
      className={cn('@container w-full text-center', reducedMotion ? 'opacity-100' : 'opacity-0')}
    >
      {/* On a wide page the state is one row from side to side; it stays a centred column elsewhere. */}
      <div className="flex w-full flex-col items-center gap-4 @4xl:flex-row @4xl:gap-6 @4xl:rounded-box @4xl:edge @4xl:bg-card @4xl:p-6 @4xl:text-start">
        {/* §2.6: a stamp — the theme's hero texture as a ring around an opaque disc with the
          theme's edge, so the texture never sits under the icon. */}
        <div className="relative isolate grid size-24 shrink-0 place-items-center">
          <span
            aria-hidden="true"
            data-state-texture=""
            className="texture-hero pointer-events-none absolute inset-0 -z-10 rounded-badge"
          />
          <div className="grid size-18 place-items-center rounded-badge edge bg-background">
            <div className="opacity-50">{config.icon}</div>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2 @4xl:flex-1">
          <h2 className="type-heading text-foreground">{title ?? config.title}</h2>
          <p className="type-body max-w-sm text-muted-foreground @4xl:max-w-prose">
            {description ?? config.description}
          </p>
        </div>
        {action && (
          <Button onClick={action.onClick} className="mt-2 @4xl:mt-0" variant="default">
            {action.label}
          </Button>
        )}
      </div>
    </StateFrame>
  );
}
