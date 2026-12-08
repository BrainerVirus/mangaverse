import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import { BehaviorSwitch } from '../../behaviors/switch.js';

interface SwitchProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'role'> {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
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
        'peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-badge border-2 border-ring transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-primary' : 'bg-muted-foreground',
        className,
      )}
      thumbClassName={cn(
        'pointer-events-none block size-5 rounded-full shadow-md ring-0 transition-transform motion-reduce:transition-none',
        checked ? 'translate-x-5 bg-primary-foreground' : 'translate-x-0 bg-background',
      )}
      onClick={onClick}
    />
  ),
);
Switch.displayName = 'Switch';

export { Switch };
