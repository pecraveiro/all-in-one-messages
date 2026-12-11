import { useSyncExternalStore } from 'react';

/** Live result of a CSS media query. */
export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
  );
}

/** Phones: below Tailwind's `md` breakpoint. */
export const MOBILE_QUERY = '(max-width: 767px)';
/** Touch screens, where Enter should add a line instead of sending. */
export const TOUCH_QUERY = '(pointer: coarse)';

export const isMobile = () => window.matchMedia(MOBILE_QUERY).matches;
