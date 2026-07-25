'use client';

import { useEffect, useState } from 'react';

/**
 * A ticking clock, shared by everything on the Earn page that counts down.
 *
 * One interval rather than one per component: the series selector, the write
 * form's time-to-expiry, the payoff diagram's time value and the position
 * table all need "now", and four independent intervals would let them disagree
 * by up to a second — which shows up as a row saying "expired" next to a
 * button that still says "write".
 *
 * Rendered on the server as a fixed value and corrected on mount, because a
 * live clock in the initial HTML is a hydration mismatch.
 */
export function useNow(intervalMs = 1_000): number {
  const [now, setNow] = useState(0);

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);

  return now;
}
