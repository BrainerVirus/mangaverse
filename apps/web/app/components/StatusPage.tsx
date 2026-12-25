import { useLingui } from '@lingui/react/macro';
import { ThemePet, StatusPage, type StatusPageProps } from '@app/design-system';
import { useActivePet } from '../lib/use-active-pet.js';
import { useActiveStatusAnimation, useActiveStatusStyle } from '../lib/use-active-status-art.js';
import { isErrorStatusScene, statusArtLabel, type StatusScene } from '../lib/status-art-labels.js';

export interface ThemedStatusPageProps extends Omit<StatusPageProps, 'illustration' | 'artStyle'> {
  readonly scene: StatusScene;
}

/**
 * The status page with the chosen art. Error pages (500, crash, 404, expired invite) follow the
 * Appearance setting: Sumi & the Theme Pets, Broken Koma or Hanko-kun Seal, driven by the
 * chosen animation concept. Empty states (empty library, no results) always wear the active
 * theme's pet, whatever the style. On a whole page the art is one labelled `img`; in a `compact`
 * empty state it is decorative, because the heading already says everything.
 */
export function ThemedStatusPage({ scene, size = 'page', ...props }: ThemedStatusPageProps) {
  const { i18n } = useLingui();
  const pet = useActivePet();
  const chosenStyle = useActiveStatusStyle();
  const animation = useActiveStatusAnimation();
  const style = isErrorStatusScene(scene) ? chosenStyle : 'theme-pets';
  const compact = size === 'compact';
  const status = (
    <StatusPage
      size={size}
      artStyle={style}
      illustration={
        <ThemePet
          scene={scene}
          size={compact ? 280 : 340}
          decorative={compact}
          artStyle={style}
          animation={animation}
          label={i18n._(statusArtLabel(style, scene))}
          {...(pet === undefined ? {} : { pet })}
        />
      }
      {...props}
    />
  );
  // A state inside a page stands side by side when the room it has is wide, not the window.
  return compact ? <div className="@container w-full">{status}</div> : status;
}
