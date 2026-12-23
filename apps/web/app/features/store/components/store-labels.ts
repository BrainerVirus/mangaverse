import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';

import type { StoreActions } from '../model/store-actions.js';
import type { StoreSource } from '../model/store-source.js';

export const KIND_LABELS: Readonly<Record<NonNullable<StoreSource['kind']>, MessageDescriptor>> = {
  manga: msg({ id: 'store.kind.manga', message: 'Manga' }),
  manhwa: msg({ id: 'store.kind.manhwa', message: 'Manhwa' }),
  webtoon: msg({ id: 'store.kind.webtoon', message: 'Webtoon' }),
  comic: msg({ id: 'store.kind.comic', message: 'Comic' }),
};

export const ACTION_LABELS: Readonly<Record<keyof StoreActions, MessageDescriptor>> = {
  install: msg({ id: 'store.action.install', message: 'Install' }),
  explore: msg({ id: 'store.action.explore', message: 'Explore' }),
  applyUpdate: msg({ id: 'store.action.update', message: 'Update' }),
  reviewUpdate: msg({ id: 'store.action.review', message: 'Review' }),
  check: msg({ id: 'store.action.check', message: 'Check' }),
  refresh: msg({ id: 'store.action.refresh', message: 'Refresh' }),
  updateApp: msg({ id: 'store.action.updateApp', message: 'Update the app' }),
  manage: msg({ id: 'store.action.manage', message: 'Settings' }),
};
