import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import type { MessageDescriptor } from '@lingui/core';
import { ThemePet, StatusPage, type StatusPageProps, type ThemePetScene } from '@app/design-system';
import { useActivePet } from '../lib/use-active-pet.js';

type StatusScene = Exclude<ThemePetScene, 'pet' | 'welcome' | 'ready'>;

export interface ThemedStatusPageProps extends Omit<StatusPageProps, 'illustration'> {
  readonly scene: StatusScene;
}

const SCENE_LABELS: Readonly<Record<StatusScene, MessageDescriptor>> = {
  error: msg({
    id: 'status.pet.error',
    message: "Your theme's pet, worried, beside a cracked panel",
  }),
  crash: msg({
    id: 'status.pet.crash',
    message: "Your theme's pet, dizzy, beside toppled panels",
  }),
  notfound: msg({
    id: 'status.pet.notfound',
    message: "Your theme's pet, curious, looking at a torn 404 page",
  }),
  empty: msg({
    id: 'status.pet.empty',
    message: "Your theme's pet, content, beside an empty bookshelf",
  }),
  noresults: msg({
    id: 'status.pet.noresults',
    message: "Your theme's pet with a magnifier beside a blank panel",
  }),
  invite: msg({
    id: 'status.pet.invite',
    message: "Your theme's pet, worried, beside an envelope stamped expired",
  }),
};

/**
 * The status page with the active theme's pet as its art. On a whole page the pet is one
 * labelled `img`; in a `compact` empty state it is decorative, because the heading already
 * says everything and the page would otherwise read the same thing twice.
 */
export function ThemedStatusPage({ scene, size = 'page', ...props }: ThemedStatusPageProps) {
  const { i18n } = useLingui();
  const pet = useActivePet();
  const compact = size === 'compact';
  return (
    <StatusPage
      size={size}
      {...(compact ? { announce: '' } : {})}
      illustration={
        <ThemePet
          scene={scene}
          size={compact ? 280 : 340}
          decorative={compact}
          label={i18n._(SCENE_LABELS[scene])}
          {...(pet === undefined ? {} : { pet })}
        />
      }
      {...props}
    />
  );
}
