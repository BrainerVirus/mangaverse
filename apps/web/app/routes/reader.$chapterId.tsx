import { createFileRoute } from '@tanstack/react-router';

import { useLayoutStore } from '../stores/useLayoutStore.js';

export const Route = createFileRoute('/reader/$chapterId')({
  // Controls start hidden on every open (spec R8): set before the first render,
  // so the reader never paints its chrome and then hides it. A hover preload
  // is not an open.
  beforeLoad: ({ preload }) => {
    if (!preload) useLayoutStore.getState().setReaderChrome(false);
  },
});
