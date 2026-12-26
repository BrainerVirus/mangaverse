import type { ComponentProps } from 'react';
import { useLingui } from '@lingui/react/macro';
import { TabsList as BaseTabsList } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

export function TabsList(props: ComponentProps<typeof BaseTabsList>) {
  return (
    <LocaleScope>
      <LocalizedTabsList {...props} />
    </LocaleScope>
  );
}

function LocalizedTabsList({ overflowLabel, ...props }: ComponentProps<typeof BaseTabsList>) {
  const { t } = useLingui();
  return (
    <BaseTabsList
      {...props}
      overflowLabel={
        overflowLabel ??
        ((hiddenCount: number) => t({ id: 'chrome.tabs.more', message: `${hiddenCount} more` }))
      }
    />
  );
}
