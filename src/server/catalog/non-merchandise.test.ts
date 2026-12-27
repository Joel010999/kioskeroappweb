import { describe, expect, it, vi } from "vitest";
import {
  isNonMerchandiseDescription,
  normalizeDescription,
  sqlNonMerchandiseMatch,
} from "./non-merchandise";
import { query } from "@/server/db/client";
import { getWeeklyReplenishment } from "@/server/analytics/weekly-replenishment";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

describe("QA-052: detección de no-mercadería por primer token de descripción", () => {
  it("detecta los pseudo-artículos reales del ERP", () => {
    // Casos verificados en producción: 1202 ENVIOS, 2450 ENVIO, 60028 VIRTUAL, 60025 RECARGA 30
    expect(isNonMerchandiseDescription("ENVIOS")).toBe(true);
    expect(isNonMerchandiseDescription("ENVIO")).toBe(true);
    expect(isNonMerchandiseDescription("VIRTUAL")).toBe(true);
    expect(isNonMerchandiseDescription("RECARGA 30")).toBe(true);
    expect(isNonMerchandiseDescription("CARGA")).toBe(true);
    expect(isNonMerchandiseDescription("CARGA VIRTUAL")).toBe(true);
    expect(isNonMerchandiseDescription("envio")).toBe(true);
    expect(isNonMerchandiseDescription("  virtual  ")).toBe(true);
    expect(isNonMerchandiseDescription("ENVÍO")).toBe(true);
    expect(isNonMerchandiseDescription("RECARGA 50")).toBe(true);
    expect(isNonMerchandiseDescription("ENVIO  CAPITAL")).toBe(true);
  });

  it("NO atrapa mercadería real con palabras parecidas", () => {
    // Verificados en producción: cargadores y recargables son mercadería real con stock
    expect(isNonMerchandiseDescription("CARGADOR P/AUTO")).toBe(false);
    expect(isNonMerchandiseDescription("CARGADOR INALAMBRICO C RAP 15W")).toBe(false);
    expect(isNonMerchandiseDescription("SONY CARGADOR C/PILAS")).toBe(false);
    expect(isNonMerchandiseDescription("ENERGIZER RECARGABLE NH22 NBP.")).toBe(false);
    expect(isNonMerchandiseDescription("RAYOVAC RECARGABLE AA X2")).toBe(false);
    expect(isNonMerchandiseDescription("SCHICK XTREME 3 RECARGABLE")).toBe(false);
    // merchandising habitual del kiosco
    expect(isNonMerchandiseDescription("CIGARRO X")).toBe(false);
    expect(isNonMerchandiseDescription("COCA COLA 500")).toBe(false);
    expect(isNonMerchandiseDescription("")).toBe(false);
    expect(isNonMerchandiseDescription(null)).toBe(false);
    expect(isNonMerchandiseDescription(undefined)).toBe(false);
  });

  it("normaliza espacios múltiples y minúsculas de Alegón", () => {
    expect(normalizeDescription("  envio   capital ")).toBe("ENVIO CAPITAL");
    expect(isNonMerchandiseDescription("carga   virtual")).toBe(true);
  });

  it("el fragmento SQL usa el primer token en mayúsculas contra el set cerrado", () => {
    const fragment = sqlNonMerchandiseMatch("p.payload->>'Descripcion'");
    expect(fragment).toContain("split_part");
    expect(fragment).toContain("'VIRTUAL'");
    expect(fragment).toContain("'ENVIO'");
    expect(fragment).toContain("'CARGA'");
    expect(fragment).toContain("'RECARGA'");
  });
});

describe("QA-052: la SQL de reposición excluye no-mercadería con excepciones", () => {
  it("incluye el filtro de exclusión y el join de overrides en la query principal", async () => {
    const sqlLog: string[] = [];
    vi.mocked(query).mockImplementation(async (sql: string) => {
      sqlLog.push(sql);
      return { rows: [] } as never;
    });

    await getWeeklyReplenishment({
      scope: { organizationId: 1, sourceId: "pv1", branchId: 2 },
      depotSourceId: "depot1",
      planningDate: "2026-10-24",
      limit: 25,
      offset: 0,
    });

    const mainSql = sqlLog.find((s) => s.includes("total_rows")) ?? "";
    expect(mainSql).toContain("article_replenishment_overrides");
    // forzar inclusión: IS TRUE; forzar exclusión: IS NOT FALSE bloquea
    expect(mainSql).toContain("ov.include_in_replenishment IS TRUE");
    expect(mainSql).toContain("ov.include_in_replenishment IS NOT FALSE");
    expect(mainSql).toContain("split_part");
  });

  it("degrada a exclusión por regla pura si la migración 024 no está aplicada (42P01)", async () => {
    const sqlLog: string[] = [];
    let calls = 0;
    vi.mocked(query).mockImplementation(async (sql: string) => {
      sqlLog.push(sql);
      if (sql.includes("total_rows")) {
        calls += 1;
        if (calls === 1) {
          const err = new Error('relation "article_replenishment_overrides" does not exist') as Error & { code: string };
          err.code = "42P01";
          throw err;
        }
      }
      return { rows: [] } as never;
    });

    await getWeeklyReplenishment({
      scope: { organizationId: 1, sourceId: "pv1", branchId: 2 },
      depotSourceId: "depot1",
      planningDate: "2026-10-24",
      limit: 25,
      offset: 0,
    });

    const retries = sqlLog.filter((s) => s.includes("total_rows"));
    expect(retries.length).toBeGreaterThanOrEqual(2);
    // el reintento no joinea la tabla inexistente pero mantiene la exclusión por regla
    expect(retries[1]).not.toContain("article_replenishment_overrides ov");
    expect(retries[1]).toContain("split_part");
    expect(retries[1]).toContain("'VIRTUAL'");
  });
});
