import { describe, expect, it } from "vitest";
import { applyDateChange, pageItems, stockState } from "./dashboard-client";

describe("dashboard date inputs", () => {
  const period = { from: "2026-11-01", to: "2026-11-30", label: "Mes actual" };

  it("clearing a date input keeps the previous date (no empty period)", () => {
    expect(applyDateChange(period, "from", "")).toBe(period);
    expect(applyDateChange(period, "to", "")).toBe(period);
  });

  it("moves the edge and clamps the opposite bound", () => {
    expect(applyDateChange(period, "from", "2026-12-05")).toEqual({ from: "2026-12-05", to: "2026-12-05", label: "Personalizado" });
    expect(applyDateChange(period, "to", "2026-10-15")).toEqual({ from: "2026-11-01", to: "2026-11-01", label: "Personalizado" });
    expect(applyDateChange(period, "to", "2026-12-31")).toEqual({ from: "2026-11-01", to: "2026-12-31", label: "Personalizado" });
  });
});

describe("stock presentation", () => {
  it("distinguishes negative, depleted, and available balances", () => {
    expect(stockState(-4693)).toEqual({ label: "Saldo negativo", tone: "negative" });
    expect(stockState(0)).toEqual({ label: "Agotado", tone: "depleted" });
    expect(stockState(12)).toEqual({ label: "Disponible", tone: "available" });
  });

  it("keeps long pagination compact", () => {
    expect(pageItems(1, 135)).toEqual([1, 2, 3, "ellipsis", 135]);
    expect(pageItems(68, 135)).toEqual([1, "ellipsis", 68, "ellipsis", 135]);
    expect(pageItems(135, 135)).toEqual([1, "ellipsis", 133, 134, 135]);
  });
});
