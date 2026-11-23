import type { QueryResult } from "./widgets";

/**
 * Keep the `maxItems` largest groups and merge the rest into "Other". Pure and shared by the
 * renderers; the query endpoint knows nothing about display options.
 */
export function mergeTail(
  series: QueryResult["series"],
  maxItems: number | undefined,
): QueryResult["series"] {
  if (!maxItems || series.length <= maxItems) return series;
  const sorted = [...series].sort((a, b) => b.value - a.value);
  const head = sorted.slice(0, maxItems - 1);
  const tail = sorted.slice(maxItems - 1);
  return [
    ...head,
    {
      key: "other",
      label: "Other",
      value: tail.reduce((s, p) => s + p.value, 0),
    },
  ];
}
