import { describe, it, expect } from "vitest";
import { percentileCont5, weekStart, analysisWindows, weeksBetween, forwardCoverage, isoDate, planningSaturdays } from "./lib.mjs";

describe("replicación de la matemática de Postgres", () => {
  it("percentile_cont(0.5) interpola como Postgres en arrays pares", () => {
    // con 6 valores: posición (6-1)*0.5 = 2.5 → mitad entre el 3er y 4to valor ordenado
    expect(percentileCont5([10, 12, 8, 14, 0, 11])).toBe(10.5);
    expect(percentileCont5([1, 2, 3, 4, 5, 6])).toBe(3.5);
    expect(percentileCont5([5])).toBe(5);
    expect(percentileCont5([0, 0, 0, 0, 0, 0])).toBe(0);
  });

  it("weekStart equivale a date_trunc('week') — lunes ISO", () => {
    // sábado 19/12/2026 → lunes 14/12/2026
    expect(isoDate(weekStart(new Date("2026-12-19T00:00:00Z")))).toBe("2026-12-14");
    // domingo 20/12/2026 → también lunes 14/12/2026
    expect(isoDate(weekStart(new Date("2026-12-20T00:00:00Z")))).toBe("2026-12-14");
    // lunes mismo
    expect(isoDate(weekStart(new Date("2026-12-14T00:00:00Z")))).toBe("2026-12-14");
  });

  it("analysisWindows replica las ventanas del SQL", () => {
    const w = analysisWindows("2026-12-19");
    expect(w.to).toBe("2026-12-14");           // lunes de la semana del sábado de planificación
    expect(w.from).toBe("2026-11-02");         // 6 semanas antes
    expect(w.yoyTo).toBe("2025-12-15");        // lunes de la semana del 19/12/2025
    expect(w.yoyFrom).toBe("2025-11-03");
    expect(weeksBetween(w.from, w.to)).toHaveLength(6);
    expect(weeksBetween(w.yoyFrom, w.yoyTo)).toHaveLength(6);
  });

  it("forwardCoverage reparte los 10 días en las semanas que toca", () => {
    const cov = forwardCoverage("2026-12-19"); // sábado 19 + 9 días = hasta lunes 28/12
    const total = [...cov.values()].reduce((a, b) => a + b, 0);
    expect(total).toBe(10);
    // 19 y 20 caen en semana del 14/12; 21-27 en semana del 21/12; 28 en semana del 28/12
    expect(cov.get("2026-12-14")).toBe(2);
    expect(cov.get("2026-12-21")).toBe(7);
    expect(cov.get("2026-12-28")).toBe(1);
  });

  it("planningSaturdays genera solo sábados", () => {
    const sats = planningSaturdays("2026-11-01", "2026-11-30");
    expect(sats.length).toBeGreaterThan(3);
    for (const s of sats) expect(new Date(s + "T00:00:00Z").getUTCDay()).toBe(6);
  });
});
