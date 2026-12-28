import type { WeeklyReplenishmentItem } from "./weekly-replenishment";
import { REPLENISHMENT_COVERAGE_DAYS, type PlanningWindowInfo } from "./weekly-replenishment-rules";

/**
 * Motor de explicación de sugerencias de reposición.
 * Genera una explicación en español rioplatense usando exclusivamente los números
 * reales del cálculo (demanda, estacionalidad, tendencia, stock), sin IA.
 * Diseñado para el bot de WhatsApp y eventualmente la pantalla de reposición.
 */

export type SuggestionExplanation = {
  /** explicación en texto listo para mandar por WhatsApp */
  text: string;
  /** datos estructurados para que una IA (o la UI) los reformulee sin inventar números */
  facts: {
    status: WeeklyReplenishmentItem["status"];
    suggestedQuantity: number | null;
    weeklyDemand: number;
    windowWeeklyMedian: number | null;
    seasonalWeekly: number | null;
    trendFactor: number | null;
    targetStock: number | null;
    stockCurrent: number;
    stockDepot: number | null;
    baseStock: number | null;
    packageUnits: number | null;
    activeWeeks: number;
    coverageDays: number;
    planning?: PlanningWindowInfo;
    /** unidades ya pedidas que vienen en camino (QA-049: descuentan de la sugerencia) */
    pendingOrderQuantity?: number;
    /** promedio semanal de los últimos 2 años completos (respaldo cuando no hubo venta reciente) */
    historyWeekly104?: number | null;
    /** true cuando la demanda sale del historial de 104 semanas y no de la mezcla M3 */
    usesTwoYearHistory?: boolean;
  };
};

const COVERAGE_DAYS = REPLENISHMENT_COVERAGE_DAYS;

function fmt(n: number): string {
  // números redondos sin decimales; con decimales, uno solo y coma argentina
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(1).replace(".", ",");
}

function roundDemand(n: number): number {
  return Math.round(n * 10) / 10;
}

export function formatQuantityWithPackage(quantity: number, packageUnits?: number | null): string {
  if (!packageUnits || packageUnits <= 1) return fmt(quantity);
  const packs = Math.round((quantity / packageUnits) * 10) / 10;
  const packageLabel = Math.abs(packs - 1) < 0.0001 ? "bulto" : "bultos";
  return `${fmt(quantity)} unidades (≈${fmt(packs)} ${packageLabel} de ${fmt(packageUnits)})`;
}

/** ¿La tendencia es lo suficientemente distinta de 1 como para mencionarla? */
function trendIsRelevant(trend: number | null): trend is number {
  return trend !== null && (trend <= 0.85 || trend >= 1.15);
}

function formatPlanningDay(isoDate: string): string {
  return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}`;
}

const esArWeekday = new Intl.DateTimeFormat("es-AR", { weekday: "long", timeZone: "UTC" });

export function planningWeekdayName(isoDate: string): string {
  return esArWeekday.format(new Date(`${isoDate}T12:00:00Z`)).toLowerCase();
}

function planningNote(planning?: PlanningWindowInfo): string {
  if (!planning) return "";
  const day = formatPlanningDay(planning.planningDate);
  const weekday = planningWeekdayName(planning.planningDate);
  const lines = [
    `📅 Cálculo para el pedido del ${weekday} ${day}, que cubre del ${day} al ${formatPlanningDay(planning.windowEnd)} (${planning.coverageDays} días).`,
  ];
  if (!planning.isPlanningDay) {
    lines.push(
      `⚠️ Hoy no es ${weekday}: comparo tu stock de hoy contra esos ${planning.coverageDays} días y no descuento lo que se venda hasta el ${weekday}, así que la sugerencia puede quedar corta.`,
    );
  }
  return `\n\n${lines.join("\n")}`;
}

export function explainReplenishmentItem(
  item: Pick<
    WeeklyReplenishmentItem,
    | "status"
    | "suggested_quantity"
    | "weekly_demand"
    | "weekly_demand_window"
    | "seasonal_weekly"
    | "trend_factor"
    | "target_stock"
    | "stock_current"
    | "stock_depot"
    | "base_stock"
    | "package_units"
    | "active_weeks"
    | "weekly_average"
    | "description"
    | "pending_order_quantity"
    | "history_weekly_104"
    | "uses_two_year_history"
  >,
  planning?: PlanningWindowInfo,
): SuggestionExplanation {
  const weeklyDemand = roundDemand(item.weekly_demand ?? 0);
  const windowMedian = item.weekly_demand_window != null ? roundDemand(item.weekly_demand_window) : null;
  const seasonal = item.seasonal_weekly != null ? roundDemand(item.seasonal_weekly) : null;
  const trend = item.trend_factor != null ? Math.round(item.trend_factor * 100) / 100 : null;
  // QA-049: lo que ya viene en camino (pedidos confirmados, en preparación o despachados)
  // descuenta de la sugerencia — la explicación lo menciona para que el número cierre.
  const pendingInTransit = Math.max(0, item.pending_order_quantity ?? 0);
  const usesTwoYearHistory = item.uses_two_year_history === true;
  const historyWeekly104 = item.history_weekly_104 != null ? roundDemand(item.history_weekly_104) : null;
  const facts: SuggestionExplanation["facts"] = {
    status: item.status,
    suggestedQuantity: item.suggested_quantity,
    weeklyDemand,
    windowWeeklyMedian: windowMedian,
    seasonalWeekly: seasonal,
    trendFactor: trend,
    targetStock: item.target_stock,
    stockCurrent: item.stock_current,
    stockDepot: item.stock_depot,
    baseStock: item.base_stock ?? null,
    packageUnits: item.package_units ?? null,
    activeWeeks: item.active_weeks,
    coverageDays: COVERAGE_DAYS,
    planning,
    pendingOrderQuantity: pendingInTransit,
    historyWeekly104,
    usesTwoYearHistory,
  };

  const parts: string[] = [];

  if (item.status === "NEGATIVE_STOCK") {
    parts.push(
      `No te puedo sugerir nada porque el stock figura en negativo (${fmt(item.stock_current)}). ` +
        `Eso casi siempre es un problema de carga en Alegón: se vendió sin haber ingresado la mercadería. ` +
        `Hasta que no se corrija el saldo, cualquier número que te dé sería mentira.`,
    );
    return { text: parts.join(" ") + planningNote(planning), facts };
  }

  if (item.status === "NO_DEMAND") {
    parts.push(
      `No vendió nada en las últimas 6 semanas y tampoco vendió en esta época el año pasado, así que no sugiero reponer.`,
    );
    if ((item.base_stock ?? 0) > 0) {
      parts.push(`Ojo: tiene stock base ${fmt(item.base_stock!)} cargado, pero con demanda cero queda en revisión.`);
    }
    return { text: parts.join(" ") + planningNote(planning), facts };
  }

  if (item.status === "INSUFFICIENT_HISTORY") {
    parts.push(
      `Vendió solo en ${item.active_weeks} de las últimas 6 semanas. Con tan poca historia no me animo a calcular demanda: ` +
        `prefiero que lo mires vos. Si es un producto nuevo, en unas semanas ya voy a tener datos suficientes.`,
    );
    return { text: parts.join(" ") + planningNote(planning), facts };
  }

  if (item.status === "IRREGULAR_DEMAND") {
    parts.push(
      `Las ventas fueron muy irregulares: una semana vendió muchísimo más que el resto. ` +
        `Puede haber sido una venta puntual (un evento, un pedido grande) y no quiero inflar el pedido por eso. ` +
        `Miralo y decime si ese pico se va a repetir.`,
    );
    return { text: parts.join(" ") + planningNote(planning), facts };
  }

  // SUGGESTION_AVAILABLE o NO_SUGGESTION: explicación completa del cálculo
  if (usesTwoYearHistory) {
    // la demanda salió del historial de 104 semanas, no de la mezcla M3:
    // no describirla como promedio de mediana + estacional porque no lo es.
    const historyTxt = historyWeekly104 !== null ? historyWeekly104 : weeklyDemand;
    parts.push(
      `Como no vendió en las últimas 6 semanas pero sí hay señal de esta temporada, ` +
        `uso el promedio de los últimos 2 años completos: ${fmt(historyTxt)} por semana.`,
    );
  } else {
    const demandParts: string[] = [];
    demandParts.push(`la cuenta estima que vendés más o menos ${fmt(weeklyDemand)} por semana`);

    if (seasonal !== null && trend !== null) {
      // hay componente estacional: explicar de dónde sale
      const seasonalRounded = roundDemand(seasonal);
      if (trendIsRelevant(trend)) {
        const pct = Math.round(Math.abs(trend - 1) * 100);
        const direccion = trend > 1 ? "más" : "menos";
        demandParts.push(
          `en esta época el año pasado vendías ${fmt(seasonalRounded)} por semana, pero este año venís vendiendo un ${pct}% ${direccion} que el año pasado`,
        );
      } else if (seasonalRounded > 0) {
        demandParts.push(`en esta época el año pasado vendías ${fmt(seasonalRounded)} por semana`);
      }
    }

    parts.push(`Mirá: ${demandParts.join("; ")}.`);
  }

  const target = item.target_stock;
  if (target !== null) {
    const targetTxt = fmt(Math.round(target * 10) / 10);
    if ((item.base_stock ?? 0) > 0 && item.base_stock! >= target) {
      parts.push(
        `El objetivo es tener ${targetTxt} porque cargaste un stock base de ${fmt(item.base_stock!)}.`,
      );
    } else {
      parts.push(`Como el objetivo es tener mercadería para ${COVERAGE_DAYS} días, deberías tener ${targetTxt}.`);
    }
  }

  const stockTxt = fmt(item.stock_current);
  const inTransitTxt = pendingInTransit > 0 ? ` y además vienen ${fmt(pendingInTransit)} en camino de pedidos que ya hiciste` : "";
  if (item.status === "SUGGESTION_AVAILABLE" && item.suggested_quantity !== null) {
    parts.push(`Tenés ${stockTxt}${inTransitTxt}, así que te sugiero pedir ${formatQuantityWithPackage(item.suggested_quantity, item.package_units)}.`);
  } else if (item.status === "NO_SUGGESTION") {
    parts.push(
      pendingInTransit > 0
        ? `Tenés ${stockTxt}${inTransitTxt}: entre lo que tenés y lo que viene ya estás cubierto, así que no sugiero pedir nada.`
        : `Tenés ${stockTxt}, que alcanza y sobra, así que no sugiero pedir nada.`,
    );
  }

  if (item.stock_depot !== null && item.status === "SUGGESTION_AVAILABLE") {
    if (item.stock_depot <= 0) {
      parts.push(`⚠️ Ojo: en el depósito no hay (figura ${fmt(item.stock_depot)}), así que aunque lo pidas puede que no te lo puedan mandar.`);
    } else if (item.suggested_quantity !== null && item.stock_depot < item.suggested_quantity) {
      parts.push(`⚠️ Ojo: en el depósito hay ${fmt(item.stock_depot)}, menos de lo que te sugiero pedir.`);
    }
  }

  return { text: parts.join(" ") + planningNote(planning), facts };
}
