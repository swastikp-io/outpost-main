export const PROJECT_STATUSES = ["planned", "active", "paused", "completed", "cancelled"] as const;

export function formatMetricValue(value: number, unit: string): string {
  if (unit === "ratio") {
    const pct = value * 100;
    return `${pct % 1 === 0 ? String(pct) : pct.toFixed(1)}%`;
  }
  if (unit === "ratio_usd") {
    return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}x`;
  }
  if (unit.startsWith("usd")) {
    return `$${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  }
  return value.toLocaleString(undefined, { maximumFractionDigits: 4 });
}
