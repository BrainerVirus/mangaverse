import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { MangaStatus } from '@app/shared';
import {
  CircleCheck,
  CircleDotDashed,
  CirclePause,
  CircleSlash,
  type IconComponent,
} from '@app/design-system/icons';

type KnownStatus = Exclude<MangaStatus, 'unknown'>;

/** Each status has its own shape, so colour is never what tells them apart. */
export const TITLE_STATUSES: Record<
  KnownStatus,
  { readonly icon: IconComponent; readonly label: MessageDescriptor }
> = {
  ongoing: {
    icon: CircleDotDashed,
    label: msg({ id: 'detail.status.ongoing', message: 'Ongoing' }),
  },
  completed: {
    icon: CircleCheck,
    label: msg({ id: 'detail.status.completed', message: 'Completed' }),
  },
  hiatus: { icon: CirclePause, label: msg({ id: 'detail.status.hiatus', message: 'Hiatus' }) },
  cancelled: {
    icon: CircleSlash,
    label: msg({ id: 'detail.status.cancelled', message: 'Cancelled' }),
  },
};

export function titleStatusLabel(status: KnownStatus, i18n: I18n): string {
  return i18n._(TITLE_STATUSES[status].label);
}
