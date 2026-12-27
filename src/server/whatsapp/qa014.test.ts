import { beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/server/db/client";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock("@/server/inventory/freshness", () => ({
  getBranchProvenance: vi.fn().mockResolvedValue({
    freshnessLevel: "CURRENT",
    lastUpdatedAt: "2026-11-20T10:00:00Z",
    originalFilename: "stock.xlsx",
  }),
  getAllBranchesProvenance: vi.fn().mockResolvedValue({
    1: { freshnessLevel: "CURRENT", lastUpdatedAt: "2026-11-20T10:00:00Z", originalFilename: "dep.xlsx" },
    2: { freshnessLevel: "CURRENT", lastUpdatedAt: "2026-11-20T10:00:00Z", originalFilename: "cen.xlsx" },
    3: { freshnessLevel: "CURRENT", lastUpdatedAt: "2026-11-20T10:00:00Z", originalFilename: "jar.xlsx" },
  }),
  getServerTime: vi.fn().mockReturnValue(new Date("2026-11-21T12:00:00Z")),
  logInventoryAudit: vi.fn(),
}));

process.env.DASHBOARD_ORGANIZATION_ID = "1";

import { queryLowStock, queryDepositAvailability, queryCompleteInventory } from "./queries";

describe("QA-014: consultas del bot incompletas o incorrectas", () => {
  beforeEach(() => {
    vi.mocked(query).mockReset();
  });

  describe("queryLowStock: orden y total correctos", () => {
    it("el LIMIT se aplica sobre el orden por saldo (peores faltantes primero), no por código de artículo", async () => {
      let capturedSql = "";
      vi.mocked(query).mockImplementation(async (sql: string) => {
        if (sql.includes("stock_levels_raw")) {
          capturedSql = sql;
        }
        return { rows: [] } as any;
      });

      await queryLowStock("DEPOSITO", 1, 10, "CARAMELOS");

      expect(capturedSql).not.toBe("");
      // El deduplicado por artículo ocurre en una subconsulta; el orden final que
      // alimenta al LIMIT debe ser por saldo ascendente (los peores primero).
      const limitIndex = capturedSql.indexOf("LIMIT");
      const finalOrderIndex = capturedSql.lastIndexOf("ORDER BY", limitIndex);
      expect(finalOrderIndex).toBeGreaterThan(-1);
      const finalOrderClause = capturedSql.slice(finalOrderIndex, limitIndex).toLowerCase();
      expect(finalOrderClause).toContain("saldo");
      expect(finalOrderClause).not.toMatch(/order by sl\.article_id/);
      // No puede ser que el orden por article_id sea lo último antes del LIMIT
      // (ese era el defecto: truncaba por código y los faltantes graves quedaban afuera).
    });

    it("el total refleja el conteo real de filas coincidentes (COUNT OVER), no las filas truncadas", async () => {
      vi.mocked(query).mockImplementation(async (sql: string) => {
        if (sql.includes("stock_levels_raw") && sql.includes("JOIN products_raw")) {
          return {
            rows: [
              { article_id: 5001, description: "A", saldo: "-2", total_count: "137" },
              { article_id: 5002, description: "B", saldo: "0", total_count: "137" },
            ],
          } as any;
        }
        return { rows: [] } as any;
      });

      const result = await queryLowStock("DEPOSITO", 1, 2, "CARAMELOS");
      expect(result.total).toBe(137);
      expect(result.items).toHaveLength(2);
    });

    it("la consulta filtrada incluye COUNT(*) OVER() para conocer el total real", async () => {
      let capturedSql = "";
      vi.mocked(query).mockImplementation(async (sql: string) => {
        if (sql.includes("stock_levels_raw") && sql.includes("JOIN products_raw")) {
          capturedSql = sql;
        }
        return { rows: [] } as any;
      });

      await queryLowStock("DEPOSITO", 1, 10, "CARAMELOS");
      expect(capturedSql).toContain("COUNT(*) OVER()");
    });
  });

  describe("queryDepositAvailability: orden y total correctos", () => {
    it("el LIMIT se aplica sobre el orden por disponibilidad de depósito, no por código de artículo", async () => {
      let capturedSql = "";
      vi.mocked(query).mockImplementation(async (sql: string) => {
        if (sql.includes("depot_stock")) {
          capturedSql = sql;
        }
        return { rows: [] } as any;
      });

      await queryDepositAvailability(2, undefined, 10);

      expect(capturedSql).not.toBe("");
      const limitIndex = capturedSql.indexOf("LIMIT");
      const finalOrderIndex = capturedSql.lastIndexOf("ORDER BY", limitIndex);
      expect(finalOrderIndex).toBeGreaterThan(-1);
      const finalOrderClause = capturedSql.slice(finalOrderIndex, limitIndex).toLowerCase();
      expect(finalOrderClause).toContain("depot");
      expect(finalOrderClause).toContain("desc");
    });

    it("el total refleja el conteo real de productos disponibles, no las filas truncadas", async () => {
      vi.mocked(query).mockImplementation(async (sql: string) => {
        if (sql.includes("depot_stock")) {
          return {
            rows: [
              { article_id: 10, description: "A", rubro: null, branch_stock: "0", depot_stock: "50", total_count: "84" },
            ],
          } as any;
        }
        return { rows: [] } as any;
      });

      const result = await queryDepositAvailability(2, undefined, 1);
      expect(result.total).toBe(84);
    });
  });

  describe("inventario sin rubro", () => {
    it("el filtro 'sin rubro' compara contra 'SIN RUBRO' en mayúsculas, como produce SQL_RUBRO_EXPRESSION", async () => {
      let capturedSql = "";
      vi.mocked(query).mockImplementation(async (sql: string) => {
        if (sql.includes("stock_agg") || sql.includes("catalog AS")) {
          capturedSql = sql;
          return { rows: [] } as any;
        }
        return { rows: [] } as any;
      });

      await queryCompleteInventory({ rubro: "__SIN_RUBRO__" });

      expect(capturedSql).not.toBe("");
      expect(capturedSql).toContain("= 'SIN RUBRO'");
      expect(capturedSql).not.toContain("= 'Sin rubro'");
    });
  });
});
