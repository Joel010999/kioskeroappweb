import { beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/server/db/client";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

import { getWeeklyReplenishment, REPLENISHMENT_HISTORY_WEEKS } from "./weekly-replenishment";

describe("getWeeklyReplenishment catalog completeness, cutoffs & 42P01 resilience", () => {
  beforeEach(() => {
    vi.mocked(query).mockReset();
  });

  it("anchors query on catalog_products, filters active items by default, and includes cutoff & base stock", async () => {
    const sqlLog: string[] = [];
    vi.mocked(query).mockImplementation(async (sql: string) => {
      sqlLog.push(sql);
      if (sql.includes("total_rows")) {
        return {
          rows: [
            {
              article_id: 522,
              description: "Chupetin Pop Arcor",
              supplier_code: "50350",
              classification_code: "004",
              rubro: "Caramelos",
              unit_measure: "UN",
              bulto_raw: "1",
              is_active: true,
              stock_current: "2",
              depot_stock: "40",
              weekly_demand: "0",
              weekly_average: "0",
              weekly_max: "0",
              weekly_min: "0",
              active_weeks: "0",
              base_stock: "12",
              pending_order_quantity: "3",
              depot_committed_quantity: "5",
              history_cutoff_date: "2026-10-01",
              target_stock: "12",
              suggested_quantity: "7",
              status: "SUGGESTION_AVAILABLE",
              supply_mode: "DEPOT",
              total_rows: "1",
            },
          ],
        } as any;
      }
      return { rows: [] } as any;
    });

    const result = await getWeeklyReplenishment({
      scope: { organizationId: 1, sourceId: "pv1", branchId: 2 },
      depotSourceId: "depot1",
      planningDate: "2026-10-24",
      supplier: "50350",
      limit: 50,
      offset: 0,
    });

    expect(sqlLog[0]).toContain("catalog_products AS");
    expect(sqlLog[0]).toContain("LEFT JOIN metrics m ON m.article_id = p.article_id");
    expect(sqlLog[0]).toContain("branch_product_history_cutoffs");
    expect(sqlLog[0]).toContain("COALESCE(o.origin_branch_id, o.branch_id) = $4");
    // QA-037: el comprometido de depósito es de otras sucursales e incluye
    // despachos aún no recibidos porque el saldo no se descuenta automáticamente.
    expect(sqlLog[0]).toContain("COALESCE(o.origin_branch_id, o.branch_id) <> $4");
    expect(sqlLog[0]).toContain("'DISPATCHED', 'PARTIALLY_RECEIVED'");
    expect(sqlLog[0]).not.toContain("o.dispatched_at");
    expect(sqlLog[0]).toContain("AND is_active = true");
    // QA-049: la sugerencia y el estado descuentan los pedidos pendientes (sin sumarlos al stock físico)
    expect(sqlLog[0]).not.toContain("(stock_current + pending_order_quantity)");
    expect(sqlLog[0]).toContain("GREATEST(0, stock_current)");
    expect(sqlLog[0]).toContain("GREATEST(0, target_stock_calc - GREATEST(0, stock_current) - pending_order_quantity)");
    // QA-009: las semanas pre-corte se excluyen de la grilla de métricas (no se rellenan con cero)
    expect(sqlLog[0]).toContain("valid_grid AS");
    expect(sqlLog[0]).toContain("cutoffs_cfg gc ON gc.article_id = g.article_id");
    expect(sqlLog[0]).toContain("FROM valid_grid");
    // QA-008: la evidencia estacional participa en las compuertas de decisión
    expect(sqlLog[0]).toContain("active_weeks = 0 AND COALESCE(seasonal_weekly, 0) <= 0 THEN 'NO_DEMAND'");
    expect(sqlLog[0]).toContain("active_weeks < 3 AND COALESCE(seasonal_weekly, 0) <= 0 THEN 'INSUFFICIENT_HISTORY'");
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      article_id: 522,
      supplier_code: "50350",
      is_active: true,
      base_stock: 12,
      pending_order_quantity: 3,
      depot_committed_quantity: 5,
      history_cutoff_date: "2026-10-01",
      target_stock: 12,
      suggested_quantity: 7,
      status: "SUGGESTION_AVAILABLE",
    });
  });

  it("exposes the two-year history variant in the SQL and propagates its fields", async () => {
    const sqlLog: string[] = [];
    vi.mocked(query).mockImplementation(async (sql: string) => {
      sqlLog.push(sql);
      if (sql.includes("total_rows")) {
        return {
          rows: [
            {
              article_id: 777,
              description: "Pan Dulce Artesanal",
              supplier_code: "12345",
              classification_code: "009",
              rubro: "Panificados",
              unit_measure: "UN",
              bulto_raw: "1",
              is_active: true,
              stock_current: "0",
              depot_stock: "10",
              weekly_demand: "4.2",
              weekly_demand_window: "0",
              seasonal_weekly: "6",
              trend_factor: "0.5",
              history_weekly_104: "4.2",
              uses_two_year_history: true,
              weekly_average: "0.5",
              weekly_max: "3",
              weekly_min: "0",
              active_weeks: "0",
              base_stock: null,
              pending_order_quantity: "0",
              depot_committed_quantity: "0",
              history_cutoff_date: null,
              target_stock: "12",
              suggested_quantity: "12",
              status: "SUGGESTION_AVAILABLE",
              supply_mode: "DEPOT",
              total_rows: "1",
            },
          ],
        } as any;
      }
      return { rows: [] } as any;
    });

    const result = await getWeeklyReplenishment({
      scope: { organizationId: 1, sourceId: "pv1", branchId: 2 },
      depotSourceId: "depot1",
      planningDate: "2026-10-24",
      limit: 50,
      offset: 0,
    });

    const mainSql = sqlLog[0];
    // ventana de historia de 104 semanas en analysis_window
    expect(REPLENISHMENT_HISTORY_WEEKS).toBe(104);
    expect(mainSql).toContain(`interval '${REPLENISHMENT_HISTORY_WEEKS} weeks'`);
    expect(mainSql).toContain("AS history_from_date");
    // sales lee el rango continuo [history_from_date, to_date) — ya no es un OR de ventanas
    expect(mainSql).toContain("m.fedepo >= (SELECT history_from_date::text FROM analysis_window)");
    expect(mainSql).toContain("m.fedepo < (SELECT to_date::text FROM analysis_window)");
    expect(mainSql).not.toContain("OR (m.fedepo >=");
    // history_sums: suma acotada a la ventana, piso en 0 y denominador cutoff-aware
    expect(mainSql).toContain("history_sums AS");
    expect(mainSql).toContain("s.week_start >= w.history_from_date AND s.week_start < w.to_date");
    expect(mainSql).toContain("date_trunc('week', cc.cutoff_date)");
    expect(mainSql).toContain("(w.to_date - GREATEST(");
    expect(mainSql).toContain("AS history_weekly_104");
    // CASE acotado: solo cuando no vendió en 6 semanas y hay señal estacional
    expect(mainSql).toContain("COALESCE(ts.cur_sum, 0) = 0");
    expect(mainSql).toContain("COALESCE(ss.seasonal_weekly, 0) > 0");
    expect(mainSql).toContain("hs.history_weekly_104 IS NOT NULL");
    expect(mainSql).toContain("LEFT JOIN history_sums hs");
    expect(mainSql).toContain("AS uses_two_year_history");
    // campos propagados hasta la respuesta
    expect(result.items[0]).toMatchObject({
      history_weekly_104: 4.2,
      uses_two_year_history: true,
      weekly_demand: 4.2,
    });
  });

  it("retries without unmigrated tables when PostgreSQL returns 42P01", async () => {
    let calls = 0;
    vi.mocked(query).mockImplementation(async (sql: string) => {
      if (sql.includes("total_rows")) {
        calls += 1;
        if (calls === 1) {
          const err = new Error('relation "branch_product_base_stock" does not exist') as Error & {
            code: string;
          };
          err.code = "42P01";
          throw err;
        }
        return { rows: [] } as any;
      }
      return { rows: [] } as any;
    });

    const result = await getWeeklyReplenishment({
      scope: { organizationId: 1, sourceId: "pv1", branchId: 2 },
      depotSourceId: "depot1",
      planningDate: "2026-10-24",
      filter: "INACTIVE",
      limit: 25,
      offset: 0,
    });

    expect(calls).toBe(2);
    expect(result.total).toBe(0);
    expect(result.items).toEqual([]);
  });
});

