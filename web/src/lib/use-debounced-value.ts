'use client';

/**
 * useDebouncedValue — delays a fast-changing value (e.g. a search box) so the
 * server is queried once the user pauses. Used by the live similarity warning.
 */
import { useEffect, useState } from 'react';

export function useDebouncedValue<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
}
