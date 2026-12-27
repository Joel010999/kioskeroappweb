export const weeklyReplenishmentStatuses = [
  "SUGGESTION_AVAILABLE",
  "NO_SUGGESTION",
  "INSUFFICIENT_HISTORY",
  "NEGATIVE_STOCK",
  "IRREGULAR_DEMAND",
  "NO_DEMAND",
] as const;

export type WeeklyReplenishmentStatus = (typeof weeklyReplenishmentStatuses)[number];
export type DepotStockState = "DEPOT_STOCK_POSITIVE" | "DEPOT_STOCK_ZERO" | "DEPOT_STOCK_NEGATIVE" | "DEPOT_NO_ROW";

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

export function completeWeekRange(planningDate: string, weeks: number) {
  const date = new Date(`${planningDate}T00:00:00.000Z`);
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset - weeks * 7);
  const from = date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() + weeks * 7);
  return { from, toExclusive: date.toISOString().slice(0, 10) };
}

export function depotStockState(stock: number | null): DepotStockState {
  if (stock === null) return "DEPOT_NO_ROW";
  if (stock < 0) return "DEPOT_STOCK_NEGATIVE";
  if (stock === 0) return "DEPOT_STOCK_ZERO";
  return "DEPOT_STOCK_POSITIVE";
}

export const REPLENISHMENT_COVERAGE_DAYS = 20;
export const DAYS_IN_WEEK = 7;
export const PLANNING_TIMEZONE = "America/Argentina/Buenos_Aires";

/**
 * Calcula la fecha de planificación semanal (YYYY-MM-DD) correspondiente al próximo sábado
 * según el calendario de Argentina (America/Argentina/Buenos_Aires).
 *
 * Regla consistente entre Web, Excel y Bot de WhatsApp:
 * - Si hoy es sábado en Argentina, corresponde ese mismo sábado (+0 días).
 * - Domingo -> +6 días; Lunes -> +5; ... Viernes -> +1.
 */
export function getNextPlanningSaturday(
  referenceDate: Date = new Date(),
  timeZone: string = PLANNING_TIMEZONE,
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(referenceDate);

  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);

  const localCalendarUtc = new Date(Date.UTC(year, month - 1, day));
  const daysUntilSaturday = (6 - localCalendarUtc.getUTCDay() + 7) % 7;
  localCalendarUtc.setUTCDate(localCalendarUtc.getUTCDate() + daysUntilSaturday);
  return localCalendarUtc.toISOString().slice(0, 10);
}

export type PlanningWindowInfo = {
  planningDate: string;
  windowEnd: string;
  coverageDays: number;
  isPlanningDay: boolean;
};

export function describePlanningWindow(
  planningDate: string,
  referenceDate: Date,
  coverageDays: number = REPLENISHMENT_COVERAGE_DAYS,
  timeZone: string = PLANNING_TIMEZONE,
): PlanningWindowInfo {
  const end = new Date(`${planningDate}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + coverageDays - 1);
  const windowEnd = end.toISOString().slice(0, 10);
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(referenceDate);
  return { planningDate, windowEnd, coverageDays, isPlanningDay: localDate === planningDate };
}

export function calculateTargetStock(
  weeklyDemand: number,
  coverageDays: number = REPLENISHMENT_COVERAGE_DAYS,
): number {
  return (weeklyDemand * coverageDays) / DAYS_IN_WEEK;
}

export function isIrregularWeeklyDemand(medianDemand: number, maxDemand: number): boolean {
  return maxDemand - medianDemand >= 20 && (medianDemand === 0 ? maxDemand >= 20 : maxDemand >= medianDemand * 3);
}

export type WindowDemandMetrics = {
  activeWeeks: number;
  weeklyDemand: number;
  weeklyAverage: number;
  weeklyMax: number;
  weeklyMin: number;
};

/**
 * Selecciona la tupla completa de métricas de la ventana ganadora (actual vs interanual YoY)
 * para garantizar coherencia entre weeklyDemand, activeWeeks, weeklyAverage, weeklyMax y weeklyMin.
 * En caso de empate, se prioriza la ventana actual.
 */
export function selectWinningDemandWindow(
  current: WindowDemandMetrics,
  yoy: WindowDemandMetrics | null | undefined,
): WindowDemandMetrics & { source: "CURRENT" | "YOY" } {
  if (yoy && yoy.weeklyDemand > current.weeklyDemand) {
    return { ...yoy, source: "YOY" };
  }
  return { ...current, source: "CURRENT" };
}

export function weeklyDecision(input: {
  currentStock: number;
  activeWeeks: number;
  medianDemand: number;
  maxDemand: number;
  coverageDays?: number;
  isDiscrete?: boolean;
  baseStock?: number | null;
  pendingOrderQuantity?: number;
  seasonalWeekly?: number | null;
}) {
  const coverageDays = input.coverageDays ?? REPLENISHMENT_COVERAGE_DAYS;
  const demandTarget = calculateTargetStock(input.medianDemand, coverageDays);

  if (input.currentStock < 0) return { status: "NEGATIVE_STOCK" as const, targetStock: null, suggestedQuantity: null };

  // El stock disponible es el stock real de la sucursal (mínimo 0).
  // QA-049: los pedidos internos pendientes (confirmados, en preparación o despachados,
  // todavía no recibidos por la sucursal) descuentan de la cantidad sugerida —
  // "si ya pedí 50 y vienen en camino, no me las sugieras de nuevo".
  const available = Math.max(0, input.currentStock);
  const pending = Math.max(0, input.pendingOrderQuantity ?? 0);
  const hasBaseStock = input.baseStock !== undefined && input.baseStock !== null;
  const normalizedBase = hasBaseStock ? Math.max(0, input.baseStock as number) : null;

  // QA-008: una previsión estacional positiva (ventas del año pasado en las semanas que
  // vienen) es evidencia de demanda aunque las semanas recientes retrospectivas hayan
  // sido flojas o nulas — es el caso típico de inicio de temporada (Pan Dulce, Sidra).
  const hasSeasonalEvidence = (input.seasonalWeekly ?? 0) > 0;

  if (normalizedBase !== null) {
    if (input.activeWeeks === 0 && normalizedBase === 0 && !hasSeasonalEvidence) {
      return { status: "NO_DEMAND" as const, targetStock: 0, suggestedQuantity: 0 };
    }

    const irregular = input.activeWeeks >= 3 && isIrregularWeeklyDemand(input.medianDemand, input.maxDemand);
    if (irregular && available >= normalizedBase) {
      return { status: "IRREGULAR_DEMAND" as const, targetStock: Math.max(demandTarget, normalizedBase), suggestedQuantity: null };
    }

    const trustedDemandTarget = (input.activeWeeks >= 3 || hasSeasonalEvidence) && !irregular ? demandTarget : 0;
    const targetStock = Math.max(trustedDemandTarget, normalizedBase);
    const rawSuggested = Math.max(0, targetStock - available - pending);
    const suggestedQuantity = input.isDiscrete ? Math.ceil(rawSuggested) : rawSuggested;
    return {
      status: suggestedQuantity > 0 ? ("SUGGESTION_AVAILABLE" as const) : ("NO_SUGGESTION" as const),
      targetStock,
      suggestedQuantity,
    };
  }

  if (input.activeWeeks === 0 && !hasSeasonalEvidence) return { status: "NO_DEMAND" as const, targetStock: 0, suggestedQuantity: 0 };
  if (input.activeWeeks < 3 && !hasSeasonalEvidence) return { status: "INSUFFICIENT_HISTORY" as const, targetStock: null, suggestedQuantity: null };
  if (input.activeWeeks >= 3 && isIrregularWeeklyDemand(input.medianDemand, input.maxDemand)) return { status: "IRREGULAR_DEMAND" as const, targetStock: demandTarget, suggestedQuantity: null };

  const rawSuggested = Math.max(0, demandTarget - available - pending);
  const suggestedQuantity = input.isDiscrete ? Math.ceil(rawSuggested) : rawSuggested;
  return { status: suggestedQuantity > 0 ? "SUGGESTION_AVAILABLE" as const : "NO_SUGGESTION" as const, targetStock: demandTarget, suggestedQuantity };
}
