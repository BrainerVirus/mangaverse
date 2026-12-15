// @app/cache/react: the React provider and hooks over the core engine.
export {
  CoverCacheProvider,
  PageLocatorRefreshProvider,
  useCoverCacheContext,
  type CoverCacheProviderProps,
  type CoverCacheContextValue,
} from '../components/CoverCacheProvider.js';

export { useCoverObjectUrl } from '../components/use-cover-object-url.js';
export { usePageObjectUrl, type CachedPageImageMetric } from '../components/use-page-object-url.js';
