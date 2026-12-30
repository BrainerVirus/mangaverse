/**
 * The solid the drum turns: one wheel per face, each a real cylinder lying on its side (a tread of
 * rows around a horizontal axle, closed by two plain discs), and the wheels set around one vertical
 * axis like the horses of a carousel. It exists only while the drum turns, as a copy of what the
 * faces show: the live wheels scroll, and a scrolling box flattens 3D. Only `transform` moves it.
 *
 * Surfaces that share a 3D scene are cut along each other's planes, which shows as a sliced side.
 * So each wheel's tread and its two sides are scenes of their own: the sides may lie on top, since
 * no two surfaces of a cylinder that face the reader ever overlap. The nearest wheel is on top.
 *
 * The only surfaces in 3D are tread strips and discs; rows, band and note are painted on a strip.
 * A plane of their own would be cut along every other plane, which shows as seams.
 *
 * A face marks its scrolling surface `data-drum-tread`, its rows `data-drum-row`, its selection band
 * `data-drum-band` and anything it says instead of rows `data-drum-note`.
 */

/** Angle between two wheels around the vertical axis. */
const DRUM_FACE_ANGLE_DEG = 90;
const PERSPECTIVE_PX = 1000;
/** Clear space kept between the discs of two neighbouring wheels. */
const WHEEL_GAP_PX = 8;
/** How far the solid draws back halfway through a turn, per px of a wheel's width plus radius. */
const DIP_PER_PX = 1.5;
/** The height of one tread strip, about one row. */
const STRIP_PX = 48;
const MIN_STRIPS = 12;
/** A wheel this many faces from the front is round the back. */
const OUT_OF_SIGHT = 0.98;
/** Rows past this angle from the front are round the back. */
const LAST_ROW_RAD = 1.45;

export interface DrumGeometry {
  /** A wheel's radius, from its axle to its tread. */
  readonly radius: number;
  /** Distance from the vertical axis to a wheel's axle. */
  readonly hub: number;
  readonly dip: number;
}

export function drumGeometry(width: number, height: number): DrumGeometry {
  const radius = height / 2;
  const half = (DRUM_FACE_ANGLE_DEG * Math.PI) / 360;
  return {
    radius,
    // Far enough out that two neighbours never cross, whatever the angle of the turn.
    hub: width / 2 / Math.tan(half) + radius + WHEEL_GAP_PX,
    dip: (width + radius) * DIP_PER_PX,
  };
}

/**
 * Where the whole solid stands at `position` (in faces). At a whole number the front tread lies on
 * the screen plane, so it matches the live wheel it replaces; between two it draws back.
 */
export function drumSpinnerTransform(
  position: number,
  { radius, hub, dip }: DrumGeometry,
  rtl: boolean,
): string {
  const progress = position - Math.floor(position);
  const back = hub + radius + dip * Math.sin(progress * Math.PI);
  const angle = (rtl ? position : -position) * DRUM_FACE_ANGLE_DEG;
  return `translateZ(${-back}px) rotateY(${angle || 0}deg)`;
}

/** Where one wheel sits on the solid: the next one waits on the right, or left when mirrored. */
export function drumWheelTransform(index: number, { hub }: DrumGeometry, rtl: boolean): string {
  const angle = (rtl ? -index : index) * DRUM_FACE_ANGLE_DEG;
  return `rotateY(${angle || 0}deg) translateZ(${hub}px)`;
}

/** The styles the solid is built with. */
type SolidStyle = Partial<
  Pick<
    CSSStyleDeclaration,
    | 'backfaceVisibility'
    | 'height'
    | 'left'
    | 'opacity'
    | 'perspective'
    | 'top'
    | 'transform'
    | 'transformStyle'
    | 'width'
  >
>;

function element(className: string, style: SolidStyle = {}): HTMLDivElement {
  const node = document.createElement('div');
  node.className = className;
  Object.assign(node.style, style);
  return node;
}

/** A leaf of the solid, never seen from behind. */
function side(className: string, style: SolidStyle): HTMLDivElement {
  return element(className, { backfaceVisibility: 'hidden', ...style });
}

interface Tread {
  /** The strips in order round the wheel: 0 faces front, 1 is the one below it. */
  readonly strips: readonly HTMLElement[];
  /** The height of one strip. */
  readonly height: number;
}

/**
 * How strongly a side's thin rings show, `away` faces from the front. Seen almost edge-on they are
 * thinner than a pixel and break into dashes, so they come in once the side opens up.
 */
export function drumRingsOpacity(away: number): number {
  return Math.min(1, Math.max(0, (Math.abs(away) - 0.1) * 8));
}

/** The closed, plain body of a wheel: strips on `wheel` and the two discs on `sides`. */
function wheelBody(
  wheel: HTMLElement,
  sides: HTMLElement,
  width: number,
  height: number,
  radius: number,
): Tread {
  const count = Math.max(MIN_STRIPS, Math.round((2 * Math.PI * radius) / STRIP_PX));
  const strip = 2 * radius * Math.tan(Math.PI / count) + 1;
  const strips = Array.from({ length: count }, (_, at) => {
    const angle = (at * 360) / count;
    const tread = side('absolute inset-x-0 bg-stage-selected-foreground', {
      top: `${(height - strip) / 2}px`,
      height: `${strip}px`,
      transform: `rotateX(${-angle || 0}deg) translateZ(${radius}px)`,
    });
    tread.dataset['drumStrip'] = '';
    // Lighter toward the front, so the curve reads.
    tread.append(
      element('absolute inset-0 border-b border-stage-foreground/10 bg-stage-foreground', {
        opacity: String(0.04 + 0.06 * Math.max(0, Math.cos((angle * Math.PI) / 180))),
      }),
    );
    wheel.append(tread);
    return tread;
  });
  const disc = radius / Math.cos(Math.PI / count);
  for (const turn of [90, -90]) {
    const cap = side('absolute rounded-full bg-stage-selected-foreground', {
      left: `${width / 2 - disc}px`,
      top: `${height / 2 - disc}px`,
      width: `${2 * disc}px`,
      height: `${2 * disc}px`,
      transform: `rotateY(${turn}deg) translateZ(${width / 2}px)`,
    });
    cap.dataset['drumCap'] = '';
    const rings = element('absolute inset-0 rounded-full border-2 border-stage-foreground/25');
    rings.dataset['drumRings'] = '';
    rings.append(element('absolute inset-3 rounded-full border border-stage-foreground/10'));
    cap.append(element('absolute inset-0 rounded-full bg-stage-foreground/15'), rings);
    sides.append(cap);
  }
  return { strips, height: strip };
}

/** What the face shows, painted on the tread: its band, its rows strip by strip, or its note. */
function wheelSurface(
  { strips, height: strip }: Tread,
  tread: HTMLElement,
  face: HTMLElement,
  radius: number,
) {
  const box = tread.getBoundingClientRect();
  /** Centres `node` on the strip `at` rows below the front one, `off` rows further down. */
  const paint = (node: HTMLElement, height: number, at = 0, off = 0) => {
    Object.assign(node.style, {
      top: `${(strip - height) / 2 + off * height}px`,
      height: `${height}px`,
    });
    strips[(at + strips.length) % strips.length]?.append(node);
  };
  if (face.querySelector('[data-drum-band]') !== null) {
    paint(
      element(
        'absolute inset-x-0 rounded-control border-y border-stage-foreground/15 bg-stage-foreground/10',
      ),
      STRIP_PX,
    );
  }
  for (const row of face.querySelectorAll<HTMLElement>('[data-drum-row]')) {
    const rect = row.getBoundingClientRect();
    const height = rect.height || STRIP_PX;
    const offset = (rect.top + rect.height / 2 - (box.top + box.height / 2)) / height;
    const content = row.firstElementChild?.cloneNode(true);
    if (Math.abs((offset * height) / radius) > LAST_ROW_RAD || !(content instanceof HTMLElement)) {
      continue;
    }
    // The solid curves it now; the wheel's own fade stays.
    content.style.removeProperty('transform');
    const label = element('absolute inset-x-0 flex items-center px-3');
    label.dataset['drumLabel'] = '';
    label.append(content);
    const at = Math.round(offset);
    paint(label, height, at, offset - at);
  }
  const note = face.querySelector<HTMLElement>('[data-drum-note]')?.cloneNode(true);
  if (note instanceof HTMLElement) {
    const plate = element('absolute inset-x-0');
    plate.append(note);
    paint(plate, box.height);
  }
}

interface WheelScene {
  readonly view: HTMLElement;
  readonly spinners: readonly HTMLElement[];
  readonly rings: readonly HTMLElement[];
}

export interface DrumSolid {
  /** Adds the wheels of faces it does not have yet: a turn can go on past the ones it began with. */
  readonly include: (faces: readonly HTMLElement[]) => void;
  readonly turnTo: (position: number) => void;
  readonly remove: () => void;
}

/** Builds the solid over the faces in `container`, from what they show right now. */
export function buildDrumSolid(
  container: HTMLElement,
  faces: readonly HTMLElement[],
  rtl: boolean,
): DrumSolid {
  const tread = (face: HTMLElement) => face.querySelector<HTMLElement>('[data-drum-tread]') ?? face;
  const front = faces.find((face) => !face.hasAttribute('inert')) ?? faces[0];
  const base = container.getBoundingClientRect();
  const box = (front === undefined ? container : tread(front)).getBoundingClientRect();
  const geometry = drumGeometry(box.width, box.height);
  const radius = Math.max(1, geometry.radius);

  const scene = element('pointer-events-none absolute', {
    left: `${box.left - base.left}px`,
    top: `${box.top - base.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  });
  scene.dataset['drumScene'] = '';
  scene.setAttribute('aria-hidden', 'true');
  scene.setAttribute('inert', '');
  const wheels = new Map<number, WheelScene>();
  const turning = (index: number) =>
    element('absolute inset-0', {
      transformStyle: 'preserve-3d',
      transform: drumWheelTransform(index, geometry, rtl),
    });
  const include = (shown: readonly HTMLElement[]) => {
    for (const face of shown) {
      const index = Number(face.dataset['drumFace']);
      if (wheels.has(index)) continue;
      const view = element('absolute inset-0', { perspective: `${PERSPECTIVE_PX}px` });
      view.dataset['drumWheel'] = String(index);
      const [wheel, sides] = [turning(index), turning(index)];
      const body = wheelBody(wheel, sides, box.width, box.height, radius);
      wheelSurface(body, tread(face), face, radius);
      const spinners = [wheel, sides].map((part) => {
        const spinner = element('absolute inset-0', { transformStyle: 'preserve-3d' });
        spinner.dataset['drumSpinner'] = '';
        spinner.append(part);
        return spinner;
      });
      view.append(...spinners);
      scene.append(view);
      const rings = [...sides.querySelectorAll<HTMLElement>('[data-drum-rings]')];
      wheels.set(index, { view, spinners, rings });
    }
  };
  include(faces);
  container.append(scene);
  container.dataset['drumTurning'] = '';

  return {
    include,
    turnTo(position) {
      const turned = drumSpinnerTransform(position, geometry, rtl);
      for (const [index, { view, spinners, rings }] of wheels) {
        const away = Math.abs(index - position);
        for (const spinner of spinners) spinner.style.transform = turned;
        view.style.zIndex = away <= 0.5 ? '1' : '0';
        for (const ring of rings) ring.style.opacity = String(drumRingsOpacity(index - position));
        view.style.visibility = away < OUT_OF_SIGHT ? '' : 'hidden';
      }
    },
    remove() {
      scene.remove();
      delete container.dataset['drumTurning'];
    },
  };
}
