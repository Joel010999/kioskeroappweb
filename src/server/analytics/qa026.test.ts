import { beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/server/db/client";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

import { getWeeklyReplenishment } from "./weekly-replenishment";
import { getSuggestions } from "./demand";

async function captureWeeklySql(): Promise<string> {
  const sqlLog: string[] = [];
  vi.mocked(query).mockImplementation(async (sql: string) => {
    sqlLog.push(sql);
    return { rows: [] } as any;
  });
  await getWeeklyReplenishment({
    scope: { organizationId: 1, sourceId: "pv1", branchId: 2 },
    depotSourceId: "depot1",
    planningDate: "2026-12-21",
    limit: 50,
    offset: 0,
  });
  return sqlLog[0];
}

async function captureDemandSql(): Promise<string> {
  const sqlLog: string[] = [];
  vi.mocked(query).mockImplementation(async (sql: string) => {
    sqlLog.push(sql);
    return { rows: [] } as any;
  });
  await getSuggestions(
    { organizationId: 1, sourceId: "pv1", branchId: 2 },
    { limit: 50, offset: 0 }
  );
  return sqlLog[0];
}

describe("QA-026: fechas interanuales, kilogramos y notas de crédito", () => {
  beforeEach(() => {
    vi.mocked(query).mockReset();
  });

  describe("ventanas interanuales alineadas a 364 días (CALC-10)", () => {
    it("la ventana yoy no usa '- 1 year' calendario (desfasaba 1 semana en lunes y bisiestos)", async () => {
      const sql = await captureWeeklySql();
      expect(sql).not.toContain("$1::date - interval '1 year'");
    });

    it("la ventana yoy se calcula como semana actual menos exactamente 364 días", async () => {
      const sql = await captureWeeklySql();
      expect(sql).toContain("interval '364 days' - interval '6 weeks'");
      expect(sql).toMatch(/yoy_to_date[\s\S]{0,20}/);
    });

    it("verificación matemática: en el lunes 2026-12-21 las ventanas yoy y ly_recent coinciden", () => {
      // date_trunc('week') de un lunes es el mismo lunes. 364 días atrás conserva el día
      // de semana; '-1 year' calendario no (2025-12-21 era domingo → truncaba al 15/12).
      const monday = new Date("2026-12-21T00:00:00Z");
      expect(monday.getUTCDay()).toBe(1); // es lunes de verdad
      const minus364 = new Date(monday.getTime() - 364 * 86_400_000);
      expect(minus364.getUTCDay()).toBe(1); // 52 semanas exactas: sigue siendo lunes
      const minus1year = new Date(monday);
      minus1year.setUTCFullYear(minus1year.getUTCFullYear() - 1);
      expect(minus1year.getUTCDay()).not.toBe(1); // el calendario NO conserva el día de semana
    });
  });

  describe("unidad 'KG ' con espacios no se redondea a entero (CALC-05)", () => {
    it("la extracción de UnidadMedida aplica btrim", async () => {
      const sql = await captureWeeklySql();
      expect(sql).toContain("btrim(p.payload->>'UnidadMedida')");
    });

    it("la comparación de unidades continuas aplica UPPER(btrim(...)) con todos los alias", async () => {
      const sql = await captureWeeklySql();
      expect(sql).toContain("UPPER(btrim(p.unit_measure)) IN ('KG', 'KILO', 'KILOS', 'L', 'LT', 'LTS', 'LITRO', 'LITROS', 'ML', 'MILILITRO', 'MILILITROS')");
    });

    it("las unidades continuas no pasan por CEIL en la sugerencia (QA-038)", async () => {
      const sql = await captureWeeklySql();
      // La rama continua de is_discrete conserva el decimal crudo; solo la discreta ceilea.
      expect(sql).toMatch(/WHEN is_discrete THEN CEIL\(GREATEST\(0, target_stock_calc/);
      expect(sql).toMatch(/ELSE GREATEST\(0, target_stock_calc - GREATEST\(0, stock_current\) - pending_order_quantity\) END AS suggested_quantity/);
    });

    it("una unidad discreta no listada sigue redondeándose (no hay falsa continua)", async () => {
      const sql = await captureWeeklySql();
      // 'UN'/'UNIDAD' no aparecen en la lista continua → is_discrete=true → CEIL.
      expect(sql).not.toContain("'UN', 'UNIDAD')");
      expect(sql).not.toMatch(/IN \([^)]*'UN'[^)]*\) THEN false/);
    });
  });

  describe("notas de crédito NC_V/NC_F descontadas (CALC-06)", () => {
    it("el motor semanal suma cantidades con signo (NC restan), no m.cantidad crudo", async () => {
      const sql = await captureWeeklySql();
      expect(sql).toContain("WHEN TRIM(m.tipomov) = 'IN' AND TRIM(m.codcom) IN ('NC_V', 'NC_F') THEN -m.cantidad");
      expect(sql).not.toContain("SUM(m.cantidad)");
    });

    it("el motor semanal incluye filas de NC en el universo de ventas", async () => {
      const sql = await captureWeeklySql();
      // El filtro de filas admite ventas VT o notas de crédito IN — no solo VT.
      expect(sql).toMatch(/\(TRIM\(m\.tipomov\) = 'VT' AND TRIM\(m\.codcom\) IN \('TICK', 'PRES', 'FACV'\)\)\s*\n?\s*OR \(TRIM\(m\.tipomov\) = 'IN'/);
    });

    it("el módulo mensual (demand.ts) también descuenta notas de crédito", async () => {
      const sql = await captureDemandSql();
      expect(sql).toContain("'NC_V', 'NC_F') THEN -m.cantidad");
      expect(sql).not.toContain("SUM(m.cantidad)");
    });

    it("los comprobantes de transferencia (HOJD/HOJC/DEVM) siguen excluidos de las ventas", async () => {
      const sql = await captureWeeklySql();
      // La regla canónica solo suma VT TICK/PRES/FACV y resta IN NC_V/NC_F;
      // las transferencias no aparecen en ninguna rama → contribución cero.
      expect(sql).not.toMatch(/codcom\) IN \('HOJD|HOJC|DEVM/);
    });
  });
});
