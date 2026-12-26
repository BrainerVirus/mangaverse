import { gsap } from 'gsap';
import { Flip } from 'gsap/Flip';
import { registerGsapPlugins } from './plugins.js';

let registered = false;

/** Registers Flip after the eager plugins. Safe to call more than once: only the first registers. */
export function registerFlip(): void {
  registerGsapPlugins();
  if (registered) return;
  registered = true;
  gsap.registerPlugin(Flip);
}
