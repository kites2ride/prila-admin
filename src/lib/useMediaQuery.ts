import { useEffect, useState } from 'react';

/** Live `matchMedia` flag (e.g. `(min-width: 1024px)`). Lets a page mount ONE copy of a panel instead of hiding a duplicate with CSS. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}
