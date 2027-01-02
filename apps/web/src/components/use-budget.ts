"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { DATA_CHANGED, useOnline } from "@/lib/pwa";

/** The current budget (name, currency and the caller's role). Viewers get no write controls. */
export function useBudget(budgetId: string) {
  const { data: budget } = useLoad(
    () => api.getBudget({ params: { budgetId } }),
    [budgetId],
  );
  const online = useOnline();
  return {
    budget,
    /** The caller's role allows writing (viewers never see write controls). */
    canWrite: budget?.role === "owner" || budget?.role === "editor",
    /** False offline: write controls stay visible but disabled, with an explanation. */
    online,
    currency: budget?.currency ?? "USD",
  };
}

/**
 * Load something async whenever `deps` change, with a manual reload. Only the latest request
 * counts: an older one that answers late is dropped.
 *
 * `refreshMs` also reloads on that interval, for data that changes in the background. A hidden tab
 * is skipped, and so is a tick while a request is still out, so a slow server still gets to answer.
 */
export function useLoad<T>(
  load: () => Promise<T>,
  deps: unknown[],
  { refreshMs }: { refreshMs?: number } = {},
) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const latest = useRef(0);
  const pending = useRef(false);
  const run = useCallback(() => {
    const call = ++latest.current;
    const current = () => call === latest.current;
    pending.current = true;
    setError(undefined);
    load()
      .then(
        result => current() && setData(result),
        (e: unknown) =>
          current() &&
          setError(e instanceof Error ? e.message : "Failed to load"),
      )
      .finally(() => {
        if (current()) pending.current = false;
      });
  }, deps);
  useEffect(run, [run]);
  // The service worker refreshed cached data in the background (stale-while-revalidate).
  useEffect(() => {
    window.addEventListener(DATA_CHANGED, run);
    return () => window.removeEventListener(DATA_CHANGED, run);
  }, [run]);
  useEffect(() => {
    if (!refreshMs) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !pending.current) run();
    }, refreshMs);
    return () => clearInterval(timer);
  }, [run, refreshMs]);
  return { data, error, reload: run };
}
