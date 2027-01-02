import { useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  LEDGER_RESULT_LABEL,
  ledgerResult,
  mergeTail,
  type LedgerResult,
  type QueryResult,
  type WidgetSpec,
} from "@kash/contract";

const RESULT_TONE: Record<LedgerResult, string> = {
  surplus: "text-success",
  deficit: "text-danger",
  even: "text-muted-foreground",
};
import { COLORS, daysInRange, formatValue } from "./format";

export interface RendererProps {
  spec: WidgetSpec;
  result: QueryResult;
  currency: string;
}

const money = (p: RendererProps) => (v: number) =>
  formatValue(v, p.result.unit, p.currency, p.spec.display.format);

/** A chart plus a "view as table" switch, so every chart has a text alternative. */
function Chartable({
  p,
  chart,
  series,
}: {
  p: RendererProps;
  chart: ReactNode;
  series: QueryResult["series"];
}) {
  const [asTable, setAsTable] = useState(false);
  const fmt = money(p);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <button
        type="button"
        className="self-end text-xs text-muted-foreground underline"
        onClick={() => setAsTable(v => !v)}
      >
        {asTable ? "View as chart" : "View as table"}
      </button>
      {asTable ? (
        <table
          className="w-full text-sm"
          aria-label={`${p.spec.title} (table)`}
        >
          <tbody>
            {series.map(s => (
              <tr key={s.key} className="border-t border-border">
                <td className="py-1">{s.label}</td>
                <td className="text-right">{fmt(s.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div
          role="img"
          aria-label={p.spec.title}
          className="relative min-h-0 flex-1"
        >
          <div className="absolute inset-0">{chart}</div>
        </div>
      )}
    </div>
  );
}

export function StatRenderer(p: RendererProps) {
  const fmt = money(p);
  const value = p.result.series[0]?.value ?? 0;
  const before = p.result.compare?.[0]?.value;
  const delta = before === undefined ? undefined : value - before;
  const days = daysInRange(p.result.range);
  // M10: a net figure reads as a surplus or a deficit (the shared ledger rule), with colour.
  const result =
    p.spec.query.source === "transactions" && p.spec.query.measure === "net"
      ? ledgerResult(value)
      : null;
  return (
    <div className="flex h-full flex-col justify-center">
      <div
        className={`text-3xl font-semibold ${result ? RESULT_TONE[result] : ""}`}
        data-testid={`stat-${p.spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
      >
        {fmt(value)}
      </div>
      {result ? (
        <div
          className={`text-sm font-medium ${RESULT_TONE[result]}`}
          data-testid="stat-result"
        >
          {LEDGER_RESULT_LABEL[result]}
        </div>
      ) : null}
      {p.spec.display.showPerDay && p.result.unit === "cents" ? (
        <div className="text-xs text-muted-foreground">
          {fmt(Math.round(value / days))} per day
        </div>
      ) : null}
      {p.spec.display.showCompare && delta !== undefined ? (
        <div className="text-xs text-muted-foreground">
          {delta >= 0 ? "+" : "-"}
          {fmt(Math.abs(delta))} vs previous period
        </div>
      ) : null}
    </div>
  );
}

export function PieRenderer(p: RendererProps) {
  const series = mergeTail(p.result.series, p.spec.display.maxItems);
  // Refunds can leave a total at or below zero: no slice for it, but the table lists it.
  const slices = series.filter(s => s.value > 0);
  const fmt = money(p);
  return (
    <Chartable
      p={p}
      series={series}
      chart={
        slices.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing to chart: no total is above zero.
          </p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={slices}
                dataKey="value"
                nameKey="label"
                outerRadius="80%"
              >
                {slices.map((s, i) => (
                  <Cell key={s.key} fill={COLORS[i % COLORS.length]} />
                ))}
              </Pie>
              <Tooltip formatter={v => fmt(Number(v))} />
              {p.spec.display.showLegend ? <Legend /> : null}
            </PieChart>
          </ResponsiveContainer>
        )
      }
    />
  );
}

export function BarRenderer(p: RendererProps) {
  const series = mergeTail(p.result.series, p.spec.display.maxItems);
  const fmt = money(p);
  const showCompare = p.spec.display.showCompare && p.result.compare;
  const data = series.map(s => ({
    label: s.label,
    value: s.value,
    before: p.result.compare?.find(c => c.key === s.key)?.value ?? 0,
  }));
  const horizontal = p.spec.display.orientation === "horizontal";
  return (
    <Chartable
      p={p}
      series={series}
      chart={
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout={horizontal ? "vertical" : "horizontal"}>
            <CartesianGrid strokeDasharray="3 3" />
            {horizontal ? (
              <>
                <XAxis type="number" tickFormatter={fmt} />
                <YAxis type="category" dataKey="label" width={90} />
              </>
            ) : (
              <>
                <XAxis dataKey="label" />
                <YAxis tickFormatter={fmt} width={70} />
              </>
            )}
            <Tooltip formatter={v => fmt(Number(v))} />
            <Bar
              dataKey="value"
              name="This period"
              fill={COLORS[0]}
              stackId={p.spec.display.stacked ? "a" : undefined}
            />
            {showCompare ? (
              <Bar dataKey="before" name="Previous period" fill={COLORS[5]} />
            ) : null}
            {showCompare || p.spec.display.showLegend ? <Legend /> : null}
          </BarChart>
        </ResponsiveContainer>
      }
    />
  );
}

export function LineRenderer(p: RendererProps) {
  const fmt = money(p);
  const showCompare = p.spec.display.showCompare && p.result.compare;
  const data = p.result.series.map((s, i) => ({
    label: s.label,
    value: s.value,
    before: p.result.compare?.[i]?.value,
  }));
  return (
    <Chartable
      p={p}
      series={p.result.series}
      chart={
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="label" minTickGap={24} />
            <YAxis tickFormatter={fmt} width={70} />
            <Tooltip formatter={v => fmt(Number(v))} />
            <Line
              type="monotone"
              dataKey="value"
              name="This period"
              stroke={COLORS[0]}
              dot={false}
            />
            {showCompare ? (
              <Line
                type="monotone"
                dataKey="before"
                name="Previous period"
                stroke={COLORS[5]}
                dot={false}
              />
            ) : null}
            {showCompare || p.spec.display.showLegend ? <Legend /> : null}
          </LineChart>
        </ResponsiveContainer>
      }
    />
  );
}

export function TableRenderer(p: RendererProps) {
  const fmt = money(p);
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-sm" aria-label={p.spec.title}>
        <tbody>
          {p.result.rows
            ? p.result.rows.map(r => (
                <tr key={r.id} className="border-t border-border">
                  <td className="py-1 pr-2 whitespace-nowrap">{r.date}</td>
                  <td className="pr-2">{r.name}</td>
                  <td className="pr-2 text-muted-foreground">
                    {r.category ?? ""}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    {formatValue(
                      r.type === "refund" ? -r.amountCents : r.amountCents,
                      "cents",
                      p.currency,
                    )}
                  </td>
                </tr>
              ))
            : mergeTail(p.result.series, p.spec.display.maxItems).map(s => (
                <tr key={s.key} className="border-t border-border">
                  <td className="py-1">{s.label}</td>
                  <td className="text-right">{fmt(s.value)}</td>
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  );
}

export function BudgetVsActualRenderer(p: RendererProps) {
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-sm" aria-label={p.spec.title}>
        <thead>
          <tr className="text-left text-muted-foreground">
            <th>Category</th>
            <th className="text-right">Target</th>
            <th className="text-right">Actual</th>
            <th className="text-right">Remaining</th>
          </tr>
        </thead>
        <tbody>
          {p.result.series.map(s => {
            const over = s.remaining !== undefined && s.remaining < 0;
            const pct = s.target
              ? Math.max(
                  0,
                  Math.min(100, Math.round((s.value / s.target) * 100)),
                )
              : 0;
            return (
              <tr key={s.key} className="border-t border-border align-top">
                <td className="py-1">
                  {s.label}
                  {s.target ? (
                    <div className="h-1 w-full rounded bg-muted" aria-hidden>
                      <div
                        className={`h-1 rounded ${over ? "bg-danger" : "bg-success"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  ) : null}
                </td>
                <td className="text-right">
                  {s.target === undefined
                    ? "No target"
                    : formatValue(s.target, "cents", p.currency)}
                </td>
                <td className="text-right">
                  {formatValue(s.value, "cents", p.currency)}
                </td>
                <td className={`text-right ${over ? "text-danger" : ""}`}>
                  {s.remaining === undefined
                    ? ""
                    : formatValue(s.remaining, "cents", p.currency)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
