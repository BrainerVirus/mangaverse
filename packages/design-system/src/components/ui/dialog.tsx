import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import {
  BehaviorDialog,
  BehaviorDialogContent,
  BehaviorDialogDescription,
  BehaviorDialogTitle,
  BehaviorDialogTrigger,
  type BehaviorDialogContentProps,
  type BehaviorDialogDescriptionProps,
  type BehaviorDialogTitleProps,
} from '../../behaviors/dialog.js';
import { GlassSurface } from '../glass-surface.js';

/** The dialog root; control visibility with `open` and `onOpenChange`. */
const Dialog = BehaviorDialog;

/** The opening button; use `render` to compose it with the design-system Button. */
const DialogTrigger = BehaviorDialogTrigger;

/** Portaled modal popup with the shared scrim and thick-glass surface. */
const DialogContent = React.forwardRef<
  HTMLDivElement,
  Omit<BehaviorDialogContentProps, 'className' | 'backdropClassName' | 'positionerClassName'> & {
    className?: string;
  }
>(({ className, children, ...props }, ref) => (
  <BehaviorDialogContent
    {...props}
    ref={ref}
    backdropClassName="fixed inset-0 z-50 glass-scrim"
    positionerClassName="pointer-events-none fixed inset-0 z-50 flex items-center justify-center"
    className="pointer-events-auto outline-none"
    aria-modal="true"
  >
    <GlassSurface
      level="thick"
      className={cn('flex max-h-dvh w-full max-w-lg flex-col gap-4 overflow-y-auto p-6', className)}
    >
      {children}
    </GlassSurface>
  </BehaviorDialogContent>
));
DialogContent.displayName = 'DialogContent';

const DialogHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn('flex shrink-0 flex-col gap-1.5 text-center sm:text-left', className)}
      {...props}
    />
  ),
);
DialogHeader.displayName = 'DialogHeader';

const DialogFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn('flex shrink-0 flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  ),
);
DialogFooter.displayName = 'DialogFooter';

const DialogTitle = React.forwardRef<HTMLHeadingElement, BehaviorDialogTitleProps>(
  ({ className, ...props }, ref) => (
    <BehaviorDialogTitle ref={ref} className={cn('type-title', className)} {...props} />
  ),
);
DialogTitle.displayName = 'DialogTitle';

const DialogDescription = React.forwardRef<HTMLParagraphElement, BehaviorDialogDescriptionProps>(
  ({ className, ...props }, ref) => (
    <BehaviorDialogDescription
      ref={ref}
      className={cn('type-body text-muted-foreground', className)}
      {...props}
    />
  ),
);
DialogDescription.displayName = 'DialogDescription';

export {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
