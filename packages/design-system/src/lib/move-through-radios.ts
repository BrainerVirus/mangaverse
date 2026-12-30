import type { KeyboardEvent } from 'react';

const STEP_OF: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/**
 * The arrow keys of a radio group whose last answer is another kind of input, such as a colour
 * picker with `role="radio"`: the browser moves only between its own radios and skips it. They go
 * through every input and round again. A radio is chosen as the focus gets there; the other input
 * only takes the focus, and Enter or Space opens it.
 */
export function moveThroughRadios(event: KeyboardEvent<HTMLElement>): void {
  const step = STEP_OF[event.key];
  if (step === undefined) return;
  const inputs = [...event.currentTarget.querySelectorAll('input')];
  const at = inputs.findIndex((input) => input === event.target);
  const next = inputs[(at + step + inputs.length) % inputs.length];
  if (at < 0 || next === undefined) return;
  event.preventDefault();
  next.focus();
  if (next.type === 'radio') next.click();
}
