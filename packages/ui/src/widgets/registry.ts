import type { ComponentType } from "react";
import {
  WIDGET_LABELS,
  WIDGET_TYPES,
  defaultSpecs,
  widgetSpecSchema,
  type WidgetSpec,
  type WidgetSpecInput,
  type WidgetType,
} from "@kash/contract";
import {
  BarRenderer,
  BudgetVsActualRenderer,
  LineRenderer,
  PieRenderer,
  StatRenderer,
  TableRenderer,
  type RendererProps,
} from "./renderers";

export interface WidgetTypeEntry {
  label: string;
  specSchema: typeof widgetSpecSchema;
  defaultSpec: WidgetSpecInput;
  Renderer: ComponentType<RendererProps>;
  minSize: { w: number; h: number };
  defaultSize: { w: number; h: number };
}

const entry = (
  type: WidgetType,
  Renderer: ComponentType<RendererProps>,
  minSize: { w: number; h: number },
  defaultSize: { w: number; h: number },
): WidgetTypeEntry => ({
  label: WIDGET_LABELS[type],
  specSchema: widgetSpecSchema,
  defaultSpec: defaultSpecs[type],
  Renderer,
  minSize,
  defaultSize,
});

/** Adding a widget type is one entry here plus its renderer. */
export const widgetRegistry: Record<WidgetType, WidgetTypeEntry> = {
  stat: entry("stat", StatRenderer, { w: 2, h: 2 }, { w: 3, h: 2 }),
  pie: entry("pie", PieRenderer, { w: 3, h: 3 }, { w: 6, h: 4 }),
  bar: entry("bar", BarRenderer, { w: 3, h: 3 }, { w: 6, h: 4 }),
  line: entry("line", LineRenderer, { w: 4, h: 3 }, { w: 12, h: 4 }),
  table: entry("table", TableRenderer, { w: 3, h: 3 }, { w: 6, h: 4 }),
  "budget-vs-actual": entry(
    "budget-vs-actual",
    BudgetVsActualRenderer,
    { w: 4, h: 3 },
    { w: 12, h: 5 },
  ),
};

export { WIDGET_TYPES };
export type { WidgetSpec };
