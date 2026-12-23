import type { Decorator, Preview } from '@storybook/react-vite';
import './preview.css';

type Appearance = 'light' | 'dark';
type GlassMode = 'full' | 'cheap' | 'solid';

/**
 * Mirrors the app's root preferences (DESIGN.md §2.5, §6): the `dark` class picks the token set,
 * `data-glass` the glass profile and `data-transparency="solid"` the reduced-transparency mode.
 * Stories re-resolve tokens from these attributes the way the shell's appearance bridge sets them.
 */
function applyRootPreferences(appearance: Appearance, glass: GlassMode): void {
  const root = document.documentElement;
  root.classList.toggle('dark', appearance === 'dark');
  root.style.colorScheme = appearance;
  root.dataset['glass'] = glass === 'cheap' ? 'cheap' : 'full';
  if (glass === 'solid') {
    root.dataset['transparency'] = 'solid';
  } else {
    delete root.dataset['transparency'];
  }
}

const withRootPreferences: Decorator = (Story, context) => {
  const appearance: Appearance = context.globals['theme'] === 'dark' ? 'dark' : 'light';
  const glassGlobal: unknown = context.globals['glass'];
  const glass: GlassMode =
    glassGlobal === 'cheap' || glassGlobal === 'solid' ? glassGlobal : 'full';
  applyRootPreferences(appearance, glass);
  return (
    <div className="min-h-dvh bg-background p-6 text-foreground">
      <Story />
    </div>
  );
};

const preview: Preview = {
  decorators: [withRootPreferences],
  globalTypes: {
    theme: {
      description: 'Appearance (the root dark class)',
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
    glass: {
      description: 'Glass profile (data-glass, data-transparency)',
      toolbar: {
        title: 'Glass',
        icon: 'transfer',
        items: [
          { value: 'full', title: 'Glass: full' },
          { value: 'cheap', title: 'Glass: cheap' },
          { value: 'solid', title: 'Glass: solid' },
        ],
        dynamicTitle: true,
      },
    },
    mangaTheme: {
      description: 'Manga theme (app stories only)',
      toolbar: {
        title: 'Manga theme',
        icon: 'paintbrush',
        items: [
          'hanko-pop',
          'sumi-tone',
          'sumi-glass',
          'gekiga',
          'shojo-bloom',
          'neon-yatai',
          'mecha-draft',
        ],
        dynamicTitle: true,
      },
    },
    locale: {
      description: 'App language (app stories only)',
      toolbar: {
        title: 'Language',
        icon: 'globe',
        items: ['en', 'es', 'pt-BR', 'fr', 'de', 'it', 'id', 'ja', 'zh-Hans', 'ko', 'en-XA'],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'light', glass: 'full', mangaTheme: 'hanko-pop', locale: 'en' },
  parameters: {
    layout: 'fullscreen',
    backgrounds: { disable: true },
    controls: { expanded: true },
    viewport: {
      options: {
        mobile390: {
          name: 'Mobile 390',
          styles: { width: '390px', height: '844px' },
          type: 'mobile',
        },
      },
    },
    a11y: { test: 'error' },
  },
  tags: ['autodocs'],
};

export default preview;
