import { describe, expect, it } from "vitest";
import { signedQuantity } from "./signed-quantity";

describe("signedQuantity", () => {
  it("counts retail sales documents as positive units", () => {
    expect(signedQuantity("VT", 10, "TICK")).toBe(10);
    expect(signedQuantity("VT", 10, "PRES")).toBe(10);
    expect(signedQuantity("VT", 10, "FACV")).toBe(10);
  });

  it("excludes outbound inter-branch transfers from sales", () => {
    expect(signedQuantity("VT", 10, "HOJC")).toBe(0);
  });

  it("excludes inbound merchandise transfers (HOJD) instead of subtracting them", () => {
    expect(signedQuantity("IN", 10, "HOJD")).toBe(0);
  });

  it("excludes merchandise returned to the depot (DEVM) from sales", () => {
    expect(signedQuantity("IN", 10, "DEVM")).toBe(0);
  });

  it("subtracts sales credit notes", () => {
    expect(signedQuantity("IN", 10, "NC_V")).toBe(-10);
    expect(signedQuantity("IN", 10, "NC_F")).toBe(-10);
  });

  it("ignores unsupported movement types", () => {
    expect(signedQuantity("AJUS", 10, "TICK")).toBe(0);
  });

  it("handles padded tipomov and codcom values", () => {
    expect(signedQuantity("VT ", 10, "TICK ")).toBe(10);
    expect(signedQuantity("IN ", 10, " NC_V")).toBe(-10);
  });
});
