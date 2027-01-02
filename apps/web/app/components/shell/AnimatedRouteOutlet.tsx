import { useRef } from 'react';
import { useMatches } from '@tanstack/react-router';
import { useGSAP } from '@gsap/react';
import type { ReactNode } from 'react';
import {
  consumeCoverTravelTransition,
  consumeUaRouteTransition,
  routeEnter,
  useReducedMotion,
  type RouteTransitionVariant,
} from '@app/design-system/motion';
import { routeTransitionDirection } from './nav-items.js';

interface AnimatedRouteOutletProps {
  children: ReactNode;
  variant?: RouteTransitionVariant;
  className?: string;
}

export function AnimatedRouteOutlet({
  children,
  variant = 'default',
  className = 'min-h-full',
}: AnimatedRouteOutletProps) {
  // The page on screen, not the URL: the URL changes when a navigation starts, and replaying the
  // enter then would run it on the page being left while the next one loads.
  const pathname = useMatches({ select: (matches) => matches.at(-1)?.pathname });
  const ref = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  // The first page is already on screen when the app mounts; sliding it in would
  // move the first paint (and shift the heading) for no navigation.
  const firstRender = useRef(true);
  // The last page that was on screen, so the settle can travel along the nav order (m8).
  const previousPathname = useRef<string | undefined>(undefined);

  useGSAP(
    () => {
      if (firstRender.current) {
        firstRender.current = false;
        previousPathname.current = pathname;
        return;
      }
      if (!ref.current || pathname === undefined) return;
      // Only a route change enters the outlet: toggling reduced motion on Settings must
      // never replay the 0.85 -> 1 fade on the page already on screen.
      if (pathname === previousPathname.current) {
        if (reducedMotion) routeEnter(ref.current, { reducedMotion: true, variant });
        return;
      }
      // Mobile edge-swipe back/forward or an active cover-travel view transition already animated
      // the route change visually; replaying a route enter makes the screen jump or drop frames.
      const uaHandled = consumeUaRouteTransition();
      const coverHandled = consumeCoverTravelTransition();
      if (uaHandled || coverHandled) {
        previousPathname.current = pathname;
        return;
      }
      const direction =
        previousPathname.current === undefined
          ? 'none'
          : routeTransitionDirection(previousPathname.current, pathname);
      previousPathname.current = pathname;
      routeEnter(ref.current, { reducedMotion, variant, direction });
    },
    // A new page reverts the previous enter first, so two tweens never fight over the outlet.
    { scope: ref, dependencies: [pathname, reducedMotion, variant], revertOnUpdate: true },
  );

  return (
    <div ref={ref} data-route-outlet="" className={className}>
      {children}
    </div>
  );
}
