import { describe, expect, it, vi } from "vitest";
import { weeklyDecision } from "./weekly-replenishment-rules";
import { query } from "@/server/db/client";
import { getWeeklyReplenishment } from "./weekly-replenishment";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

/**
 * QA-050 — Stock base es piso mínimo que SIEMPRE manda.
 * Decisión confirmada por Mónica: la sugerencia apunta a MAX(demanda_calculada, base_stock).
 * Un producto con stock base 10 y demanda 3 sugiere mantener 10.
 *
 * Interacción con QA-049: el piso se satisface con el stock físico MÁS lo que viene
 * en camino — si entre ambos se cubre el piso, no se sugiere nada.
 */
describe("QA-050: stock base como piso mínimo que siempre manda", () => {
  it("el ejemplo de Mónica: base 10 y demanda 3 mantiene 10 aunque la demanda no lo justifique", () => {
    const decision = weeklyDecision({
      currentStock: 4,
      activeWeeks: 5,
      medianDemand: 3, // demanda baja: target de cobertura = 3*20/7 = 8.57 < 10
      maxDemand: 4,
      isDiscrete: true,
      baseStock: 10,
    });
    expect(decision.targetStock).toBe(10);
    expect(decision.suggestedQuantity).toBe(6);
    expect(decision.status).toBe("SUGGESTION_AVAILABLE");
  });

  it("la demanda calculada manda cuando supera al piso", () => {
    const decision = weeklyDecision({
      currentStock: 4,
      activeWeeks: 5,
      medianDemand: 21, // target de cobertura = 60 > base 10
      maxDemand: 23,
      isDiscrete: true,
      baseStock: 10,
    });
    expect(decision.targetStock).toBe(60);
    expect(decision.suggestedQuantity).toBe(56);
  });

  it("el piso manda con historia insuficiente (activeWeeks < 3): no queda en revisión", () => {
    const decision = weeklyDecision({
      currentStock: 2,
      activeWeeks: 2,
      medianDemand: 5,
      maxDemand: 6,
      isDiscrete: true,
      baseStock: 10,
    });
    expect(decision.status).toBe("SUGGESTION_AVAILABLE");
    expect(decision.targetStock).toBe(10);
    expect(decision.suggestedQuantity).toBe(8);
  });

  it("el piso manda sin ninguna venta reciente (activeWeeks = 0)", () => {
    const decision = weeklyDecision({
      currentStock: 3,
      activeWeeks: 0,
      medianDemand: 0,
      maxDemand: 0,
      isDiscrete: true,
      baseStock: 10,
    });
    expect(decision.status).toBe("SUGGESTION_AVAILABLE");
    expect(decision.targetStock).toBe(10);
    expect(decision.suggestedQuantity).toBe(7);
  });

  it("el piso manda con demanda irregular si el stock no lo cubre", () => {
    const decision = weeklyDecision({
      currentStock: 2,
      activeWeeks: 4,
      medianDemand: 5,
      maxDemand: 30, // irregular: 30-5 >= 20 y 30 >= 5*3
      isDiscrete: true,
      baseStock: 10,
    });
    // demanda irregular no se confía para el objetivo, pero el piso sí manda
    expect(decision.status).toBe("SUGGESTION_AVAILABLE");
    expect(decision.targetStock).toBe(10);
    expect(decision.suggestedQuantity).toBe(8);
  });

  it("con demanda irregular y stock que ya cubre el piso queda en revisión humana", () => {
    const decision = weeklyDecision({
      currentStock: 12,
      activeWeeks: 4,
      medianDemand: 5,
      maxDemand: 30,
      isDiscrete: true,
      baseStock: 10,
    });
    expect(decision.status).toBe("IRREGULAR_DEMAND");
    expect(decision.suggestedQuantity).toBeNull();
  });

  it("el piso se satisface con lo que viene en camino (interacción QA-049)", () => {
    const decision = weeklyDecision({
      currentStock: 4,
      activeWeeks: 5,
      medianDemand: 3,
      maxDemand: 4,
      isDiscrete: true,
      baseStock: 10,
      pendingOrderQuantity: 6, // 4 + 6 = 10 cubre el piso
    });
    expect(decision.targetStock).toBe(10);
    expect(decision.suggestedQuantity).toBe(0);
    expect(decision.status).toBe("NO_SUGGESTION");
  });

  it("stock base explícito en 0 sin ventas es NO_DEMAND (piso cero, no se fuerza stock)", () => {
    const decision = weeklyDecision({
      currentStock: 0,
      activeWeeks: 0,
      medianDemand: 0,
      maxDemand: 0,
      isDiscrete: true,
      baseStock: 0,
    });
    expect(decision.status).toBe("NO_DEMAND");
    expect(decision.suggestedQuantity).toBe(0);
  });

  it("sin stock base cargado no hay piso: manda solo la demanda", () => {
    const decision = weeklyDecision({
      currentStock: 4,
      activeWeeks: 5,
      medianDemand: 3, // target 8.57
      maxDemand: 4,
      isDiscrete: true,
    });
    expect(decision.targetStock).toBeCloseTo((3 * 20) / 7, 5);
    expect(decision.suggestedQuantity).toBe(Math.ceil((3 * 20) / 7 - 4));
  });
});

describe("QA-050: la SQL de producción implementa el piso con GREATEST(demanda, base_stock)", () => {
  it("la query usa GREATEST con base_stock como segundo argumento en el objetivo", async () => {
    const sqlLog: string[] = [];
    vi.mocked(query).mockImplementation(async (sql: string) => {
      sqlLog.push(sql);
      return { rows: [] } as any;
    });

    await getWeeklyReplenishment({
      scope: { organizationId: 1, sourceId: "pv1", branchId: 2 },
      depotSourceId: "depot1",
      planningDate: "2026-10-24",
      limit: 25,
      offset: 0,
    });

    const mainSql = sqlLog.find((s) => s.includes("total_rows")) ?? "";
    // El objetivo con base_stock es el máximo entre la demanda confiable y el piso,
    // y el piso aplica aunque la demanda no sea confiable (ELSE 0 dentro del GREATEST)
    expect(mainSql).toMatch(/WHEN base_stock IS NOT NULL THEN\s+GREATEST\(/);
    expect(mainSql).toMatch(/GREATEST\([\s\S]{0,400}?,\s*base_stock\s*\)/);
  });
});
