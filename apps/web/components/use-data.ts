'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

/**
 * Loads JSON from the API and reloads on demand, or every `pollMs` while the tab is visible.
 * Keeps the last good data while reloading, so live numbers don't flicker.
 */
export function useData<T>(path: string | null, options: { pollMs?: number } = {}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<number>();
  const [updatedAt, setUpdatedAt] = useState<number>();
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) return;
    let live = true;
    setLoading(true);
    api<T>(path)
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(undefined);
        setStatus(undefined);
        setUpdatedAt(Date.now());
      })
      .catch((e: Error) => {
        if (!live) return;
        setError(e.message);
        setStatus(e instanceof ApiError ? e.status : undefined);
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [path, tick]);

  useEffect(() => {
    if (!options.pollMs || !path) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setTick((t) => t + 1);
    }, options.pollMs);
    return () => clearInterval(timer);
  }, [options.pollMs, path]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, status, updatedAt, loading, reload, setData };
}
