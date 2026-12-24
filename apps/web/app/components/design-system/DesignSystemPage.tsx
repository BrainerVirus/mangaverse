import { useState } from 'react';
import type { ReactNode } from 'react';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  Dialog,
  DialogTrigger,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DockPicker,
  GlassSurface,
  Input,
  Label,
  ListRow,
  PageHeader,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Tabs,
  TabsContent,
  TabsTrigger,
  useStateReducer,
} from '@app/design-system';
import { DialogContent, SheetContent, TabsList, Select } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';

type GlassLevel = 'thin' | 'regular' | 'thick' | 'stage';
type ThemeName = 'light' | 'dark';
type GlassProfile = 'full' | 'reduced';

const glassTiers: { level: GlassLevel; blur: string; saturation: string }[] = [
  { level: 'thin', blur: '12px', saturation: '140%' },
  { level: 'regular', blur: '20px', saturation: '160%' },
  { level: 'thick', blur: '32px', saturation: '180%' },
  { level: 'stage', blur: '24px', saturation: '120%' },
];

/** Made-up source names: six, so the picker shows its search field. */
const dockSamples = ['Koma', 'Señal', 'Tanuki', 'Hanabi', 'Ember', 'Lantern'];

const typeRoles: readonly {
  utility: string;
  label: MessageDescriptor;
  sample: MessageDescriptor;
  spec: string;
}[] = [
  {
    utility: 'type-display-xl',
    label: msg({ id: 'ds.type.displayXl', message: 'Display XL' }),
    sample: msg({ id: 'ds.type.displayXl.sample', message: 'Stories in motion' }),
    spec: '34–48px · 600',
  },
  {
    utility: 'type-display-lg',
    label: msg({ id: 'ds.type.displayLg', message: 'Display LG' }),
    sample: msg({ id: 'ds.type.displayLg.sample', message: 'A room for reading' }),
    spec: '28–36px · 600',
  },
  {
    utility: 'type-title',
    label: msg({ id: 'ds.type.title', message: 'Title' }),
    sample: msg({ id: 'ds.type.title.sample', message: 'The quiet between chapters' }),
    spec: '24px · 600',
  },
  {
    utility: 'type-heading',
    label: msg({ id: 'ds.type.heading', message: 'Heading' }),
    sample: msg({ id: 'ds.type.heading.sample', message: 'Recently added' }),
    spec: '18px · 600',
  },
  {
    utility: 'type-body',
    label: msg({ id: 'ds.type.body', message: 'Body' }),
    sample: msg({ id: 'ds.type.body.sample', message: 'Your next chapter is ready when you are.' }),
    spec: '14px · 400',
  },
  {
    utility: 'type-body-lg',
    label: msg({ id: 'ds.type.bodyLg', message: 'Body LG' }),
    sample: msg({ id: 'ds.type.bodyLg.sample', message: 'Pick up where the story left off.' }),
    spec: '16px · 400',
  },
  {
    utility: 'type-label',
    label: msg({ id: 'ds.type.label', message: 'Label' }),
    sample: msg({ id: 'ds.type.label.sample', message: 'Continue reading' }),
    spec: '14px · 500',
  },
  {
    utility: 'type-meta',
    label: msg({ id: 'ds.type.meta', message: 'Meta' }),
    sample: msg({ id: 'ds.type.meta.sample', message: 'Updated 12 minutes ago' }),
    spec: '12px · 400',
  },
  {
    utility: 'type-micro',
    label: msg({ id: 'ds.type.micro', message: 'Micro' }),
    sample: msg({ id: 'ds.type.micro.sample', message: 'NEW CHAPTER' }),
    spec: '11px · 500',
  },
  {
    utility: 'type-code',
    label: msg({ id: 'ds.type.code', message: 'Code' }),
    sample: msg({ id: 'ds.type.code.sample', message: 'chapter_014/page_032' }),
    spec: '13px · mono',
  },
];

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      data-testid={`section-${id}`}
      aria-labelledby={`${id}-heading`}
      className="flex flex-col gap-5"
    >
      <div className="flex flex-col gap-1.5">
        <h2
          id={`${id}-heading`}
          // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
          className="type-heading"
        >
          {title}
        </h2>
        <p
          // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
          className="type-body text-muted-foreground"
        >
          {description}
        </p>
      </div>
      {children}
    </section>
  );
}

function GlassTierSample({
  level,
  theme,
  profile,
}: {
  level: GlassLevel;
  theme: ThemeName;
  profile: GlassProfile;
}) {
  const { t } = useLingui();
  const tier = glassTiers.find((entry) => entry.level === level)!;
  const sampleId = `glass-${profile}-tier-${level}-${theme}`;

  return (
    <div
      // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
      className={cn('flex flex-col gap-2 rounded-glass p-3', theme)}
      data-glass={profile === 'reduced' ? 'cheap' : undefined}
    >
      <div
        // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
        className="relative isolate overflow-hidden rounded-glass border border-border bg-background"
      >
        <div aria-hidden="true" className="absolute inset-0 grid grid-cols-4">
          <span className="bg-background" />
          <span className="bg-foreground" />
          <span className="bg-accent" />
          <span className="bg-secondary" />
        </div>
        <div className={cn(level === 'stage' && 'dark')}>
          <GlassSurface
            aria-hidden="true"
            level={level}
            data-testid={sampleId}
            className="min-h-24"
          />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <span
          // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
          className="type-label text-foreground"
        >
          {t({ id: 'ds.glass.tierLabel', message: `${level} glass` })}
        </span>
        <span
          // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
          className="type-meta text-muted-foreground"
        >
          {t({
            id: 'ds.glass.tierDetail',
            message: `Configured ${tier.blur} blur · ${tier.saturation} saturation`,
          })}
        </span>
      </div>
    </div>
  );
}

function GlassScrimSample({ theme, profile }: { theme: ThemeName; profile: GlassProfile }) {
  const { t } = useLingui();
  return (
    <div className={theme}>
      <ListRow
        tone="accent-solid"
        padding="md"
        data-glass={profile === 'reduced' ? 'cheap' : undefined}
      >
        <div
          data-testid={`glass-scrim-${profile}-${theme}`}
          // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
          className="glass-scrim rounded-glass p-4"
        >
          <p
            // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
            className={cn('type-label', theme === 'light' ? 'text-background' : 'text-foreground')}
          >
            {profile === 'full'
              ? t({ id: 'ds.glass.scrimFull', message: 'Modal scrim · 55% fill · 8px blur' })
              : t({
                  id: 'ds.glass.scrimReduced',
                  message: 'Modal scrim · 55% fill · blur removed',
                })}
          </p>
        </div>
      </ListRow>
    </div>
  );
}

function GlassThemeSamples({ theme, profile }: { theme: ThemeName; profile: GlassProfile }) {
  const { t } = useLingui();
  const themeLabel =
    theme === 'light'
      ? t({ id: 'ds.glass.themeLight', message: 'Light' })
      : t({ id: 'ds.glass.themeDark', message: 'Dark' });
  const profileLabel =
    profile === 'full'
      ? t({ id: 'ds.glass.profileFull', message: 'full transparency' })
      : t({ id: 'ds.glass.profileReduced', message: 'reduced profile' });
  return (
    <div className={theme}>
      <ListRow tone="card" padding="md" className="flex flex-col gap-3">
        <h3
          // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
          className="type-label text-foreground"
        >
          {themeLabel} · {profileLabel}
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {glassTiers.map(({ level }) => (
            <GlassTierSample key={level} level={level} theme={theme} profile={profile} />
          ))}
          <GlassScrimSample theme={theme} profile={profile} />
        </div>
      </ListRow>
    </div>
  );
}

function GlassSection() {
  const { t } = useLingui();
  return (
    <Section
      id="glass"
      title={t({ id: 'ds.glass.title', message: 'Glass materials' })}
      description={t({
        id: 'ds.glass.description',
        message:
          'Four fixed tiers and the shared modal scrim. Semantic canvas and ink backdrops make both contrast profiles inspectable; thin glass stays text-free.',
      })}
    >
      <div className="flex flex-col gap-6">
        {(['full', 'reduced'] as const).map((profile) => (
          <div key={profile} className="grid gap-4 xl:grid-cols-2">
            {(['light', 'dark'] as const).map((theme) => (
              <GlassThemeSamples key={`${profile}-${theme}`} theme={theme} profile={profile} />
            ))}
          </div>
        ))}
        <Alert data-testid="glass-fallback-note" role="note">
          <AlertTitle>
            {t({
              id: 'ds.glass.fallbackTitle',
              message: 'Reduced transparency is a resolution, not a page control',
            })}
          </AlertTitle>
          <AlertDescription>
            <Trans id="ds.glass.fallbackDescription">
              The reduced-profile samples use the same opaque fallback as{' '}
              <code>data-glass="cheap"</code>,<code> data-transparency="solid"</code>, unsupported
              blur, and
              <code> prefers-reduced-transparency</code>. The glass edge and elevation remain; the
              blur is removed.
            </Trans>
          </AlertDescription>
        </Alert>
      </div>
    </Section>
  );
}

function TypographySection() {
  const { t, i18n } = useLingui();
  return (
    <Section
      id="type"
      title={t({ id: 'ds.type.sectionTitle', message: 'Type roles' })}
      description={t({
        id: 'ds.type.description',
        message: 'The ten type-* utilities, shown at their intended scale and weight.',
      })}
    >
      <div className="grid gap-3 md:grid-cols-2">
        {typeRoles.map(({ utility, label, sample, spec }) => (
          <Card key={utility} className="h-full">
            <CardHeader className="gap-1 p-4">
              <CardTitle size="heading" className="flex items-center justify-between">
                <span>{i18n._(label)}</span>
                <code
                  // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
                  className="type-code text-muted-foreground"
                >
                  {utility}
                </code>
              </CardTitle>
              <CardDescription>{spec}</CardDescription>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <p data-testid={utility} className={utility}>
                {i18n._(sample)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </Section>
  );
}

function DockPickerCard() {
  const { t } = useLingui();
  const [dockSample, setDockSample] = useStateReducer((_: string, next: string) => next, 'Koma');
  return (
    <Card>
      <CardHeader className="p-4 pb-3">
        <CardTitle size="heading">
          {t({ id: 'ds.components.dock.title', message: 'Floating picker' })}
        </CardTitle>
        <CardDescription>
          {t({
            id: 'ds.components.dock.description',
            message: 'Opens upward. With more than five choices it has a search field.',
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex justify-center px-4 pb-4">
        <DockPicker
          value={dockSample}
          options={dockSamples.map((name) => ({ value: name, label: name }))}
          onValueChange={setDockSample}
          labels={{
            name: t({
              id: 'discover.source',
              comment: 'Names the floating button that switches the source Discover shows.',
              message: 'Source',
            }),
            search: t({ id: 'discover.searchSource', message: 'Search sources…' }),
            empty: t({ id: 'discover.noSource', message: 'No source matches' }),
          }}
          action={{
            label: t({
              id: 'discover.moreSources',
              comment: 'Last row of the source list: opens the store of sources.',
              message: 'More in the store',
            }),
            // Local demo state only: the row just closes the list here.
            onSelect: () => {},
          }}
        />
      </CardContent>
    </Card>
  );
}

function ComponentSection() {
  const { t } = useLingui();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <Section
      id="components"
      title={t({ id: 'ds.components.title', message: 'Component states' })}
      description={t({
        id: 'ds.components.description',
        message:
          'Real design-system primitives with local-only demo state; these controls do not change app settings or reader behavior.',
      })}
    >
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader className="p-4 pb-3">
            <CardTitle size="heading">
              {t({ id: 'ds.components.buttons.title', message: 'Buttons' })}
            </CardTitle>
            <CardDescription>
              {t({
                id: 'ds.components.buttons.description',
                message: 'Shipped variants plus a glass composition.',
              })}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3 px-4 pb-4">
            <Button data-testid="button-default">
              {t({ id: 'ds.components.buttons.default', message: 'Default' })}
            </Button>
            <Button variant="outline" data-testid="button-outline">
              {t({ id: 'ds.components.buttons.outline', message: 'Outline' })}
            </Button>
            <Button variant="ghost" data-testid="button-ghost">
              {t({ id: 'ds.components.buttons.ghost', message: 'Ghost' })}
            </Button>
            <Button variant="destructive" data-testid="button-destructive">
              {t({ id: 'ds.components.buttons.destructive', message: 'Destructive' })}
            </Button>
            <Button variant="secondary" data-testid="button-secondary">
              {t({ id: 'ds.components.buttons.secondary', message: 'Secondary' })}
            </Button>
            <Button variant="link" data-testid="button-link">
              {t({ id: 'ds.components.buttons.link', message: 'Link' })}
            </Button>
            <GlassSurface level="thin" data-testid="button-glass" className="w-fit">
              <Button variant="ghost" data-testid="button-glass-trigger">
                {t({ id: 'ds.components.buttons.glass', message: 'Glass composition' })}
              </Button>
            </GlassSurface>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-4 pb-3">
            <CardTitle size="heading">
              {t({ id: 'ds.components.input.title', message: 'Input and select' })}
            </CardTitle>
            <CardDescription>
              {t({
                id: 'ds.components.input.description',
                message: 'Field labels stay attached to their controls.',
              })}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 px-4 pb-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="design-system-query">
                {t({ id: 'ds.components.input.label', message: 'Search titles' })}
              </Label>
              <Input
                id="design-system-query"
                data-testid="input"
                defaultValue={t({
                  id: 'ds.components.input.defaultValue',
                  message: 'The Moonlit Archive',
                })}
                placeholder={t({
                  id: 'ds.components.input.placeholder',
                  message: 'Search your library',
                })}
              />
              <Input
                aria-label={t({
                  id: 'ds.components.input.disabledAria',
                  message: 'Disabled input sample',
                })}
                data-testid="input-disabled"
                disabled
                placeholder={t({ id: 'ds.components.input.disabled', message: 'Disabled' })}
              />
            </div>
            <div className="flex flex-col gap-2" data-testid="select">
              <Label htmlFor="design-system-tier">
                {t({ id: 'ds.components.input.tier', message: 'Glass tier' })}
              </Label>
              <Select defaultValue="regular">
                <SelectTrigger id="design-system-tier" data-testid="select-trigger">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {glassTiers.map(({ level }) => (
                      <SelectItem key={level} value={level} data-testid={`select-option-${level}`}>
                        {level}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-4 pb-3">
            <CardTitle size="heading">
              {t({ id: 'ds.components.tabs.title', message: 'Tabs' })}
            </CardTitle>
            <CardDescription>
              {t({
                id: 'ds.components.tabs.description',
                message: 'Choose a tab to preview its selected state.',
              })}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-4 pb-4">
            <div className="flex flex-col gap-3">
              <Tabs defaultValue="reading" data-testid="tabs" className="flex flex-col items-start">
                <TabsList
                  aria-label={t({ id: 'ds.components.tabs.listAria', message: 'Sample content' })}
                >
                  <TabsTrigger value="reading" data-testid="tabs-trigger-reading">
                    {t({ id: 'ds.components.tabs.reading', message: 'Reading' })}
                  </TabsTrigger>
                  <TabsTrigger value="details" data-testid="tabs-trigger-details">
                    {t({ id: 'ds.components.tabs.details', message: 'Details' })}
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="reading" data-testid="tabs-panel">
                  {t({
                    id: 'ds.components.tabs.readingPanel',
                    message: 'Chapter 14 is ready to continue.',
                  })}
                </TabsContent>
                <TabsContent value="details" data-testid="tabs-panel">
                  {t({
                    id: 'ds.components.tabs.detailsPanel',
                    message: '12 chapters · Updated today',
                  })}
                </TabsContent>
              </Tabs>
            </div>
          </CardContent>
        </Card>

        <DockPickerCard />

        <Card>
          <CardHeader className="p-4 pb-3">
            <CardTitle size="heading">
              {t({ id: 'ds.components.badges.title', message: 'Badges and alerts' })}
            </CardTitle>
            <CardDescription>
              {t({
                id: 'ds.components.badges.description',
                message: 'Status uses labels as well as color.',
              })}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 px-4 pb-4">
            <div data-testid="badge" className="flex flex-wrap gap-2">
              <Badge data-testid="badge-default">
                {t({ id: 'ds.components.badges.library', message: 'Library' })}
              </Badge>
              <Badge variant="secondary" data-testid="badge-secondary">
                {t({ id: 'ds.components.badges.updated', message: 'Updated' })}
              </Badge>
              <Badge variant="outline" data-testid="badge-outline">
                {t({ id: 'ds.components.badges.chapters', message: '12 chapters' })}
              </Badge>
              <Badge variant="destructive" data-testid="badge-destructive">
                {t({ id: 'ds.components.badges.contentWarning', message: 'Content warning' })}
              </Badge>
            </div>
            <Alert data-testid="alert">
              <AlertTitle>
                {t({ id: 'ds.components.badges.progressSaved', message: 'Progress saved' })}
              </AlertTitle>
              <AlertDescription>
                {t({
                  id: 'ds.components.badges.progressSavedDescription',
                  message: 'Your place in the chapter is up to date.',
                })}
              </AlertDescription>
            </Alert>
            <Alert variant="destructive" role="alert" data-testid="alert-destructive">
              <AlertTitle>
                {t({
                  id: 'ds.components.badges.providerUnavailable',
                  message: 'Provider unavailable',
                })}
              </AlertTitle>
              <AlertDescription>
                {t({
                  id: 'ds.components.badges.providerUnavailableDescription',
                  message: 'Try again when the source is reachable.',
                })}
              </AlertDescription>
            </Alert>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-4 pb-3">
            <CardTitle size="heading">
              {t({ id: 'ds.components.dialog.title', message: 'Dialog and sheet' })}
            </CardTitle>
            <CardDescription>
              {t({
                id: 'ds.components.dialog.description',
                message: 'Open each real overlay primitive.',
              })}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3 px-4 pb-4">
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger render={<Button data-testid="dialog-trigger" />}>
                {t({ id: 'ds.components.dialog.open', message: 'Open dialog' })}
              </DialogTrigger>
              <DialogContent data-testid="dialog-panel">
                <DialogHeader>
                  <DialogTitle>
                    {t({
                      id: 'ds.components.dialog.titleText',
                      message: 'A focused decision',
                    })}
                  </DialogTitle>
                  <DialogDescription>
                    {t({
                      id: 'ds.components.dialog.descriptionText',
                      message: 'This dialog uses the shipped thick-glass panel and modal scrim.',
                    })}
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setDialogOpen(false)}>
                    {t({ id: 'ds.components.dialog.close', message: 'Close dialog' })}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Sheet open={sheetOpen} onOpenChange={(open) => setSheetOpen(open)}>
              <Button data-testid="sheet-trigger" onClick={() => setSheetOpen(true)}>
                {t({ id: 'ds.components.sheet.open', message: 'Open sheet' })}
              </Button>
              <SheetContent
                side="right"
                data-testid="sheet-panel"
                aria-describedby="sample-sheet-description"
              >
                <SheetHeader>
                  <SheetTitle>
                    {t({ id: 'ds.components.sheet.titleText', message: 'Quick settings' })}
                  </SheetTitle>
                  <SheetDescription id="sample-sheet-description">
                    {t({
                      id: 'ds.components.sheet.description',
                      message: 'A contextual side panel built from the shared glass surface.',
                    })}
                  </SheetDescription>
                </SheetHeader>
                <Separator />
                <p
                  // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes.
                  className="type-body text-foreground"
                >
                  {`${t({ id: 'settings.appearance', message: 'Appearance' })} · ${t({ id: 'settings.fullTransparency', message: 'Full transparency' })}`}
                </p>
              </SheetContent>
            </Sheet>
          </CardContent>
        </Card>
      </div>
    </Section>
  );
}

export function DesignSystemPage() {
  return (
    <LocaleScope>
      <LocalizedDesignSystemPage />
    </LocaleScope>
  );
}

function LocalizedDesignSystemPage() {
  const { t } = useLingui();
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        title={t({ id: 'ds.title', message: 'Design system' })}
        description={t({
          id: 'ds.description',
          message: 'A living reference for MangaVerse glass, type, and component states.',
        })}
        actions={
          <Badge variant="secondary" data-testid="page-header-badge">
            {t({ id: 'ds.badge', message: 'Verification surface' })}
          </Badge>
        }
      />
      <GlassSection />
      <Separator />
      <TypographySection />
      <Separator />
      <ComponentSection />
    </div>
  );
}
