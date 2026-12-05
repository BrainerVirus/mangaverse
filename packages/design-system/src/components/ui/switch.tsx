import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import { BehaviorSwitch } from '../../behaviors/switch.js';

interface SwitchProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'role' | 'value'
> {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  value?: string;
}

const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  ({ className, checked = false, onCheckedChange, onClick, disabled, ...props }, ref) => (
    <BehaviorSwitch
      {...props}
      ref={ref}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      className={cn(
        'peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-badge border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        // The off track keeps two independent boundaries: the fill and a
        // `--ring` rim, which the derivation pins above 3:1 on the canvas so a
        // custom `--muted-foreground` override cannot erase the control.
        checked ? 'border-transparent bg-primary' : 'border-ring bg-muted-foreground',
        className,
      )}
      thumbClassName={cn(
        'pointer-events-none block size-5 rounded-full bg-background shadow-md ring-0 transition-transform',
        checked ? 'translate-x-5' : 'translate-x-0',
      )}
      onClick={onClick}
    />
  ),
);
Switch.displayName = 'Switch';

export { Switch };
