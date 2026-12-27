import { describe, expect, it } from "vitest";
import { explainReplenishmentItem, formatQuantityWithPackage } from "./explain-replenishment";

const base = {
  description: "BAGGIO 1L NARANJA (8)",
  status: "SUGGESTION_AVAILABLE" as const,
  suggested_quantity: 5,
  weekly_demand: 8,
  weekly_demand_window: 7,
  seasonal_weekly: 9.5,
  trend_factor: 1.3,
  target_stock: 12,
  stock_current: 7,
  stock_depot: 40,
  base_stock: null,
  active_weeks: 5,
  weekly_average: 8.2,
};

describe("explainReplenishmentItem", () => {
  it("sugerencia con estacionalidad y tendencia alcista: explica la mezcla completa", () => {
    const { text, facts } = explainReplenishmentItem(base);
    expect(text).toContain("8 por semana");
    expect(text).toContain("9,5 por semana"); // referencia del año pasado
    expect(text).toContain("30% más que el año pasado");
    expect(text).toContain("20 días");
    expect(text).toContain("Tenés 7");
    expect(text).toContain("sugiero pedir 5");
    expect(text).not.toContain("depósito no hay");
    expect(facts.seasonalWeekly).toBe(9.5);
    expect(facts.trendFactor).toBe(1.3);
  });

  it("tendencia bajista tipo Formis: menciona la caída", () => {
    const { text } = explainReplenishmentItem({ ...base, trend_factor: 0.5 });
    expect(text).toContain("50% menos que el año pasado");
  });

  it("sin venta reciente pero con señal estacional: explica el promedio de 2 años completos", () => {
    const { text, facts } = explainReplenishmentItem({
      ...base,
      weekly_demand: 4.2,
      history_weekly_104: 4.2,
      uses_two_year_history: true,
    });
    expect(text).toContain("últimos 2 años completos");
    expect(text).toContain("4,2 por semana");
    // no describe la demanda como la mezcla M3 normal
    expect(text).not.toContain("la cuenta estima");
    expect(text).not.toContain("el año pasado vendías");
    // sigue explicando objetivo, stock y sugerencia igual
    expect(text).toContain("20 días");
    expect(text).toContain("Tenés 7");
    expect(text).toContain("sugiero pedir 5");
    expect(facts.usesTwoYearHistory).toBe(true);
    expect(facts.historyWeekly104).toBe(4.2);
  });

  it("sin datos estacionales: no inventa referencia del año pasado", () => {
    const { text, facts } = explainReplenishmentItem({ ...base, seasonal_weekly: null, trend_factor: 1 });
    expect(text).not.toContain("el año pasado vendías");
    expect(facts.seasonalWeekly).toBeNull();
  });

  it("tendencia neutra no se menciona como porcentaje", () => {
    const { text } = explainReplenishmentItem({ ...base, trend_factor: 1.05 });
    expect(text).not.toContain("% más");
    expect(text).not.toContain("% menos");
  });

  it("stock negativo: explica el problema de carga y no sugiere", () => {
    const { text } = explainReplenishmentItem({ ...base, status: "NEGATIVE_STOCK", stock_current: -4, suggested_quantity: null });
    expect(text).toContain("negativo");
    expect(text).toContain("Alegón");
    expect(text).not.toContain("sugiero pedir");
  });

  it("sin demanda: explica que no vendió ni acá ni el año pasado", () => {
    const { text } = explainReplenishmentItem({ ...base, status: "NO_DEMAND", weekly_demand: 0, suggested_quantity: null, active_weeks: 0 });
    expect(text).toContain("No vendió nada");
    expect(text).not.toContain("sugiero pedir");
  });

  it("historial insuficiente: pide mirarlo a la persona", () => {
    const { text } = explainReplenishmentItem({ ...base, status: "INSUFFICIENT_HISTORY", active_weeks: 2, suggested_quantity: null });
    expect(text).toContain("2 de las últimas 6 semanas");
    expect(text).toContain("producto nuevo");
  });

  it("demanda irregular: explica el pico sin inventar causa", () => {
    const { text } = explainReplenishmentItem({ ...base, status: "IRREGULAR_DEMAND", suggested_quantity: null });
    expect(text).toContain("irregulares");
    expect(text).toContain("venta puntual");
  });

  it("no sugiere porque el stock alcanza", () => {
    const { text } = explainReplenishmentItem({ ...base, status: "NO_SUGGESTION", suggested_quantity: null, stock_current: 30 });
    expect(text).toContain("alcanza y sobra");
  });

  it("stock base como objetivo cuando supera a la demanda", () => {
    const { text } = explainReplenishmentItem({ ...base, base_stock: 20, target_stock: 20 });
    expect(text).toContain("stock base de 20");
  });

  it("avisa cuando el depósito no tiene", () => {
    const { text } = explainReplenishmentItem({ ...base, stock_depot: 0 });
    expect(text).toContain("depósito no hay");
  });

  it("avisa cuando el depósito tiene menos que lo sugerido", () => {
    const { text } = explainReplenishmentItem({ ...base, stock_depot: 3 });
    expect(text).toContain("depósito hay 3");
    expect(text).toContain("menos de lo que te sugiero");
  });

  it("aclara la equivalencia en bultos cuando el producto se compra por presentación", () => {
    const { text, facts } = explainReplenishmentItem({
      ...base,
      suggested_quantity: 88,
      package_units: 18,
    });
    expect(text).toContain("88 unidades");
    expect(text).toContain("4,9 bultos de 18");
    expect(facts.packageUnits).toBe(18);
  });

  it("usa singular cuando la equivalencia es exactamente un bulto", () => {
    expect(formatQuantityWithPackage(18, 18)).toBe("18 unidades (≈1 bulto de 18)");
  });

  it("los facts nunca contienen números distintos del input", () => {
    const { facts } = explainReplenishmentItem(base);
    expect(facts.suggestedQuantity).toBe(5);
    expect(facts.weeklyDemand).toBe(8);
    expect(facts.stockCurrent).toBe(7);
    expect(facts.stockDepot).toBe(40);
    expect(facts.targetStock).toBe(12);
    expect(facts.coverageDays).toBe(20);
  });
});
