import { describe, expect, it } from "vitest";
import { parseOptionalCalendarDate, parsePagination, parsePeriod, parseScope, RequestValidationError } from "./request";

describe("parsePeriod", () => {
  it("creates an equal-length prior comparison interval", () => {
    const period = parsePeriod(new URLSearchParams({ from: "2026-08-01", to: "2026-08-30" }));
    expect(period.toExclusive).toBe("2026-08-31");
    expect(period.previousFrom).toBe("2026-07-02");
    expect(period.previousToExclusive).toBe("2026-08-01");
  });

  it("rejects invalid calendar dates", () => {
    expect(() => parsePeriod(new URLSearchParams({ from: "2026-02-30", to: "2026-03-01" }))).toThrow(RequestValidationError);
  });

  it("rejects reversed periods", () => {
    expect(() => parsePeriod(new URLSearchParams({ from: "2026-08-02", to: "2026-08-01" }))).toThrow(RequestValidationError);
  });

  it("allows a 366-day period (QA-042)", () => {
    // 2024 es bisiesto: 01-01 → 12-31 inclusive son exactamente 366 días.
    const period = parsePeriod(new URLSearchParams({ from: "2024-01-01", to: "2024-12-31" }));
    expect(period.from).toBe("2024-01-01");
    expect(period.to).toBe("2024-12-31");
  });

  it("rejects periods longer than 366 days (QA-042)", () => {
    // 2024-01-01 → 2025-01-01 son 367 días: justo por encima del límite.
    expect(() => parsePeriod(new URLSearchParams({ from: "2024-01-01", to: "2025-01-01" }))).toThrow("period cannot exceed 366 days.");
    expect(() => parsePeriod(new URLSearchParams({ from: "1826-01-01", to: "2026-01-01" }))).toThrow("period cannot exceed 366 days.");
  });
});

describe("request filters", () => {
  it("caps pagination and computes its offset", () => {
    expect(parsePagination(new URLSearchParams({ limit: "25", page: "3" }))).toEqual({ limit: 25, page: 3, offset: 50 });
    expect(() => parsePagination(new URLSearchParams({ limit: "101" }))).toThrow(RequestValidationError);
  });

  it("uses supplied source and branch filters without requiring database access", () => {
    expect(parseScope(new URLSearchParams({ source_id: "source-a", branch_id: "2" }))).toMatchObject({ sourceId: "source-a", branchId: 2 });
  });

  it("validates optional order date filters", () => {
    expect(parseOptionalCalendarDate("2026-08-26", "from")).toBe("2026-08-26");
    expect(() => parseOptionalCalendarDate("2026-02-30", "from")).toThrow(RequestValidationError);
  });
});
