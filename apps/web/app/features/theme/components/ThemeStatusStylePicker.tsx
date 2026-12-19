import * as React from 'react';
import { useLingui } from '@lingui/react/macro';
import { RotateCcw } from 'lucide-react';
import { Button, RadioCard, RadioGroup, SettingsSection, ThemePet } from '@app/design-system';
import {
  STATUS_ANIMATIONS,
  STATUS_STYLES,
  isStatusAnimation,
  isStatusStyle,
  resolveStatusAnimation,
  resolveStatusStyle,
  type StatusAnimation,
  type StatusStyle,
  type ThemeSettings,
} from '@app/shared';

import { statusArtLabel } from '../../../lib/status-art-labels.js';
import { resolveThemePet } from '../resolve-theme.js';

/** Style and concept names are proper names, like the theme and pet names; they are not translated. */
const STYLE_NAMES: Readonly<Record<StatusStyle, string>> = {
  'theme-pets': 'Sumi & the Theme Pets',
  'broken-koma': 'Broken Koma',
  'hanko-kun': 'Hanko-kun Seal',
};

const ANIMATION_NAMES: Readonly<Record<StatusAnimation, string>> = {
  'peek-blink': 'Peek & Blink',
  'panel-slide': 'Panel Slide',
  'stamp-impact': 'Stamp Impact',
};

/** Restarts every running or finished CSS animation inside the preview art from its first frame. */
function replayAnimations(art: SVGSVGElement | null): void {
  if (art === null || typeof art.getAnimations !== 'function') return;
  for (const animation of art.getAnimations({ subtree: true })) {
    animation.cancel();
    animation.play();
  }
}

export interface ThemeStatusStylePickerProps {
  readonly settings: ThemeSettings;
  readonly disabled?: boolean;
  readonly onChange: (next: ThemeSettings) => void;
}

/**
 * Settings → Theme: choose the illustration style and the animation concept of the error
 * pages (500, crash, 404, expired invite), with a live preview of a 404 page. Empty states
 * and onboarding always keep the active theme's pet, so they do not change with this choice.
 */
export function ThemeStatusStylePicker({
  settings,
  disabled = false,
  onChange,
}: ThemeStatusStylePickerProps) {
  const { t, i18n } = useLingui();
  const previewRef = React.useRef<SVGSVGElement>(null);
  const style = resolveStatusStyle(settings.statusStyle);
  const animation = resolveStatusAnimation(settings.statusAnimation);
  const pet = resolveThemePet(settings);
  const styleLabel = t({ id: 'theme.status.style.label', message: 'Illustration style' });
  const animationLabel = t({ id: 'theme.status.animation.label', message: 'Animation' });

  const styleHints: Readonly<Record<StatusStyle, string>> = {
    'theme-pets': t({
      id: 'theme.status.style.petsHint',
      message: "Your theme's pet acts out each page",
    }),
    'broken-koma': t({
      id: 'theme.status.style.komaHint',
      message: 'A broken manga page with a close-up eye panel',
    }),
    'hanko-kun': t({
      id: 'theme.status.style.hankoHint',
      message: 'A bold seal with a face over halftone',
    }),
  };
  const animationHints: Readonly<Record<StatusAnimation, string>> = {
    'peek-blink': t({
      id: 'theme.status.animation.peekHint',
      message: 'Gentle bobbing and blinking',
    }),
    'panel-slide': t({
      id: 'theme.status.animation.slideHint',
      message: 'Panels slide in, then the eyes blink',
    }),
    'stamp-impact': t({
      id: 'theme.status.animation.stampHint',
      message: 'The seal lands with a squash',
    }),
  };

  return (
    <SettingsSection
      title={t({ id: 'theme.status.title', message: 'Status pages' })}
      description={t({
        id: 'theme.status.description',
        message:
          'The artwork on error pages such as 404 and crash recovery. Empty states and setup always keep your theme pet.',
      })}
    >
      <div className="flex flex-col gap-5">
        <RadioGroup
          aria-label={styleLabel}
          value={style}
          disabled={disabled}
          className="grid grid-cols-1 sm:grid-cols-3"
          onValueChange={(next) => {
            if (isStatusStyle(next)) onChange({ ...settings, statusStyle: next });
          }}
        >
          {STATUS_STYLES.map((option) => (
            <RadioCard key={option} value={option}>
              <span aria-hidden="true" className="block w-24 shrink-0">
                <ThemePet
                  scene="notfound"
                  decorative
                  animated={false}
                  size={280}
                  pet={pet}
                  artStyle={option}
                />
              </span>
              <span className="type-label text-foreground">{STYLE_NAMES[option]}</span>
              <span className="type-meta text-muted-foreground">{styleHints[option]}</span>
            </RadioCard>
          ))}
        </RadioGroup>

        <RadioGroup
          aria-label={animationLabel}
          value={animation}
          disabled={disabled}
          className="grid grid-cols-1 sm:grid-cols-3"
          onValueChange={(next) => {
            if (isStatusAnimation(next)) onChange({ ...settings, statusAnimation: next });
          }}
        >
          {STATUS_ANIMATIONS.map((option) => (
            <RadioCard key={option} value={option}>
              <span className="type-label text-foreground">{ANIMATION_NAMES[option]}</span>
              <span className="type-meta text-muted-foreground">{animationHints[option]}</span>
            </RadioCard>
          ))}
        </RadioGroup>

        <div data-slot="status-style-preview" className="flex flex-col items-center gap-3">
          <p className="type-meta text-muted-foreground">
            {t({
              id: 'theme.status.preview',
              message:
                'Preview of a 404 page. Motion stays still with reduced motion and pauses off screen.',
            })}
          </p>
          <div className="w-full max-w-72">
            <ThemePet
              ref={previewRef}
              scene="notfound"
              size={280}
              pet={pet}
              artStyle={style}
              animation={animation}
              label={i18n._(statusArtLabel(style, 'notfound'))}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => replayAnimations(previewRef.current)}
          >
            <RotateCcw aria-hidden />
            {t({ id: 'theme.status.replay', message: 'Replay animation' })}
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}
