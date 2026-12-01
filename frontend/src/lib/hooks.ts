"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export function useFetch<T = any>(path: string | null, pollMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    if (!path) return;
    try {
      const { get } = await import("./api");
      const result = await get<T>(path);
      if (mounted.current) { setData(result); setError(null); }
    } catch (e: any) {
      if (mounted.current) setError(e.message || "Failed to load");
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    mounted.current = true;
    setLoading(true);
    load();
    let timer: ReturnType<typeof setInterval> | undefined;
    if (pollMs) timer = setInterval(load, pollMs);
    return () => { mounted.current = false; if (timer) clearInterval(timer); };
  }, [load, pollMs]);

  return { data, error, loading, reload: load };
}
