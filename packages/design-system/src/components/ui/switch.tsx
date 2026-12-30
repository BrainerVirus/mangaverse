import * as React from 'react';
import { createSwitchController, Switch as UiSdkSwitch, SwitchThumb } from '@ui-sdk/react/switch';
import { cn } from '@design-system/lib/cn.js';

interface SwitchProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'role'> {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}

const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  (
    {
      className,
      checked = false,
      onCheckedChange,
      onClick,
      disabled,
      defaultChecked,
      name,
      value,
      form,
      style,
      onKeyDown,
      ...props
    },
    ref,
  ) => {
    const controller = React.useMemo(() => createSwitchController(), []);
    // UI SDK reserves Enter for implicit form submission. The previous native
    // button toggled on Enter, and a switch is never the submit affordance, so
    // keep the old activation and stop the implicit submit.
    const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
      onKeyDown?.(event);
      if (event.key === 'Enter' && !event.repeat && !event.defaultPrevented) {
        event.preventDefault();
        controller.toggle();
      }
    };
    // UI SDK's form value is a string. The public button keeps its broader native
    // value type; only the engine call narrows it for the SDK.
    const stringValue = value === undefined ? undefined : String(value);
    // The track's inside is drawn 40x20 (`box-content`), and the theme's edge (DESIGN.md §2.6,
    // `--edge` at `--edge-width`) sits outside it, so the thumb's travel never depends on the edge
    // weight. The outer track is therefore theme-dependent: 40 + 2 x edge wide and 20 + 2 x edge
    // tall (Hanko Pop, 3px: 46x26; Sumi & Tone, 1.5px: 43x23; the soft themes, 1px: 42x22).
    // A coarse pointer gets its target from an invisible `after` layer, the Checkbox/Radio
    // mechanism. The layer is positioned against the 40x20 padding box: 4px across (48 wide,
    // covering any edge up to 4px, so the drawn track has no dead rim and the target clears 44)
    // and 12px down (44 tall). The base layer's coarse floor skips `[role="switch"]`, so the
    // drawn track keeps its size. A fine pointer has no layer.
    // m1: pressing squashes the thumb 2px wide (`scale-x-90` of 20px) in `press` linear time and
    // releases with the slide, over `standard` on `ease-stamp`: it passes its end by about a pixel
    // and comes back, over the track's edge at most. The press
    // is one condition on the one `group` (the track): `:active` and not disabled, natively,
    // by `aria-disabled` or by the SDK's `data-disabled`. Stacking `group-enabled:group-active:`
    // instead compiles to two nested `.group` ancestors and never matches. `motion-safe:` keeps
    // the squash out of reduced motion (OS or in-app); the shadow step swaps instantly.
    const thumbClassName = cn(
      'pointer-events-none block size-5 rounded-full border border-edge ring-0 transition-transform duration-standard ease-stamp motion-safe:group-[:active:not(:disabled,[aria-disabled=true],[data-disabled])]:scale-x-90 motion-safe:group-[:active:not(:disabled,[aria-disabled=true],[data-disabled])]:duration-press motion-safe:group-[:active:not(:disabled,[aria-disabled=true],[data-disabled])]:ease-linear motion-reduce:transition-none',
      checked ? 'translate-x-5 bg-primary-foreground' : 'translate-x-0 bg-surface shadow-sm',
    );

    return (
      <UiSdkSwitch
        {...props}
        controller={controller}
        onKeyDown={handleKeyDown}
        checked={checked}
        {...(defaultChecked !== undefined ? { defaultChecked } : {})}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(name !== undefined ? { name } : {})}
        {...(stringValue !== undefined ? { value: stringValue } : {})}
        {...(form !== undefined ? { form } : {})}
        {...(style !== undefined ? { style } : {})}
        ref={ref}
        className={cn(
          'peer group relative box-content inline-flex h-5 w-10 shrink-0 cursor-pointer items-center rounded-badge edge transition-colors duration-micro ease-ink-out motion-reduce:transition-none pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'bg-primary' : 'bg-muted',
          className,
        )}
        onClick={onClick}
        onCheckedChange={(next) => onCheckedChange?.(next)}
      >
        <SwitchThumb className={thumbClassName} />
      </UiSdkSwitch>
    );
  },
);
Switch.displayName = 'Switch';

export { Switch };
