import { forwardRef, type ReactNode } from 'react';
import { Button, cn, GlassSurface, Kbd, Tooltip } from '@app/design-system';
import {
  formatKeyboardShortcut,
  type KeyboardShortcut,
  type KeyboardShortcutAction,
} from '@app/shared';

/**
 * Flat stage chrome buttons (§7.6): stage ink, a white-tint plate fill on hover, the stage ink
 * focus ring, and a `scale .96` press only, never a translate, so tap geometry never shifts.
 */
const STAGE_BUTTON =
  'size-11 text-stage-foreground transition-transform [&_svg]:size-5 hover:bg-stage-foreground/10 hover:text-stage-foreground active:scale-96 focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent disabled:opacity-30 motion-reduce:active:scale-100';

function shortcutFor(
  shortcuts: readonly KeyboardShortcut[] | undefined,
  action: KeyboardShortcutAction,
): KeyboardShortcut | undefined {
  return shortcuts?.find((shortcut) => shortcut.action === action);
}

/** `Shift+ArrowRight` for `aria-keyshortcuts`; absent when the action has no binding. */
function ariaKeyShortcuts(shortcut: KeyboardShortcut | undefined): string | undefined {
  if (shortcut === undefined) return undefined;
  return [...(shortcut.modifiers ?? []), shortcut.key].join('+');
}

/** A stage tooltip face: the label plus its key hint as a `Kbd`. */
function stageTooltipLabel(label: string, hint: string | undefined): ReactNode {
  if (hint === undefined) return label;
  return (
    <span className="flex items-center gap-2">
      {label}
      <Kbd tone="stage">{hint}</Kbd>
    </span>
  );
}

export interface StageIconButtonProps {
  readonly label: string;
  /** The bound action whose key the tooltip and `aria-keyshortcuts` carry. */
  readonly action?: KeyboardShortcutAction | undefined;
  /** A literal key hint (the `?` help button); wins over `action`. */
  readonly hint?: string | undefined;
  readonly shortcuts?: readonly KeyboardShortcut[] | undefined;
  readonly side?: 'top' | 'bottom' | undefined;
  readonly disabled?: boolean | undefined;
  readonly hasPopup?: boolean | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly children: ReactNode;
}

/** One chrome icon button: stage tooltip (fine pointers) with its Kbd hint, scale press. */
export const StageIconButton = forwardRef<HTMLButtonElement, StageIconButtonProps>(
  function StageIconButton(
    { label, action, hint, shortcuts, side, disabled, hasPopup, onClick, children },
    ref,
  ) {
    const shortcut = action === undefined ? undefined : shortcutFor(shortcuts, action);
    const hintText =
      hint ?? (shortcut === undefined ? undefined : formatKeyboardShortcut(shortcut));
    return (
      <Tooltip side={side ?? 'top'} tone="reader" content={stageTooltipLabel(label, hintText)}>
        <Button
          ref={ref}
          size="icon"
          variant="ghost"
          className={STAGE_BUTTON}
          aria-label={label}
          aria-keyshortcuts={ariaKeyShortcuts(shortcut)}
          {...(hasPopup ? { 'aria-haspopup': 'dialog' as const } : {})}
          {...(disabled !== undefined ? { disabled } : {})}
          onClick={onClick}
        >
          {children}
        </Button>
      </Tooltip>
    );
  },
);

/**
 * The stage plate behind a chrome block; content sits beside it, never inside a second glass.
 * `bleed` pulls the plate 4px past its content on every side (the split plates), so a hover or
 * pressed fill never touches the plate's rounded edge while the controls keep their anchors.
 */
export function StagePlate({
  bleed = false,
  alignTop = false,
}: {
  readonly bleed?: boolean;
  /** The top plate keeps its row's own 6px top and bottom padding and overhangs its sides by the same 6px. */
  readonly alignTop?: boolean;
}) {
  return (
    <GlassSurface
      level="stage"
      tone="reader"
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute -z-10',
        alignTop ? 'inset-y-0 -inset-x-1.5' : bleed ? '-inset-1' : 'inset-0',
      )}
    />
  );
}
