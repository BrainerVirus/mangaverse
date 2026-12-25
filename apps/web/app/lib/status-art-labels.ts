import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import type { ThemePetScene } from '@app/design-system';
import type { StatusStyle } from '@app/shared';

export type StatusScene = Exclude<ThemePetScene, 'pet' | 'alone' | 'welcome' | 'ready'>;

/** The scenes the alternate illustration styles redraw; empty states always show the pet. */
const ERROR_STATUS_SCENES: readonly StatusScene[] = ['error', 'crash', 'notfound', 'invite'];

export function isErrorStatusScene(scene: StatusScene): boolean {
  return ERROR_STATUS_SCENES.includes(scene);
}

const PET_LABELS: Readonly<Record<StatusScene, MessageDescriptor>> = {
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

type ErrorScene = 'error' | 'crash' | 'notfound' | 'invite';

const KOMA_LABELS: Readonly<Record<ErrorScene, MessageDescriptor>> = {
  error: msg({
    id: 'status.koma.error',
    message: 'A manga page whose middle panel has cracked',
  }),
  crash: msg({ id: 'status.koma.crash', message: 'Manga panels knocked loose from the page' }),
  notfound: msg({
    id: 'status.koma.notfound',
    message: 'A manga page with one panel missing, marked 404',
  }),
  invite: msg({ id: 'status.koma.invite', message: 'An envelope panel stamped expired' }),
};

const HANKO_LABELS: Readonly<Record<ErrorScene, MessageDescriptor>> = {
  error: msg({ id: 'status.hanko.error', message: 'Hanko-kun, a worried seal stamped 500' }),
  crash: msg({ id: 'status.hanko.crash', message: 'Hanko-kun, dizzy after a crash' }),
  notfound: msg({
    id: 'status.hanko.notfound',
    message: 'Hanko-kun stamped 404, looking around',
  }),
  invite: msg({ id: 'status.hanko.invite', message: 'Hanko-kun stamped expired' }),
};

/** The accessible name of the status art for a scene in the chosen illustration style. */
export function statusArtLabel(style: StatusStyle, scene: StatusScene): MessageDescriptor {
  if (style === 'theme-pets' || !isErrorStatusScene(scene)) return PET_LABELS[scene];
  const errorScene = scene as ErrorScene;
  return style === 'broken-koma' ? KOMA_LABELS[errorScene] : HANKO_LABELS[errorScene];
}
