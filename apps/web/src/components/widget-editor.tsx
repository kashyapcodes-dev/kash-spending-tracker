"use client";

import { useEffect, useState } from "react";
import {
  GROUP_BYS,
  MEASURES,
  widgetSpecSchema,
  type WidgetSpec,
} from "@kash/contract";
import { WidgetView } from "@kash/ui/widgets";
import { Button } from "@/components/ui/button";
import { ErrorText, Field, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { todayLocal } from "@/lib/format";
import type { QuerySlot } from "@kash/contract";

const TOGGLES = ["showCompare", "showPerDay", "stacked", "showLegend"] as const;

/** Edit one widget: a form generated from the spec, a live preview, and an Advanced JSON tab. */
export function WidgetEditor({
  budgetId,
  currency,
  initial,
  onSave,
  onCancel,
}: {
  budgetId: string;
  currency: string;
  initial: WidgetSpec;
  onSave: (spec: WidgetSpec) => void;
  onCancel: () => void;
}) {
  const [spec, setSpec] = useState<WidgetSpec>(initial);
  const [tab, setTab] = useState<"form" | "json">("form");
  const [json, setJson] = useState(JSON.stringify(initial, null, 2));
  const [issues, setIssues] = useState<string[]>([]);
  const [slot, setSlot] = useState<QuerySlot>();

  const parsed = widgetSpecSchema.safeParse(spec);

  // Live preview: run the (valid) spec through the batch endpoint.
  useEffect(() => {
    if (!parsed.success) return;
    let live = true;
    api
      .queryWidgets({
        params: { budgetId },
        body: {
          queries: [parsed.data.query],
          dateRange: { preset: "this_month" },
          today: todayLocal(),
        },
      })
      .then(
        r => live && setSlot(r.results[0]),
        e => live && setSlot({ error: { message: String(e) } }),
      );
    return () => {
      live = false;
    };
  }, [JSON.stringify(spec)]);

  const tx = spec.query.source === "transactions" ? spec.query : undefined;
  const patch = (p: Record<string, unknown>) =>
    setSpec(s => ({ ...s, ...p }) as WidgetSpec);
  const patchQuery = (p: Record<string, unknown>) =>
    setSpec(s => ({ ...s, query: { ...s.query, ...p } }) as WidgetSpec);

  const applyJson = async () => {
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch {
      setIssues(["Not valid JSON"]);
      return;
    }
    const r = await api.validateWidget({
      params: { budgetId },
      body: { spec: value },
    });
    if (!r.valid) {
      setIssues(r.issues.map(i => `${i.path.join(".")}: ${i.message}`));
      return;
    }
    setIssues([]);
    setSpec(widgetSpecSchema.parse(value));
    setTab("form");
  };

  return (
    <div
      role="dialog"
      aria-label="Edit widget"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div className="flex max-h-full w-full max-w-3xl flex-col gap-3 overflow-auto rounded-lg border border-border bg-background p-4">
        <div className="flex gap-2">
          <Button
            type="button"
            variant={tab === "form" ? "default" : "outline"}
            onClick={() => setTab("form")}
          >
            Settings
          </Button>
          <Button
            type="button"
            variant={tab === "json" ? "default" : "outline"}
            onClick={() => {
              setJson(JSON.stringify(spec, null, 2));
              setTab("json");
            }}
          >
            Advanced
          </Button>
        </div>
        {tab === "form" ? (
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Title">
              <Input
                value={spec.title}
                onChange={e => patch({ title: e.target.value })}
              />
            </Field>
            {tx ? (
              <>
                <Field label="Type">
                  <Select
                    value={tx.filters.type ?? ""}
                    onChange={e =>
                      patchQuery({
                        filters: {
                          ...tx.filters,
                          type: e.target.value || undefined,
                        },
                      })
                    }
                  >
                    <option value="">Any</option>
                    <option value="expense">Expense</option>
                    <option value="income">Income</option>
                  </Select>
                </Field>
                <Field label="Group by">
                  <Select
                    value={tx.groupBy}
                    onChange={e => patchQuery({ groupBy: e.target.value })}
                  >
                    {GROUP_BYS.map(g => (
                      <option key={g}>{g}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Measure">
                  <Select
                    value={tx.measure}
                    onChange={e => patchQuery({ measure: e.target.value })}
                  >
                    {MEASURES.map(m => (
                      <option key={m}>{m}</option>
                    ))}
                  </Select>
                </Field>
              </>
            ) : null}
            <Field label="Max items">
              <Input
                type="number"
                min={1}
                max={50}
                value={spec.display.maxItems ?? ""}
                onChange={e =>
                  patch({
                    display: {
                      ...spec.display,
                      maxItems: e.target.value
                        ? Number(e.target.value)
                        : undefined,
                    },
                  })
                }
              />
            </Field>
            <div className="flex flex-wrap gap-3 text-sm md:col-span-2">
              {TOGGLES.map(k => (
                <label key={k} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={spec.display[k] ?? false}
                    onChange={e =>
                      patch({
                        display: { ...spec.display, [k]: e.target.checked },
                      })
                    }
                  />
                  {k}
                </label>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <textarea
              aria-label="Widget JSON"
              className="h-64 w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
              value={json}
              onChange={e => setJson(e.target.value)}
            />
            {issues.map(i => (
              <ErrorText key={i}>{i}</ErrorText>
            ))}
            <Button type="button" onClick={() => void applyJson()}>
              Validate and apply
            </Button>
          </div>
        )}
        {!parsed.success ? (
          <ErrorText>
            {parsed.error.issues
              .map(i => `${i.path.join(".")}: ${i.message}`)
              .join("; ")}
          </ErrorText>
        ) : (
          <div className="h-56 shrink-0" aria-label="Preview">
            <WidgetView spec={parsed.data} slot={slot} currency={currency} />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!parsed.success}
            onClick={() => parsed.success && onSave(parsed.data)}
          >
            Save widget
          </Button>
        </div>
      </div>
    </div>
  );
}
