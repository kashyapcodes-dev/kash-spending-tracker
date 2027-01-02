"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { clearOfflineData, notifyDataChanged, postToWorker } from "@/lib/pwa";

/**
 * Registers the service worker (production only), keeps it told who is signed in, warms its
 * cache with the page on screen, and offers "Update available" when a new version is waiting.
 */
export function PwaProvider() {
  const pathname = usePathname();
  const session = authClient.useSession();
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      !("serviceWorker" in navigator)
    )
      return;
    // The first install claims the page too; only a handover from an older worker reloads it.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloading || !hadController) return;
      reloading = true;
      location.reload();
    });
    navigator.serviceWorker.addEventListener("message", e => {
      if ((e.data as { type?: string })?.type === "data-updated")
        notifyDataChanged();
    });
    window.addEventListener("online", notifyDataChanged);
    const onRegistered = (reg: ServiceWorkerRegistration) => {
      if (reg.waiting && navigator.serviceWorker.controller)
        setWaiting(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const next = reg.installing;
        next?.addEventListener("statechange", () => {
          if (next.state === "installed" && navigator.serviceWorker.controller)
            setWaiting(next);
        });
      });
    };
    // A browser that blocks site data refuses the worker; the app then runs without offline support.
    void navigator.serviceWorker
      .register("/sw.js")
      .then(onRegistered, () => undefined);
  }, []);

  const userId = session.data?.user.id;
  const signedOut = !session.isPending && !session.error && !session.data;
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (userId) void postToWorker({ type: "user", userId });
    else if (signedOut && navigator.onLine) void clearOfflineData();
  }, [userId, signedOut]);

  // Cache this page's assets and HTML so a reload works offline. The page may have loaded before
  // the worker controlled it, so its requests were not seen.
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      !userId ||
      !("serviceWorker" in navigator)
    )
      return;
    const timer = setTimeout(() => {
      if (!navigator.onLine) return;
      void navigator.serviceWorker.ready.then(async reg => {
        // On the very first visit the worker takes control a moment after it activates.
        for (let i = 0; i < 20 && !navigator.serviceWorker.controller; i++)
          await new Promise(r => setTimeout(r, 250));
        const entries = performance.getEntriesByType(
          "resource",
        ) as PerformanceResourceTiming[];
        // API reads made before the worker controlled the page were not saved; repeat them now.
        const apiReads = new Set(
          entries
            .filter(
              e =>
                e.initiatorType === "fetch" &&
                new URL(e.name).pathname.startsWith("/api/v1/"),
            )
            .map(e => e.name),
        );
        for (const url of [...apiReads].slice(0, 30))
          void fetch(url).catch(() => undefined);
        const assets = performance
          .getEntriesByType("resource")
          .map(e => e.name)
          .filter(n => n.includes("/_next/static/"));
        reg.active?.postMessage({ type: "user", userId });
        reg.active?.postMessage({ type: "warm", urls: assets });
        reg.active?.postMessage({
          type: "warm",
          urls: [location.pathname + location.search],
          page: true,
        });
      });
    }, 1500);
    return () => clearTimeout(timer);
  }, [pathname, userId]);

  if (!waiting) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-3 bg-primary p-2 text-sm text-primary-foreground"
    >
      Update available
      <Button
        size="sm"
        variant="outline"
        className="text-foreground"
        onClick={() => waiting.postMessage({ type: "skip-waiting" })}
      >
        Reload
      </Button>
    </div>
  );
}
