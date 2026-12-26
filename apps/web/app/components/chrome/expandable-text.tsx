import type { ComponentProps } from 'react';
import { useLingui } from '@lingui/react/macro';
import { ExpandableText as BaseExpandableText } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

export function ExpandableText(props: ComponentProps<typeof BaseExpandableText>) {
  return (
    <LocaleScope>
      <LocalizedExpandableText {...props} />
    </LocaleScope>
  );
}

function LocalizedExpandableText({
  moreLabel,
  lessLabel,
  ...props
}: ComponentProps<typeof BaseExpandableText>) {
  const { t } = useLingui();
  return (
    <BaseExpandableText
      {...props}
      moreLabel={moreLabel ?? t({ id: 'chrome.expandable.more', message: 'Show more' })}
      lessLabel={lessLabel ?? t({ id: 'chrome.expandable.less', message: 'Show less' })}
    />
  );
}
