import { cn } from '@app/design-system';

/**
 * The landing's illustrated cover strip (DESIGN.md §7.5, book Option A): five 2:3 covers
 * drawn as inline SVG on a 100×150 grid, so the art scales with the cover and never loads
 * an image. Each keeps a fixed illustration palette (`--art-*`, legible in every theme),
 * the blade stripe and the burst take the theme's primary, and the theme's own cover texture
 * lays its halftone over the art. Decorative: the strip is `aria-hidden` and carries no
 * interactive content.
 */

const WIDTH = 100;
const HEIGHT = 150;

/** `count` equally spaced rays of `width` degrees around (cx, cy), long enough to cover the cover. */
function rayPath(cx: number, cy: number, count: number, widthDeg: number): string {
  const reach = 260;
  const step = 360 / count;
  const point = (degrees: number) => {
    const radians = (degrees * Math.PI) / 180;
    return `${(cx + Math.cos(radians) * reach).toFixed(1)} ${(cy + Math.sin(radians) * reach).toFixed(1)}`;
  };
  return Array.from({ length: count }, (_, index) => {
    const from = index * step;
    return `M${cx} ${cy}L${point(from)}L${point(from + widthDeg)}Z`;
  }).join('');
}

const BURST_RAYS = rayPath(60, 60, 18, 8);

/** Evenly spaced bar offsets used for the wave and sun hatching. */
function offsets(from: number, to: number, step: number): readonly number[] {
  const out: number[] = [];
  for (let value = from; value < to; value += step) out.push(value);
  return out;
}

const WAVE_BARS = offsets(-30, 130, 17);
const SUN_LINES = offsets(88, 150, 9);
const STARS = [
  [14, 8, 1.1],
  [28, 22, 0.8],
  [82, 14, 1.2],
  [70, 34, 0.8],
  [90, 52, 0.9],
] as const;

function Title({
  lines,
  fill,
  halo,
}: {
  readonly lines: readonly string[];
  readonly fill: string;
  /** The cover's ink, stroked behind the letters so the title reads over stripes and rays. */
  readonly halo: string;
}) {
  const lineHeight = 12.4;
  const last = HEIGHT - 10;
  return (
    <text
      fill={fill}
      stroke={halo}
      strokeWidth="2.6"
      strokeLinejoin="round"
      paintOrder="stroke"
      fontSize="12"
      fontWeight="800"
      letterSpacing="-0.24"
    >
      {lines.map((line, index) => (
        <tspan key={line} x="8" y={last - (lines.length - 1 - index) * lineHeight}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

function BladeArt() {
  return (
    <>
      <rect width={WIDTH} height={HEIGHT} fill="var(--art-blade-ink)" />
      <g transform="rotate(28 29 75)">
        <rect x="20" y="-15" width="18" height="180" fill="var(--primary)" />
      </g>
      <g transform="rotate(28 58.5 75)" opacity=".6">
        <rect x="56" y="-15" width="5" height="180" fill="var(--art-blade-paper)" />
      </g>
      <g stroke="var(--art-blade-paper)" strokeWidth=".6" opacity=".28" strokeLinecap="round">
        <path d="M72 18l8 15M80 12l8 15M64 28l7 13" />
      </g>
      <Title
        lines={['Inkbound', 'Ronin']}
        fill="var(--art-blade-paper)"
        halo="var(--art-blade-ink)"
      />
    </>
  );
}

function MoonArt() {
  return (
    <>
      <rect width={WIDTH} height={HEIGHT} fill="var(--art-moon-ink)" />
      {STARS.map(([x, y, r]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="var(--art-moon-paper)" opacity=".8" />
      ))}
      <circle cx="46" cy="47" r="23" fill="var(--art-moon-glow)" />
      <circle cx="37" cy="42" r="23" fill="var(--art-moon-ink)" />
      <path
        d="M0 104h14l6-12 7 12h10l7-18 8 18h12l6-9 8 9h22v46H0z"
        fill="var(--art-wave-ink)"
        opacity=".55"
      />
      <Title
        lines={['Moonlit', 'Bakery', 'of Ōmi']}
        fill="var(--art-moon-paper)"
        halo="var(--art-moon-ink)"
      />
    </>
  );
}

function BurstArt() {
  return (
    <>
      <rect width={WIDTH} height={HEIGHT} fill="var(--art-burst-paper)" />
      <path d={BURST_RAYS} fill="var(--art-burst-ray)" opacity=".8" />
      <circle cx="60" cy="60" r="9" fill="var(--art-burst-paper)" />
      <circle cx="60" cy="60" r="9" fill="none" stroke="var(--primary)" strokeWidth="2" />
      <Title lines={['Static Bloom']} fill="var(--art-burst-ink)" halo="var(--art-burst-paper)" />
    </>
  );
}

function WaveArt() {
  return (
    <>
      <rect width={WIDTH} height={HEIGHT} fill="var(--art-wave-ink)" />
      <circle cx="72" cy="30" r="12" fill="var(--art-wave-paper)" opacity=".9" />
      <svg x="0" y="66" width={WIDTH} height="84">
        <g transform="rotate(-18 50 42)" fill="var(--art-wave-glow)">
          {WAVE_BARS.map((y) => (
            <rect key={y} x="-40" y={y} width="180" height="8" />
          ))}
        </g>
      </svg>
      <Title lines={['Salt & Steel']} fill="var(--art-wave-paper)" halo="var(--art-wave-ink)" />
    </>
  );
}

function SunArt() {
  return (
    <>
      <rect width={WIDTH} height={HEIGHT} fill="var(--art-sun-ink)" />
      <circle cx="81" cy="49" r="31" fill="var(--art-sun-glow)" />
      <g stroke="var(--art-sun-paper)" strokeWidth="2.4" opacity=".35">
        {SUN_LINES.map((y) => (
          <path key={y} d={`M-5 ${y}H105`} />
        ))}
      </g>
      <Title
        lines={['Tanuki', 'Night Shift']}
        fill="var(--art-sun-paper)"
        halo="var(--art-sun-ink)"
      />
    </>
  );
}

const COVERS = [
  { key: 'blade', art: <BladeArt /> },
  { key: 'moon', art: <MoonArt /> },
  { key: 'burst', art: <BurstArt /> },
  { key: 'wave', art: <WaveArt /> },
  { key: 'sun', art: <SunArt /> },
] as const;

type LandingCoverKey = (typeof COVERS)[number]['key'];

/**
 * One illustrated cover, sized by its parent (`className` sets width, rotation and position).
 * The landing strip and the onboarding Welcome fan share this art, so both stay in step.
 * Decorative: render it inside an `aria-hidden` container.
 */
export function LandingCover({
  cover,
  className,
  volume,
}: {
  readonly cover: LandingCoverKey;
  readonly className?: string;
  readonly volume?: number;
}) {
  const art = COVERS.find((entry) => entry.key === cover)?.art ?? null;
  return (
    <span
      className={cn(
        'relative isolate block aspect-2/3 overflow-hidden rounded-control edge bg-muted shadow-sm',
        className,
      )}
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full"
        focusable="false"
      >
        {art}
        {volume === undefined ? null : (
          <text
            x="7"
            y="15"
            fontWeight="800"
            fontSize="9"
            fill="var(--art-blade-paper)"
            stroke="var(--art-blade-ink)"
            strokeWidth="2"
            paintOrder="stroke"
          >
            VOL. {volume}
          </text>
        )}
      </svg>
      <span className="texture-cover absolute inset-0 opacity-90" />
    </span>
  );
}

export function LandingCoverStrip() {
  return (
    <div
      aria-hidden="true"
      className="my-1.5 flex items-center justify-center gap-2 desktop:justify-start"
    >
      {COVERS.map(({ key }) => (
        <LandingCover
          key={key}
          cover={key}
          className="landing-cover w-16 shrink-0 even:translate-y-2.5 tablet:w-21"
        />
      ))}
    </div>
  );
}
