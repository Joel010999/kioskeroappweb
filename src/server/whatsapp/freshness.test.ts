import { describe, expect, it } from "vitest";
import { buildFreshnessWarning } from "./freshness";
import { formatOverviewResponse } from "./formatters";

const base = {
  periodFrom: "2026-12-15",
  periodTo: "2026-12-15",
  lastReceivedAt: "2026-12-14T20:01:00Z",
  now: new Date("2026-12-15T23:55:00Z"),
};

describe("buildFreshnessWarning", () => {
  it("avisa cuando el día consultado no tiene datos (sync cortado)", () => {
    const w = buildFreshnessWarning({ ...base, lastMovementAt: "2026-12-14T17:01:00" });
    expect(w).toContain("no tengo datos sincronizados después del");
    expect(w).toContain("no significa que no se haya vendido");
  });

  it("no avisa cuando el período está cubierto", () => {
    const w = buildFreshnessWarning({
      ...base,
      periodFrom: "2026-12-14",
      periodTo: "2026-12-14",
      lastMovementAt: "2026-12-14T17:01:00",
    });
    expect(w).toBeNull();
  });

  it("avisa cuando hay datos de hoy pero la recepción está atrasada más de 2 horas", () => {
    const w = buildFreshnessWarning({
      ...base,
      lastMovementAt: "2026-12-15T10:00:00",
      lastReceivedAt: "2026-12-15T13:00:00Z",
      now: new Date("2026-12-15T23:30:00Z"),
    });
    expect(w).toContain("más de 2 horas");
  });

  it("no avisa si la recepción es reciente", () => {
    const w = buildFreshnessWarning({
      ...base,
      lastMovementAt: "2026-12-15T20:00:00",
      lastReceivedAt: "2026-12-15T23:10:00Z",
      now: new Date("2026-12-15T23:30:00Z"),
    });
    expect(w).toBeNull();
  });

  it("avisa si no hay ningún movimiento sincronizado", () => {
    const w = buildFreshnessWarning({ ...base, lastMovementAt: null });
    expect(w).toContain("no son confiables");
  });
});

describe("formatOverviewResponse freshness warning", () => {
  it("muestra la advertencia de frescura al inicio del resumen operativo", () => {
    const warning = "⚠️ Ojo: no tengo datos sincronizados después del 16/12/2026 10:00 hs.";
    const text = formatOverviewResponse({
      branchName: "Centro",
      periodLabel: "Hoy",
      freshnessWarning: warning,
      net_units: 0,
      movements: 0,
      variation_vs_previous_percent: null,
      previous_net_units: 0,
      stock_total: 100,
      products_without_stock: 2,
      active_products: 50,
      last_updated_at: null,
    });

    expect(text.startsWith(warning)).toBe(true);
    expect(text).toContain("Resumen Operativo");
  });

  it("formatea fechas ISO del período como DD/MM/YYYY", () => {
    const text = formatOverviewResponse({
      branchName: "Centro",
      periodLabel: "2026-12-17 al 2026-12-17",
      freshnessWarning: null,
      net_units: 10,
      movements: 2,
      variation_vs_previous_percent: null,
      previous_net_units: 0,
      stock_total: 100,
      products_without_stock: 2,
      active_products: 50,
      last_updated_at: null,
    });

    expect(text).toContain("_Período:_ 17/12/2026 al 17/12/2026");
    expect(text).not.toContain("2026-12-17");
  });
});
