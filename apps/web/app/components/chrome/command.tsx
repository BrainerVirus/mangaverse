import type { ComponentProps } from 'react';
import { Command as BaseCommand } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useListAnnouncementLabels } from './use-list-announcement-labels';

export function Command(props: ComponentProps<typeof BaseCommand>) {
  return (
    <LocaleScope>
      <LocalizedCommand {...props} />
    </LocaleScope>
  );
}

function LocalizedCommand({ labels, ...props }: ComponentProps<typeof BaseCommand>) {
  const copy = useListAnnouncementLabels();
  return <BaseCommand {...props} labels={{ ...copy, ...labels }} />;
}
