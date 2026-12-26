import type { ComponentProps } from 'react';
import { Select as BaseSelect } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useListAnnouncementLabels } from './use-list-announcement-labels';

export function Select(props: ComponentProps<typeof BaseSelect>) {
  return (
    <LocaleScope>
      <LocalizedSelect {...props} />
    </LocaleScope>
  );
}

function LocalizedSelect({ labels, ...props }: ComponentProps<typeof BaseSelect>) {
  const copy = useListAnnouncementLabels();
  return <BaseSelect {...props} labels={{ ...copy, ...labels }} />;
}
