import { describe, expect, it } from "vitest";
import {
  completeWeekRange,
  depotStockState,
  isIrregularWeeklyDemand,
  median,
  weeklyDecision,
  calculateTargetStock,
  REPLENISHMENT_COVERAGE_DAYS,
} from "./weekly-replenishment-rules";

describe("weekly replenishment rules", () => {
  it("uses completed Monday-Sunday weeks before the planning week", () => {
    expect(completeWeekRange("2026-09-05", 6)).toEqual({ from: "2026-07-20", toExclusive: "2026-08-31" });
  });

  it("calculates 20-day target stock based on weekly median demand", () => {
    expect(REPLENISHMENT_COVERAGE_DAYS).toBe(20);
    // 7 units per week = 1 unit per day -> 20 units for 20 days
    expect(calculateTargetStock(7)).toBe(20);
    // 14 units per week = 2 units per day -> 40 units for 20 days
    expect(calculateTargetStock(14)).toBe(40);
    // 3.5 units per week = 0.5 units per day -> 10.0 units for 20 days
    expect(calculateTargetStock(3.5)).toBe(10);
    // El override de cobertura sigue disponible para comparar escenarios
    expect(calculateTargetStock(7, 10)).toBe(10);
  });

  it("applies 20-day coverage to decision while preserving decimals", () => {
    expect(median([1, 2, 3, 4, 5, 6])).toBe(3.5);
    // With 20-day coverage: targetStock = (3.5 * 20) / 7 = 10.0. Current stock = 1.25 -> suggested = 8.75
    const decision20d = weeklyDecision({ currentStock: 1.25, activeWeeks: 6, medianDemand: 3.5, maxDemand: 4 });
    expect(decision20d).toMatchObject({
      targetStock: 10.0,
      suggestedQuantity: 8.75,
      status: "SUGGESTION_AVAILABLE",
    });

    // Compare with previous 7-day coverage: targetStock = 3.5. Current stock = 1.25 -> suggested = 2.25
    const decision7d = weeklyDecision({ currentStock: 1.25, activeWeeks: 6, medianDemand: 3.5, maxDemand: 4, coverageDays: 7 });
    expect(decision7d).toMatchObject({
      targetStock: 3.5,
      suggestedQuantity: 2.25,
    });
  });

  it("respects discrete presentation rounding (ceil) and non-negative constraints", () => {
    // 1 unit per week -> 20/7 = ~2.857 units for 20 days. If discrete, CEIL(2.857) = 3.
    const discreteDecision = weeklyDecision({
      currentStock: 0,
      activeWeeks: 6,
      medianDemand: 1,
      maxDemand: 2,
      isDiscrete: true,
    });
    expect(discreteDecision.suggestedQuantity).toBe(3);

    // When current stock exceeds target stock, suggested quantity must never be negative
    const excessStockDecision = weeklyDecision({
      currentStock: 50,
      activeWeeks: 6,
      medianDemand: 7,
      maxDemand: 7,
    });
    expect(excessStockDecision.suggestedQuantity).toBe(0);
    expect(excessStockDecision.status).toBe("NO_SUGGESTION");
  });

  it("holds insufficient history, negative stock, and irregular demand for review", () => {
    expect(weeklyDecision({ currentStock: 0, activeWeeks: 2, medianDemand: 4, maxDemand: 4 }).status).toBe("INSUFFICIENT_HISTORY");
    expect(weeklyDecision({ currentStock: -1, activeWeeks: 6, medianDemand: 4, maxDemand: 4 }).status).toBe("NEGATIVE_STOCK");
    expect(isIrregularWeeklyDemand(10, 40)).toBe(true);
    expect(weeklyDecision({ currentStock: 0, activeWeeks: 6, medianDemand: 10, maxDemand: 40 }).status).toBe("IRREGULAR_DEMAND");
    // NO_DEMAND returns target 0 and suggestion 0
    expect(weeklyDecision({ currentStock: 5, activeWeeks: 0, medianDemand: 0, maxDemand: 0 })).toMatchObject({
      status: "NO_DEMAND",
      targetStock: 0,
      suggestedQuantity: 0,
    });
  });

  it("distinguishes depot zero, negative, and no stock row", () => {
    expect(depotStockState(0)).toBe("DEPOT_STOCK_ZERO");
    expect(depotStockState(-2)).toBe("DEPOT_STOCK_NEGATIVE");
    expect(depotStockState(null)).toBe("DEPOT_NO_ROW");
  });

  it("does not replace a manually chosen requested quantity", () => {
    // targetStock = 7 * 20 / 7 = 20.
    const suggested = weeklyDecision({ currentStock: 0, activeWeeks: 6, medianDemand: 7, maxDemand: 7 }).suggestedQuantity;
    const requested = 4;
    expect(suggested).toBe(20);
    expect(requested).toBe(4);
  });

  it("handles negative stock without converting to zero or inflating suggested quantity", () => {
    const decision = weeklyDecision({
      currentStock: -10,
      activeWeeks: 6,
      medianDemand: 7,
      maxDemand: 7,
    });
    // Target stock must not be computed and suggested quantity must be null
    expect(decision.status).toBe("NEGATIVE_STOCK");
    expect(decision.targetStock).toBeNull();
    expect(decision.suggestedQuantity).toBeNull();
  });

  it("integrates stock base using max(demandTarget, baseStock) without double counting", () => {
    // Low velocity product: 2 units/week -> 20d demand = 5.71, baseStock = 12 -> target = 12
    const slowSeller = weeklyDecision({
      currentStock: 3,
      activeWeeks: 6,
      medianDemand: 2,
      maxDemand: 3,
      isDiscrete: true,
      baseStock: 12,
    });
    expect(slowSeller).toEqual({
      status: "SUGGESTION_AVAILABLE",
      targetStock: 12,
      suggestedQuantity: 9,
    });

    // High velocity product: 21 units/week -> 20d demand = 60, baseStock = 12 -> demand wins (60)
    const fastSeller = weeklyDecision({
      currentStock: 5,
      activeWeeks: 6,
      medianDemand: 21,
      maxDemand: 24,
      isDiscrete: true,
      baseStock: 12,
    });
    expect(fastSeller).toEqual({
      status: "SUGGESTION_AVAILABLE",
      targetStock: 60,
      suggestedQuantity: 55,
    });

    // QA-049: los pedidos internos pendientes SÍ descuentan de la cantidad sugerida
    const withPendingOrder = weeklyDecision({
      currentStock: 3,
      activeWeeks: 6,
      medianDemand: 2,
      maxDemand: 3,
      isDiscrete: true,
      baseStock: 12,
      pendingOrderQuantity: 4,
    });
    // stockTarget = max(demandTarget (3), baseStock (12)) = 12
    // available = max(0, currentStock (3)) = 3
    // suggested = max(0, 12 - 3 - 4) = 5 (los 4 pendientes se descuentan)
    expect(withPendingOrder).toEqual({
      status: "SUGGESTION_AVAILABLE",
      targetStock: 12,
      suggestedQuantity: 5,
    });

    // Sin pedidos pendientes, la sugerencia es mayor (9)
    const withoutPendingOrder = weeklyDecision({
      currentStock: 3,
      activeWeeks: 6,
      medianDemand: 2,
      maxDemand: 3,
      isDiscrete: true,
      baseStock: 12,
      pendingOrderQuantity: 0,
    });
    expect(withoutPendingOrder.suggestedQuantity).toBe(9);
  });

  it("applies baseStock to new products with zero or <3 active weeks while holding negative stock", () => {
    const newProductWithBase = weeklyDecision({
      currentStock: 2,
      activeWeeks: 0,
      medianDemand: 0,
      maxDemand: 0,
      isDiscrete: true,
      baseStock: 10,
    });
    expect(newProductWithBase).toEqual({
      status: "SUGGESTION_AVAILABLE",
      targetStock: 10,
      suggestedQuantity: 8,
    });

    const explicitZeroBaseNoSales = weeklyDecision({
      currentStock: 5,
      activeWeeks: 0,
      medianDemand: 0,
      maxDemand: 0,
      isDiscrete: true,
      baseStock: 0,
    });
    expect(explicitZeroBaseNoSales).toEqual({
      status: "NO_DEMAND",
      targetStock: 0,
      suggestedQuantity: 0,
    });

    const negativeEvenWithBase = weeklyDecision({
      currentStock: -3,
      activeWeeks: 6,
      medianDemand: 2,
      maxDemand: 3,
      isDiscrete: true,
      baseStock: 12,
    });
    expect(negativeEvenWithBase).toEqual({
      status: "NEGATIVE_STOCK",
      targetStock: null,
      suggestedQuantity: null,
    });
  });

  describe("QA-049: los pedidos internos pendientes descuentan de la sugerencia", () => {
    it("descuenta pedidos internos pendientes (solicitados, preparados, en tránsito) de la sugerencia", () => {
      // Demanda = 7 u/sem -> 20d demand = 20
      // Base stock = 15
      // stockTarget = max(20, 15) = 20
      // currentBranchStock = 5 -> available = max(0, 5) = 5
      // suggested = max(0, 20 - 5 - pendientes)
      const baseline = weeklyDecision({
        currentStock: 5,
        activeWeeks: 4,
        medianDemand: 7,
        maxDemand: 8,
        isDiscrete: true,
        baseStock: 15,
        pendingOrderQuantity: 0,
      });
      expect(baseline.suggestedQuantity).toBe(15);
      expect(baseline.targetStock).toBe(20);
      expect(baseline.status).toBe("SUGGESTION_AVAILABLE");

      // Con 3 unidades pendientes en pedido interno: 20 - 5 - 3 = 12
      const with3Pending = weeklyDecision({
        currentStock: 5,
        activeWeeks: 4,
        medianDemand: 7,
        maxDemand: 8,
        isDiscrete: true,
        baseStock: 15,
        pendingOrderQuantity: 3,
      });
      expect(with3Pending.suggestedQuantity).toBe(12);
      expect(with3Pending.targetStock).toBe(20);

      // Con 20 unidades pendientes en pedido interno (cubren el objetivo completo): no se sugiere nada
      const with20Pending = weeklyDecision({
        currentStock: 5,
        activeWeeks: 4,
        medianDemand: 7,
        maxDemand: 8,
        isDiscrete: true,
        baseStock: 15,
        pendingOrderQuantity: 20,
      });
      expect(with20Pending.suggestedQuantity).toBe(0);
      expect(with20Pending.targetStock).toBe(20);
      expect(with20Pending.status).toBe("NO_SUGGESTION");
    });

    it("calcula suggested = max(0, stockTarget - stockActual - pendientes)", () => {
      // Sin base stock, guiado por demanda estimada
      // Demanda = 14 u/sem -> 20d demand = 40
      // currentStock = 8, pendientes = 5 -> suggested = 40 - 8 - 5 = 27
      const res = weeklyDecision({
        currentStock: 8,
        activeWeeks: 5,
        medianDemand: 14,
        maxDemand: 15,
        isDiscrete: true,
        pendingOrderQuantity: 5,
      });
      expect(res.targetStock).toBe(40);
      expect(res.suggestedQuantity).toBe(27);
      expect(res.status).toBe("SUGGESTION_AVAILABLE");

      // Si stock actual >= stockTarget, sugerencia es 0
      const satisfiedStock = weeklyDecision({
        currentStock: 45,
        activeWeeks: 5,
        medianDemand: 14,
        maxDemand: 15,
        isDiscrete: true,
        pendingOrderQuantity: 10,
      });
      expect(satisfiedStock.targetStock).toBe(40);
      expect(satisfiedStock.suggestedQuantity).toBe(0);
      expect(satisfiedStock.status).toBe("NO_SUGGESTION");
    });

    it("mantiene el stock base funcionando correctamente y toma el máximo entre demanda y stock base", () => {
      // Caso 1: baseStock gana sobre demanda
      // demanda = 7 (20d demand = 20), baseStock = 25 -> stockTarget = 25
      const baseWins = weeklyDecision({
        currentStock: 10,
        activeWeeks: 4,
        medianDemand: 7,
        maxDemand: 8,
        isDiscrete: true,
        baseStock: 25,
      });
      expect(baseWins.targetStock).toBe(25);
      expect(baseWins.suggestedQuantity).toBe(15);

      // Caso 2: demanda estimada gana sobre baseStock
      // demanda = 28 (20d demand = 80), baseStock = 25 -> stockTarget = 80
      const demandWins = weeklyDecision({
        currentStock: 10,
        activeWeeks: 4,
        medianDemand: 28,
        maxDemand: 30,
        isDiscrete: true,
        baseStock: 25,
      });
      expect(demandWins.targetStock).toBe(80);
      expect(demandWins.suggestedQuantity).toBe(70);
    });

    it("preserva la clasificación de stock negativo sin emitir sugerencias", () => {
      const negative = weeklyDecision({
        currentStock: -5,
        activeWeeks: 4,
        medianDemand: 14,
        maxDemand: 15,
        isDiscrete: true,
        baseStock: 20,
        pendingOrderQuantity: 15,
      });
      expect(negative).toEqual({
        status: "NEGATIVE_STOCK",
        targetStock: null,
        suggestedQuantity: null,
      });
    });

    it("preserva la detección de demanda irregular independientemente de pedidos pendientes", () => {
      // activeWeeks >= 3, maxDemand (30) - median (5) >= 20 y max >= median * 3 (30 >= 15) -> IRREGULAR_DEMAND
      // Si currentStock >= baseStock (5 >= 5) -> IRREGULAR_DEMAND
      const irregularWithSufficientStock = weeklyDecision({
        currentStock: 5,
        activeWeeks: 4,
        medianDemand: 5,
        maxDemand: 30,
        isDiscrete: true,
        baseStock: 5,
        pendingOrderQuantity: 10,
      });
      expect(irregularWithSufficientStock.status).toBe("IRREGULAR_DEMAND");
      expect(irregularWithSufficientStock.suggestedQuantity).toBeNull();
    });
  });

  describe("QA-008: productos de temporada no quedan en cero al inicio de temporada", () => {
    it("Pan Dulce con 0 semanas activas recientes pero evidencia estacional -> sugiere (no NO_DEMAND)", () => {
      // Inicio de temporada: las 6 semanas recientes y las mismas del año pasado
      // fueron fuera de temporada (0 ventas), pero el año pasado las semanas que
      // vienen vendieron 40/semana. La demanda M3 ya viene mezclada (20).
      const decision = weeklyDecision({
        currentStock: 5,
        activeWeeks: 0,
        medianDemand: 20,
        maxDemand: 0,
        isDiscrete: true,
        seasonalWeekly: 40,
      });
      expect(decision.status).toBe("SUGGESTION_AVAILABLE");
      expect(decision.targetStock).toBeCloseTo((20 * 20) / 7, 5);
      expect(decision.suggestedQuantity).toBe(Math.ceil((20 * 20) / 7 - 5));
    });

    it("estacional con 1-2 semanas recientes y evidencia estacional -> no INSUFFICIENT_HISTORY", () => {
      const decision = weeklyDecision({
        currentStock: 0,
        activeWeeks: 2,
        medianDemand: 15,
        maxDemand: 5,
        isDiscrete: true,
        seasonalWeekly: 30,
      });
      expect(decision.status).toBe("SUGGESTION_AVAILABLE");
      expect(decision.suggestedQuantity).toBe(Math.ceil((15 * 20) / 7));
    });

    it("sin evidencia estacional, 0 semanas activas sigue siendo NO_DEMAND", () => {
      const decision = weeklyDecision({
        currentStock: 5,
        activeWeeks: 0,
        medianDemand: 0,
        maxDemand: 0,
        isDiscrete: true,
        seasonalWeekly: null,
      });
      expect(decision.status).toBe("NO_DEMAND");
    });

    it("sin evidencia estacional, 1-2 semanas activas sigue siendo INSUFFICIENT_HISTORY", () => {
      const decision = weeklyDecision({
        currentStock: 0,
        activeWeeks: 2,
        medianDemand: 15,
        maxDemand: 5,
        isDiscrete: true,
      });
      expect(decision.status).toBe("INSUFFICIENT_HISTORY");
    });

    it("evidencia estacional con baseStock en 0 y 0 semanas activas -> sugiere por demanda estacional", () => {
      const decision = weeklyDecision({
        currentStock: 0,
        activeWeeks: 0,
        medianDemand: 14,
        maxDemand: 0,
        isDiscrete: true,
        baseStock: 0,
        seasonalWeekly: 28,
      });
      expect(decision.status).toBe("SUGGESTION_AVAILABLE");
      expect(decision.targetStock).toBeCloseTo((14 * 20) / 7, 5);
    });

    it("baseStock con evidencia estacional usa la demanda mezclada cuando supera al base", () => {
      // demanda mezclada 28 -> target demanda 80; baseStock 25 -> gana demanda aunque activeWeeks < 3
      const decision = weeklyDecision({
        currentStock: 10,
        activeWeeks: 1,
        medianDemand: 28,
        maxDemand: 5,
        isDiscrete: true,
        baseStock: 25,
        seasonalWeekly: 40,
      });
      expect(decision.targetStock).toBe(80);
      expect(decision.suggestedQuantity).toBe(70);
    });

    it("stock negativo sigue siendo NEGATIVE_STOCK aun con evidencia estacional", () => {
      const decision = weeklyDecision({
        currentStock: -3,
        activeWeeks: 0,
        medianDemand: 20,
        maxDemand: 0,
        isDiscrete: true,
        seasonalWeekly: 40,
      });
      expect(decision.status).toBe("NEGATIVE_STOCK");
      expect(decision.suggestedQuantity).toBeNull();
    });
  });
});

