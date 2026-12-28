import { describe, expect, it } from "vitest";
import { sanitizeSheetCell, sanitizeSheetCells, safeExcelFilename } from "./sanitize";

describe("excel cell sanitizer", () => {
  it("prefixes an apostrophe on formula-like strings", () => {
    expect(sanitizeSheetCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(sanitizeSheetCell("+cmd|'/c calc'!A1")).toBe("'+cmd|'/c calc'!A1");
    expect(sanitizeSheetCell("-10")).toBe("'-10");
    expect(sanitizeSheetCell("@handle")).toBe("'@handle");
    expect(sanitizeSheetCell("  =1+1")).toBe("'  =1+1");
    expect(sanitizeSheetCell("   -10")).toBe("'   -10");
    expect(sanitizeSheetCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });
  it("exempts bare placeholder strings", () => {
    expect(sanitizeSheetCell("-")).toBe("-");
    expect(sanitizeSheetCell("  -")).toBe("  -");
    expect(sanitizeSheetCell("+")).toBe("+");
    expect(sanitizeSheetCell("@")).toBe("@");
  });
  it("leaves safe values intact", () => {
    expect(sanitizeSheetCell("Coca Cola 500ml")).toBe("Coca Cola 500ml");
    expect(sanitizeSheetCell(1234.5)).toBe(1234.5);
    expect(sanitizeSheetCell(null)).toBe(null);
  });
  it("sanitizes every cell of an AOA matrix", () => {
    const out = sanitizeSheetCells<unknown>([["a", "=b"], [1, null]]);
    expect(out).toEqual([["a", "'=b"], [1, null]]);
  });
});

describe("safeExcelFilename", () => {
  it("replaces Windows-invalid characters and preserves .xlsx", () => {
    expect(safeExcelFilename('a<b>:"/\\|?*c.xlsx')).toBe("a_b________c.xlsx");
    expect(safeExcelFilename("nombre .xlsx")).toBe("nombre.xlsx");
    expect(safeExcelFilename("fin..xlsx")).toBe("fin.xlsx");
    expect(safeExcelFilename(`${"x".repeat(200)}.xlsx`).length).toBe(165);
  });
});
