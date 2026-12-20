import { describe, expect, it } from "vitest";
import { describePlanningWindow } from "./weekly-replenishment-rules";
import { explainReplenishmentItem } from "./explain-replenishment";

const item = {
  status: "SUGGESTION_AVAILABLE" as const,
  suggested_quantity: 5,
  weekly_demand: 8,
  weekly_demand_window: 8,
  seasonal_weekly: null,
  trend_factor: 1,
  target_stock: 12,
  stock_current: 7,
  stock_depot: 40,
  base_stock: null,
  package_units: null,
  active_weeks: 5,
  weekly_average: 8.2,
  description: "PRODUCTO X",
};

describe("describePlanningWindow", () => {
  it("marca isPlanningDay en false cuando la fecha local no es el sábado de planificación", () => {
    const window = describePlanningWindow("2026-12-26", new Date("2026-12-20T16:00:00Z"));
    expect(window).toEqual({
      planningDate: "2026-12-26",
      windowEnd: "2027-01-14",
      coverageDays: 20,
      isPlanningDay: false,
    });
  });

  it("usa el calendario de Argentina: sábado 22:30 local aunque en UTC ya sea domingo", () => {
    const window = describePlanningWindow("2026-12-19", new Date("2026-12-20T01:30:00Z"));
    expect(window.isPlanningDay).toBe(true);
    expect(window.windowEnd).toBe("2027-01-07");
  });

  it("cruza de año en windowEnd", () => {
    const window = describePlanningWindow("2026-12-26", new Date("2026-12-26T10:00:00-03:00"));
    expect(window.windowEnd).toBe("2027-01-14");
    expect(window.isPlanningDay).toBe(true);
  });

  it("cuenta bien los días en año bisiesto", () => {
    const window = describePlanningWindow("2028-02-19", new Date("2028-02-19T12:00:00-03:00"));
    expect(window.windowEnd).toBe("2028-03-09");
  });
});

describe("explicación con ventana de planificación", () => {
  it("agrega la línea de fechas y la advertencia cuando no es sábado", () => {
    const planning = describePlanningWindow("2026-12-26", new Date("2026-12-20T16:00:00Z"));
    const { text, facts } = explainReplenishmentItem(item, planning);
    expect(text).toContain("📅 Cálculo para el pedido del sábado 26/12, que cubre del 26/12 al 14/01 (20 días).");
    expect(text).toContain("Hoy no es sábado");
    expect(facts.planning).toEqual(planning);
  });

  it("agrega la línea de fechas sin advertencia cuando es sábado", () => {
    const planning = describePlanningWindow("2026-12-26", new Date("2026-12-26T10:00:00-03:00"));
    const { text } = explainReplenishmentItem(item, planning);
    expect(text).toContain("📅 Cálculo para el pedido del sábado 26/12, que cubre del 26/12 al 14/01 (20 días).");
    expect(text).not.toContain("Hoy no es sábado");
  });

  it("sin planning el texto queda idéntico al anterior", () => {
    const { text, facts } = explainReplenishmentItem(item);
    expect(text).not.toContain("📅");
    expect(facts.planning).toBeUndefined();
  });
});
