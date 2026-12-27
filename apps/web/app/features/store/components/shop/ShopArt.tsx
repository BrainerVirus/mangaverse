/**
 * The parts of a shop front. The building is painted with the source's own colours in SVG `fill`
 * and `stroke`; signs, parcel, shutter and pet are app UI and use theme tokens (DESIGN.md §7.3.1).
 */
import { ThemePet } from '@app/design-system';

import { useActivePet } from '@/lib/use-active-pet.js';

import type { StoreSource } from '../../model/store-source.js';
import { fitText } from './fit-text.js';
import { languageCodes } from './shop-look.js';
import { inkOn, type ShopPalette } from './shop-palette.js';

/** Room for the tallest roof and the language sign. The placeholder shares it, so nothing moves. */
export const SHOP_VIEW_BOX = '-14 36 350 440';

const MIN_TEXT_SIZE = 15;
const MAX_LANGUAGE_CODES = 3;

interface PaintProps {
  readonly palette: ShopPalette;
}

interface SeededProps extends PaintProps {
  readonly seed: number;
}

function range(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

function outline(palette: ShopPalette) {
  return { stroke: palette.ink, strokeWidth: 4, strokeLinejoin: 'round' } as const;
}

interface FittedTextProps {
  readonly text: string;
  /** Centre of the box. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly maxSize: number;
  /** The source's name wears the theme's display face; other signs stay in Inter. */
  readonly display?: boolean;
  /** Source colour; without it the text is theme ink on a card. */
  readonly fill?: string;
}

function FittedText({
  text,
  x,
  y,
  width,
  height,
  maxSize,
  display = false,
  fill,
}: FittedTextProps) {
  const { size, lineHeight, lines } = fitText(text, {
    width,
    height,
    maxSize,
    minSize: MIN_TEXT_SIZE,
    face: display ? 1.25 : 1,
  });
  const first = y - ((lines.length - 1) * lineHeight) / 2 + size * 0.35;
  return (
    <text
      textAnchor="middle"
      fontSize={size}
      {...(display
        ? { fontFamily: 'var(--font-display)', fontWeight: 'var(--font-display-weight)' }
        : { fontWeight: 700 })}
      {...(fill === undefined ? { className: 'fill-card-foreground' } : { fill })}
    >
      {lines.map((line, index) => (
        <tspan key={`${first + index * lineHeight}`} x={x} y={first + index * lineHeight}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

/** The silhouette of each roof; the walls are the same for all. */
const ROOFS = [
  'M-4 132L26 86H274L304 132z',
  'M0 134L150 46L300 134z',
  'M4 132V112H52V80H98V112H296V132z',
] as const;

/** On the flat roof, beside its chimney. */
const ANTENNA = 'M75 80V62M210 112V56M194 66h32M200 78h20';

function roofOf(seed: number): number {
  return seed % ROOFS.length;
}

/** The theme's edge colour around the building: dark shops stay visible on a dark page. */
export function ShopSilhouette({ seed }: { readonly seed: number }) {
  return (
    <path
      d={`${ROOFS[roofOf(seed)]}M12 132H288V470H12z`}
      className="fill-edge stroke-edge"
      strokeWidth="7"
      strokeLinejoin="round"
    />
  );
}

function Roof({ seed, palette }: SeededProps) {
  const line = outline(palette);
  const roof = roofOf(seed);
  const d = ROOFS[roof];
  if (roof === 0) {
    return (
      <>
        <path d={d} fill={palette.ink} />
        <path
          d={range(9)
            .map((index) => `M${38 + index * 28} 90L${26 + index * 31} 128`)
            .join('')}
          stroke={palette.mid}
          strokeWidth="3"
        />
      </>
    );
  }
  if (roof === 1) {
    return (
      <>
        <path d={d} fill={palette.sky} {...line} />
        <circle cx="150" cy="102" r="17" fill={palette.light} {...line} />
      </>
    );
  }
  return (
    <>
      <path d={d} fill={palette.sky} {...line} />
      <path d="M4 112H296V132H4z" fill={palette.ink} />
      <path d={ANTENNA} fill="none" className="stroke-edge" strokeWidth="4" />
    </>
  );
}

/**
 * Walls, upper windows and the name board. An open shop has every light on; another one that can be
 * used has some, always the same ones, and one that cannot has none.
 */
export function ShopFacade({
  seed,
  palette,
  name,
  open,
  dark,
}: SeededProps & { readonly name: string; readonly open: boolean; readonly dark: boolean }) {
  const line = outline(palette);
  const lit = (index: number) => open || (!dark && (seed >>> index) % 2 === 1);
  return (
    <>
      <Roof seed={seed} palette={palette} />
      <rect x="12" y="132" width="276" height="338" fill={palette.mid} {...line} />
      {[32, 104, 176].map((x, index) => (
        <g key={x}>
          <rect
            x={x}
            y="152"
            width="50"
            height="62"
            rx={roofOf(seed) === 1 ? 25 : 3}
            fill={lit(index) ? palette.light : palette.ink}
            {...line}
          />
          {lit(index) ? (
            <path d={`M${x + 25} 152v62M${x} 184h50`} stroke={palette.ink} strokeWidth="3" />
          ) : null}
        </g>
      ))}
      <rect x="18" y="232" width="264" height="52" rx="5" fill={palette.light} {...line} />
      <FittedText
        text={name}
        x={150}
        y={258}
        width={248}
        height={46}
        maxSize={27}
        display
        fill={inkOn(palette.light, palette)}
      />
    </>
  );
}

function Books({ seed, palette }: SeededProps) {
  const { sky, glow, light, mid, ink } = palette;
  const colors = [glow, light, sky, mid, glow];
  const books: { x: number; width: number; height: number; fill: string }[] = [];
  let x = 6;
  for (let index = 0; x < 128; index += 1) {
    const width = 10 + ((seed >>> (index % 9)) % 9);
    const height = 60 + ((seed >>> ((index + 2) % 11)) % 5) * 5;
    books.push({ x, width, height, fill: colors[(index + (seed % 5)) % 5] ?? glow });
    x += width + 1;
  }
  return books.map((book) => (
    <rect
      key={book.x}
      x={book.x}
      y={112 - book.height}
      width={book.width}
      height={book.height}
      rx="1.5"
      fill={book.fill}
      stroke={ink}
      strokeWidth="1.5"
    />
  ));
}

/** Every cover is drawn in this box and shown whole or cut at the top. */
const COVER = { width: 42, height: 87 } as const;

/** A sun with rays behind a wanderer: a straw hat, a topknot, a raised blade. */
function MangaCover({ palette, index }: CoverProps) {
  const { sky, glow, mid, ink } = palette;
  const sun = { x: [27, 15, 24][index]!, y: 34 };
  return (
    <>
      <rect {...COVER} fill={sky} />
      <path
        d={range(12)
          .map((ray) => {
            const angle = (ray * Math.PI) / 6;
            const at = (turn: number) =>
              `${(sun.x + 90 * Math.cos(turn)).toFixed(1)} ${(sun.y + 90 * Math.sin(turn)).toFixed(1)}`;
            return `M${sun.x} ${sun.y}L${at(angle)}L${at(angle + 0.24)}z`;
          })
          .join('')}
        fill={glow}
      />
      <circle cx={sun.x} cy={sun.y} r="13" fill={glow} />
      <path d="M0 87V74q12-6 22-3t20-4v20z" fill={mid} />
      <path
        d={
          [
            'M8 87q1-22 13-25-6-2-6-9l-9-2 17-10 15 9-8 3q0 7-5 9 11 5 12 25z',
            'M4 87q2-22 14-26-6-4-4-12 1-5 5-6l-1-6 5 1 1 5q7 3 5 11-1 5-4 7 11 5 12 26z',
            'M9 87q1-20 11-25-5-4-4-11 2-8 9-7t6 10q0 4-3 7l3 2 6-13 4 2-6 17q3 8 3 18z',
          ][index]
        }
        fill={ink}
      />
      <path
        d={['M33 87L41 48', 'M4 80L38 58', 'M37 52L30 8'][index]}
        stroke={ink}
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </>
  );
}

/** A moon over long waves, the way a webtoon scrolls down. */
function WebtoonCover({ palette, index }: CoverProps) {
  const { sky, glow, light, mid, ink } = palette;
  const wave = (y: number) => `M-6 ${y}q9-9 18 0t18 0 18 0V87H-6z`;
  return (
    <>
      <rect {...COVER} fill={mid} />
      <circle cx={[14, 24, 33][index]} cy={[18, 30, 12][index]} r="11" fill={light} />
      {[44, 54, 64, 74].map((y, row) => (
        <path
          key={y}
          d={wave(y - index * 4)}
          transform={`translate(${row % 2 === 0 ? 0 : -8} 0)`}
          fill={[glow, sky, mid, ink][row]}
        />
      ))}
    </>
  );
}

/** Light cut in slashes behind a hooded figure. */
function ManhwaCover({ palette, index }: CoverProps) {
  const { sky, glow, light, mid, ink } = palette;
  return (
    <>
      <rect {...COVER} fill={index === 1 ? mid : sky} />
      <path d="M-14 87L16 0h10L-2 87zM14 87L44 0h5L21 87z" fill={glow} />
      <path d="M4 87L34 0h3L9 87z" fill={light} />
      <path
        d={
          [
            'M4 87q0-24 11-29-3-16 8-20 11 5 8 21 10 5 10 28z',
            'M1 87q3-26 14-30-2-15 7-19 10 5 6 20 10 6 13 29z',
            'M6 87q-1-22 10-28-4-16 7-21 10 6 7 21 9 6 11 28z',
          ][index]
        }
        fill={ink}
      />
      <path d="M18 52l4 2M28 52l-4 2" stroke={light} strokeWidth="2" strokeLinecap="round" />
    </>
  );
}

/** A masked figure with a cape over the roofs of a city. */
function ComicCover({ palette, index }: CoverProps) {
  const { sky, glow, light, mid, ink } = palette;
  return (
    <>
      <rect {...COVER} fill={[glow, mid, glow][index]} />
      <circle cx={[30, 21, 12][index]} cy="24" r="15" fill={light} />
      <path d="M0 87V56h7v-9h8v14h7V50h9v11h5v-7h6v33z" fill={sky} />
      <path
        d={
          [
            'M3 87q4-20 13-24a7 7 0 1 1 9 0q10 5 14 24z',
            'M6 87q0-18 10-24a7 7 0 1 1 9 0q14 2 17 14l-6 10z',
            'M0 74q8-9 16-11a7 7 0 1 1 9 0q9 6 10 24H8z',
          ][index]
        }
        fill={ink}
      />
      <path d="M16.5 57h8" stroke={light} strokeWidth="2.5" />
    </>
  );
}

interface CoverProps extends PaintProps {
  /** Which of the three covers of the window. */
  readonly index: number;
}

const COVERS = {
  manga: MangaCover,
  webtoon: WebtoonCover,
  manhwa: ManhwaCover,
  comic: ComicCover,
} as const;

/** Three covers facing out, the middle one lower, each cut to its frame. */
function Covers({ palette, kind }: PaintProps & { readonly kind: keyof typeof COVERS }) {
  const Cover = COVERS[kind];
  return range(3).map((index) => {
    const drop = (index % 2) * 6;
    return (
      <svg
        key={index}
        x={4 + index * 46}
        y={21 + drop}
        width={COVER.width}
        height={COVER.height - drop}
        viewBox={`0 0 ${COVER.width} ${COVER.height - drop}`}
      >
        <Cover palette={palette} index={index} />
      </svg>
    );
  });
}

/**
 * The shop window: covers in the manner of the type of source, or books for a type the catalogue does
 * not say. All of it is drawn here from the source's colours. A nested svg clips its contents.
 */
export function ShopWindow({
  seed,
  palette,
  kind,
}: SeededProps & { readonly kind: StoreSource['kind'] }) {
  const line = outline(palette);
  return (
    <>
      <rect x="26" y="322" width="146" height="116" fill={palette.light} {...line} />
      <svg x="28" y="324" width="142" height="112">
        {kind === null ? (
          <Books seed={seed} palette={palette} />
        ) : (
          <Covers palette={palette} kind={kind} />
        )}
      </svg>
      <rect x="26" y="438" width="146" height="32" fill={palette.sky} {...line} />
    </>
  );
}

export function AdultCurtain({ palette }: PaintProps) {
  return (
    <g>
      {range(8).map((index) => (
        <rect
          key={index}
          x={28 + index * 17.75}
          y="324"
          width="18"
          height="112"
          fill={index % 2 === 0 ? palette.sky : palette.glow}
        />
      ))}
    </g>
  );
}

/** Stays in sight when the shutter hides the curtain. */
export function AdultBadge({ shuttered }: { readonly shuttered: boolean }) {
  return (
    <g transform={shuttered ? 'translate(48 446) scale(.84)' : 'translate(99 386)'}>
      <circle r="25" className="fill-card stroke-edge" strokeWidth="3" />
      <text
        y="6.5"
        fontSize="19"
        fontWeight="700"
        textAnchor="middle"
        className="fill-card-foreground"
      >
        +18
      </text>
    </g>
  );
}

/** The drawn pet stands at (49..133, 68..182) of its 280 x 210 art; the inner svg keeps that size. */
function DoorPet() {
  const pet = useActivePet();
  return (
    <svg x="190" y="364" width="82" height="106" viewBox="47 70 88 114">
      <svg width="280" height="210">
        <ThemePet scene="pet" pet={pet} size={280} decorative animated={false} />
      </svg>
    </svg>
  );
}

export function ShopDoor({ palette, open }: PaintProps & { readonly open: boolean }) {
  const line = outline(palette);
  return (
    <>
      <rect
        x="188"
        y="322"
        width="86"
        height="148"
        {...line}
        // The pet is drawn in theme colours, so it stands on the theme's own surface.
        {...(open ? { className: 'fill-background' } : { fill: palette.ink })}
      />
      {open ? <DoorPet /> : <circle cx="258" cy="410" r="4.5" fill={palette.light} />}
      <path
        d="M190 324h40v34q-20 8-40 0zM232 324h40v34q-20 8-40 0z"
        fill={palette.glow}
        stroke={palette.ink}
        strokeWidth="3"
      />
    </>
  );
}

export function ShopAwning({ palette }: PaintProps) {
  return (
    <g>
      {range(8).map((index) => (
        <path
          key={index}
          d={`M${8 + index * 35.5} 286h35.5v32a17.75 13 0 0 1-35.5 0z`}
          fill={index % 2 === 0 ? palette.glow : palette.light}
          stroke={palette.ink}
          strokeWidth="3"
        />
      ))}
    </g>
  );
}

/** Language codes on the hanging sign; the rest become "+N". Regional variants share a code. */
export function LanguageSign({
  palette,
  languages,
}: PaintProps & { readonly languages: readonly string[] }) {
  const codes = languageCodes(languages);
  if (codes.length === 0) return null;
  const extra = codes.length - MAX_LANGUAGE_CODES;
  const rows = extra > 0 ? [...codes.slice(0, MAX_LANGUAGE_CODES), `+${extra}`] : codes;
  const height = 12 + rows.length * 22;
  return (
    <>
      <path d="M288 150H312V156" fill="none" className="stroke-edge" strokeWidth="5" />
      <rect
        x="291"
        y="156"
        width="40"
        height={height}
        rx="4"
        fill={palette.glow}
        className="stroke-edge"
        strokeWidth="4"
      />
      <text fontSize="16" fontWeight="700" textAnchor="middle" fill={inkOn(palette.glow, palette)}>
        {rows.map((code, index) => (
          <tspan key={code} x="311" y={178.5 + index * 22}>
            {code}
          </tspan>
        ))}
      </text>
    </>
  );
}

/** A card pinned to the shop: the title, and optionally a smaller line under it. */
function Board({
  x,
  y,
  width,
  title,
  titleHeight,
  detail = null,
  detailHeight = 0,
  tilt = 0,
}: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly title: string;
  readonly titleHeight: number;
  readonly detail?: string | null;
  readonly detailHeight?: number;
  readonly tilt?: number;
}) {
  const height = titleHeight + (detail === null ? 0 : detailHeight) + 8;
  return (
    <g transform={`translate(${x} ${y}) rotate(${tilt})`}>
      <rect
        x={-width / 2}
        y={-height / 2}
        width={width}
        height={height}
        rx="4"
        className="fill-card stroke-edge"
        strokeWidth="4"
      />
      <FittedText
        text={title}
        x={0}
        y={4 - height / 2 + titleHeight / 2}
        width={width - 14}
        height={titleHeight}
        maxSize={detail === null && titleHeight > 40 ? 18 : 21}
      />
      {detail === null ? null : (
        <FittedText
          text={detail}
          x={0}
          y={4 - height / 2 + titleHeight + detailHeight / 2}
          width={width - 14}
          height={detailHeight}
          maxSize={16}
        />
      )}
    </g>
  );
}

export function DoorSign({ title }: { readonly title: string }) {
  return (
    <>
      <path d="M210 374L232 352L254 374" fill="none" className="stroke-edge" strokeWidth="4" />
      <Board x={232} y={402} width={116} title={title} titleHeight={54} />
    </>
  );
}

/** Calm platform placard on the window sill for shops that run on both web and desktop. */
export function PlatformSign({ title }: { readonly title: string }) {
  const width = 142;
  const height = 42;
  return (
    <g transform="translate(99 449)">
      <rect
        x={-width / 2}
        y={-height / 2}
        width={width}
        height={height}
        rx="8"
        className="fill-card stroke-edge"
        strokeWidth="3"
      />
      <FittedText text={title} x={0} y={0} width={width - 12} height={36} maxSize={15} />
    </g>
  );
}

/** The shutter with its notice. A reason gets three lines; the full text is in the shop's name. */
export function Shutter({
  title,
  detail,
  tall,
}: {
  readonly title: string;
  readonly detail: string | null;
  readonly tall: boolean;
}) {
  return (
    <>
      <rect
        x="22"
        y="326"
        width="256"
        height="144"
        className="fill-muted stroke-edge"
        strokeWidth="4"
      />
      <path
        d={range(8)
          .map((index) => `M24 ${342 + index * 16}H276`)
          .join('')}
        className="stroke-muted-foreground"
        strokeWidth="2"
      />
      <Board
        x={150}
        y={tall ? 390 : 374}
        width={228}
        title={title}
        titleHeight={26}
        detail={detail}
        detailHeight={tall ? 54 : 20}
        tilt={-3}
      />
    </>
  );
}

/** An update waiting outside; the seal means it asks for something new. */
export function Parcel({
  version,
  needsReview,
}: {
  readonly version: string;
  readonly needsReview: boolean;
}) {
  return (
    <>
      <rect
        x="124"
        y="430"
        width="58"
        height="40"
        className="fill-primary stroke-edge"
        strokeWidth="4"
      />
      <path d="M153 432v36" className="stroke-primary-foreground" strokeWidth="6" />
      <Board x={153} y={417} width={104} title={`v${version}`} titleHeight={18} />
      {needsReview ? (
        <g transform="translate(182 446)">
          <circle r="13" className="fill-card-foreground stroke-card" strokeWidth="3" />
          <path
            d="M0-7V1.5M0 5.5V7"
            className="stroke-card"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      ) : null}
    </>
  );
}

/** Where the source comes from, on a banner across the upper floor. */
export function Plaque({ title }: { readonly title: string }) {
  return <Board x={150} y={205} width={252} title={title} titleHeight={26} />;
}

export function Scaffolding({ palette }: PaintProps) {
  const poles = 'M2 98V470M298 98V470M-8 142H308M-8 226H308M2 226L74 142M298 226L226 142';
  return (
    <g fill="none" strokeLinecap="round">
      <path d={poles} className="stroke-edge" strokeWidth="11" />
      <path d={poles} stroke={palette.glow} strokeWidth="5" />
    </g>
  );
}

/** A recipe of the reader's own: a sheet of paper and a hammer on the bench. */
export function Workbench({ palette }: PaintProps) {
  const line = outline(palette);
  return (
    <>
      <path d="M36 434V470M164 434V470" stroke={palette.ink} strokeWidth="10" />
      <rect x="16" y="424" width="168" height="14" rx="3" fill={palette.glow} {...line} />
      <path d="M40 422l8-34h44l-8 34z" fill={palette.light} {...line} />
      <path d="M56 398h24M54 406h24M52 414h16" stroke={palette.ink} strokeWidth="3" />
      <path d="M112 418L146 396" stroke={palette.ink} strokeWidth="8" strokeLinecap="round" />
      <path d="M136 386l12-8 16 24-12 8z" fill={palette.sky} {...line} />
    </>
  );
}
