import type { ComponentProps } from 'react';
import { useLingui } from '@lingui/react/macro';
import { TokenInput as BaseTokenInput } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

export function TokenInput(props: ComponentProps<typeof BaseTokenInput>) {
  return (
    <LocaleScope>
      <LocalizedTokenInput {...props} />
    </LocaleScope>
  );
}

function LocalizedTokenInput({
  removeLabel,
  describeRejected,
  ...props
}: ComponentProps<typeof BaseTokenInput>) {
  const { t } = useLingui();
  return (
    <BaseTokenInput
      {...props}
      removeLabel={
        removeLabel ??
        ((label: string) => t({ id: 'chrome.tokenInput.remove', message: `Remove ${label}` }))
      }
      describeRejected={
        describeRejected ??
        ((fragments: readonly string[]) => {
          const list = fragments.join(', ');
          return t({ id: 'chrome.tokenInput.notAdded', message: `Not added: ${list}` });
        })
      }
    />
  );
}
