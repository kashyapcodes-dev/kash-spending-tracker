import type { QuerySlot, WidgetSpec } from "@kash/contract";
import { widgetRegistry } from "./registry";

export interface WidgetViewProps {
  spec: WidgetSpec;
  /** `undefined` while loading. */
  slot: QuerySlot | undefined;
  currency: string;
}

const isEmpty = (
  spec: WidgetSpec,
  slot: Extract<QuerySlot, { series: unknown }>,
) =>
  spec.type === "stat"
    ? false
    : (slot.rows ? slot.rows.length : slot.series.length) === 0 ||
      (spec.type !== "table" &&
        spec.type !== "budget-vs-actual" &&
        slot.series.every(s => s.value === 0));

/**
 * One widget: title, then a loading skeleton, an inline error card, an empty state or the
 * renderer. Titles are React text children, so markup in a title is shown, never executed.
 */
export function WidgetView({ spec, slot, currency }: WidgetViewProps) {
  const { Renderer } = widgetRegistry[spec.type];
  let body;
  if (!slot)
    body = (
      <div
        className="h-full animate-pulse rounded bg-muted"
        aria-label="Loading"
        role="status"
      />
    );
  else if ("error" in slot)
    body = (
      <div
        role="alert"
        className="rounded border border-danger-border bg-danger-soft p-2 text-sm text-danger"
      >
        {slot.error.message}
      </div>
    );
  else if (isEmpty(spec, slot))
    body = (
      <p className="text-sm text-muted-foreground">No data in this range</p>
    );
  else body = <Renderer spec={spec} result={slot} currency={currency} />;
  return (
    <section className="flex h-full min-h-0 flex-col gap-2 overflow-hidden rounded-lg border border-border bg-background p-3">
      <h3 className="truncate text-sm font-medium text-muted-foreground">
        {spec.title}
      </h3>
      <div className="flex min-h-0 flex-1 flex-col">{body}</div>
    </section>
  );
}

/** Shown in place of a widget whose stored spec no longer validates. */
export function InvalidWidget({ message }: { message: string }) {
  return (
    <section
      role="alert"
      className="h-full rounded-lg border border-danger-border bg-danger-soft p-3 text-sm text-danger"
    >
      This widget&apos;s spec is not valid: {message}
    </section>
  );
}
