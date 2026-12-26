import type { ComponentProps } from 'react';
import { useLingui } from '@lingui/react/macro';
import { RailControls as BaseRailControls } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

export function RailControls(props: ComponentProps<typeof BaseRailControls>) {
  return (
    <LocaleScope>
      <LocalizedRailControls {...props} />
    </LocaleScope>
  );
}

function LocalizedRailControls({
  previousLabel,
  nextLabel,
  ...props
}: ComponentProps<typeof BaseRailControls>) {
  const { t } = useLingui();
  return (
    <BaseRailControls
      {...props}
      previousLabel={previousLabel ?? t({ id: 'chrome.rail.previous', message: 'Previous' })}
      nextLabel={nextLabel ?? t({ id: 'chrome.rail.next', message: 'Next' })}
    />
  );
}
