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
    // The track is drawn 44x24. A coarse pointer gets a 44x44 target from an invisible `after`
    // layer, the Checkbox/Radio mechanism. The layer is positioned against the padding box,
    // which the 2px border shrinks to 40x20, so the insets are 2px across (40 + 2 * 2) and
    // 12px down (20 + 2 * 12). The base layer's coarse floor skips `[role="switch"]`, so the
    // drawn track keeps its size. A fine pointer has no layer.
    const thumbClassName = cn(
      'pointer-events-none block size-5 rounded-full shadow-md ring-0 transition-transform motion-reduce:transition-none',
      checked ? 'translate-x-5 bg-primary-foreground' : 'translate-x-0 bg-background',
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
          'peer relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-badge border-2 border-ring transition-colors pointer-coarse:after:absolute pointer-coarse:after:-inset-x-0.5 pointer-coarse:after:-inset-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'bg-primary' : 'bg-muted-foreground',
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
