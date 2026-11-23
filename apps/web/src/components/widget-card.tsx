"use client";

import { useState } from "react";
import {
  widgetSpecSchema,
  querySlotSchema,
  type QuerySlot,
} from "@kash/contract";
import { WidgetView } from "@kash/ui/widgets";
import { ApiError } from "@kash/api-client";
import { Button } from "@/components/ui/button";
import { Card, ErrorText, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { useLoad } from "@/components/use-budget";

/** A widget the agent built: the rendered preview, "Add to dashboard" and the JSON spec. */
export function WidgetCard({
  budgetId,
  spec,
  preview,
  currency,
}: {
  budgetId: string;
  spec: unknown;
  preview: unknown;
  currency: string;
}) {
  const parsed = widgetSpecSchema.safeParse(spec);
  const slot: QuerySlot | undefined = (() => {
    const r = querySlotSchema.safeParse(preview);
    return r.success ? r.data : undefined;
  })();
  const boards = useLoad(
    () => api.listDashboards({ params: { budgetId } }),
    [budgetId],
  );
  const [target, setTarget] = useState<string>();
  const [showSpec, setShowSpec] = useState(false);
  const [state, setState] = useState<"idle" | "adding" | "added">("idle");
  const [error, setError] = useState<string>();
  if (!parsed.success) return null;
  const items = boards.data?.items ?? [];
  const chosen = target ?? items.find(d => d.isDefault)?.id ?? items[0]?.id;

  async function add() {
    if (!parsed.success || !chosen) return;
    setState("adding");
    setError(undefined);
    try {
      // Re-read so the update is made against the latest version of the dashboard.
      const d = await api.getDashboard({
        params: { budgetId, dashboardId: chosen },
      });
      const y = d.doc.widgets.reduce(
        (m, w) => Math.max(m, w.layout.y + w.layout.h),
        0,
      );
      await api.replaceDashboard({
        params: { budgetId, dashboardId: chosen },
        body: {
          name: d.name,
          isDefault: d.isDefault,
          updatedAt: d.updatedAt,
          doc: {
            ...d.doc,
            widgets: [
              ...d.doc.widgets,
              {
                id: crypto.randomUUID(),
                layout: { x: 0, y, w: 6, h: 4 },
                spec: parsed.data,
              },
            ],
          },
        },
      });
      setState("added");
    } catch (e) {
      setState("idle");
      setError(
        e instanceof ApiError && e.status === 409
          ? "The dashboard changed. Try again."
          : e instanceof Error
            ? e.message
            : "Could not add the widget",
      );
    }
  }

  return (
    <Card data-testid="widget-card" className="flex flex-col gap-2">
      <div className="h-56">
        <WidgetView spec={parsed.data} slot={slot} currency={currency} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {items.length > 1 ? (
          <Select
            aria-label="Dashboard"
            className="w-44"
            value={chosen ?? ""}
            onChange={e => setTarget(e.target.value)}
          >
            {items.map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        ) : null}
        <Button
          size="sm"
          disabled={state !== "idle" || !chosen}
          onClick={() => void add()}
        >
          {state === "added" ? "Added" : "Add to dashboard"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setShowSpec(s => !s)}>
          {showSpec ? "Hide spec" : "Show spec"}
        </Button>
      </div>
      {showSpec ? (
        <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-xs">
          {JSON.stringify(parsed.data, null, 2)}
        </pre>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
