import { query } from "@/server/db/client";
import type { Scope } from "@/server/analytics/types";
import {
  depotStockState,
  type DepotStockState,
  type WeeklyReplenishmentStatus,
  REPLENISHMENT_COVERAGE_DAYS,
  DAYS_IN_WEEK,
} from "./weekly-replenishment-rules";
import type { SupplyMode } from "@/server/supply/branch-supply-rules";
import { SQL_RUBRO_EXPRESSION } from "@/server/catalog/rubros";
import { resolveProductPresentation } from "@/server/catalog/presentations";
import { isUndefinedRelationError } from "@/server/catalog/history-cutoffs";
import { sqlSafeFedepoDateCast, sqlSafeFedepoTimestampCast } from "@/server/catalog/alegon-data-guards";
import { sqlNonMerchandiseMatch } from "@/server/catalog/non-merchandise";
import { netSalesRowSql, signedQuantitySql } from "./signed-quantity";
import { escapeLikePattern } from "@/server/validation/request";

export const WEEKLY_REPLENISHMENT_WEEKS = 6;
export const REPLENISHMENT_HISTORY_WEEKS = 104;

export const DEPOT_BRANCH_ID = 1;

export type WeeklyReplenishmentItem = {
  article_id: number;
  description: string | null;
  supplier_code: string | null;
  classification_code: string | null;
  rubro?: string | null;
  unit_measure: string | null;
  package_units?: number | null;
  presentation?: string | null;
  presentation_display?: string | null;
  is_active?: boolean;
  stock_current: number;
  stock_depot: number | null;
  depot_stock_state: DepotStockState;
  weekly_demand: number | null;
  weekly_demand_window?: number | null;
  seasonal_weekly?: number | null;
  trend_factor?: number | null;
  history_weekly_104?: number | null;
  uses_two_year_history?: boolean;
  weekly_average: number | null;
  weekly_max: number | null;
  weekly_min: number | null;
  active_weeks: number;
  base_stock?: number | null;
  pending_order_quantity?: number;
  depot_committed_quantity?: number;
  history_cutoff_date?: string | null;
  target_stock: number | null;
  suggested_quantity: number | null;
  requested_quantity: number;
  status: WeeklyReplenishmentStatus;
  supply_mode: SupplyMode;
  warnings: string[];
  fulfillment_type:
    | "INTERNAL_REPLENISHMENT_CANDIDATE"
    | "DEPOT_REVIEW_REQUIRED"
    | "SUPPLIER_PURCHASE_CANDIDATE";
};

function numberOrNull(value: string | number | null): number | null {
  return value === null ? null : Number(value);
}

export type WeeklyReplenishmentFilter =
  | "WITH_SUGGESTION"
  | "NO_SUGGESTION"
  | "REVIEW_REQUIRED"
  | "NO_DEMAND"
  | "INSUFFICIENT_HISTORY"
  | "IRREGULAR_DEMAND"
  | "ZERO_STOCK"
  | "NEGATIVE_STOCK"
  | "DEPOT_POSITIVE"
  | "DEPOT_ZERO"
  | "DEPOT_NEGATIVE"
  | "DEPOT_NO_ROW"
  | "DEPOT_NOT_POSITIVE"
  | "SUGGESTION_EXCEEDS_DEPOT"
  | "SUPPLY_DEPOT"
  | "SUPPLY_DIRECT_SUPPLIER"
  | "SUPPLY_UNDEFINED"
  | "TO_REPLENISH"
  | "INACTIVE";
export type WeeklyReplenishmentSort =
  | "SUGGESTED_DESC"
  | "DEMAND_DESC"
  | "STOCK_ASC"
  | "DEPOT_GAP_DESC"
  | "RUBRO_ASC";

const filterConditions: Record<WeeklyReplenishmentFilter, string> = {
  WITH_SUGGESTION: "status = 'SUGGESTION_AVAILABLE'",
  NO_SUGGESTION: "status = 'NO_SUGGESTION'",
  REVIEW_REQUIRED: "status IN ('NEGATIVE_STOCK', 'IRREGULAR_DEMAND')",
  NO_DEMAND: "status = 'NO_DEMAND'",
  INSUFFICIENT_HISTORY: "status = 'INSUFFICIENT_HISTORY'",
  IRREGULAR_DEMAND: "status = 'IRREGULAR_DEMAND'",
  ZERO_STOCK: "stock_current = 0",
  NEGATIVE_STOCK: "stock_current < 0",
  DEPOT_POSITIVE: "depot_stock > 0",
  DEPOT_ZERO: "depot_stock = 0",
  DEPOT_NEGATIVE: "depot_stock < 0",
  DEPOT_NO_ROW: "depot_stock IS NULL",
  DEPOT_NOT_POSITIVE: "depot_stock IS NULL OR depot_stock <= 0",
  SUGGESTION_EXCEEDS_DEPOT:
    "suggested_quantity IS NOT NULL AND depot_stock IS NOT NULL AND suggested_quantity > depot_stock",
  SUPPLY_DEPOT: "supply_mode = 'DEPOT'",
  SUPPLY_DIRECT_SUPPLIER: "supply_mode = 'DIRECT_SUPPLIER'",
  SUPPLY_UNDEFINED: "supply_mode = 'UNDEFINED'",
  TO_REPLENISH:
    "status IN ('SUGGESTION_AVAILABLE', 'NEGATIVE_STOCK') AND supply_mode IN ('DEPOT', 'UNDEFINED')",
  INACTIVE: "is_active = false",
};
const orderBy: Record<WeeklyReplenishmentSort, string> = {
  SUGGESTED_DESC: "suggested_quantity DESC NULLS LAST, description ASC",
  DEMAND_DESC: "weekly_demand DESC NULLS LAST, description ASC",
  STOCK_ASC: "stock_current ASC, description ASC",
  DEPOT_GAP_DESC:
    "(suggested_quantity - COALESCE(depot_stock, 0)) DESC NULLS LAST, description ASC",
  RUBRO_ASC:
    "CASE WHEN rubro IS NULL OR btrim(rubro) = '' OR UPPER(btrim(rubro)) IN ('SIN RUBRO', '__SIN_RUBRO__') THEN 1 ELSE 0 END ASC, LOWER(rubro) ASC, LOWER(description) ASC, article_id ASC",
};

type WeeklyReplenishmentSqlRow = {
  article_id: number;
  description: string | null;
  supplier_code: string | null;
  classification_code: string | null;
  rubro: string | null;
  unit_measure: string | null;
  bulto_raw: string | null;
  is_active: boolean;
  stock_current: string;
  depot_stock: string | null;
  weekly_demand: string;
  weekly_demand_window: string | null;
  seasonal_weekly: string | null;
  trend_factor: string | null;
  history_weekly_104: string | null;
  uses_two_year_history: boolean | null;
  weekly_average: string;
  weekly_max: string;
  weekly_min: string;
  active_weeks: string;
  base_stock: string | null;
  pending_order_quantity: string;
  depot_committed_quantity: string;
  history_cutoff_date: string | null;
  target_stock: string | null;
  suggested_quantity: string | null;
  status: WeeklyReplenishmentStatus;
  supply_mode: SupplyMode;
  total_rows: string;
};

function buildWeeklyReplenishmentQuery(params: {
  filterClause: string;
  activeClause: string;
  rubroClause: string;
  supplierClause: string;
  catalogSupplierClause?: string;
  catalogRubroClause?: string;
  catalogActiveClause?: string;
  sortClause: string;
  includeBaseStockTable: boolean;
  includeCutoffsTable: boolean;
  includeOrdersTables: boolean;
  includeOverridesTable: boolean;
}): string {
  const cutoffJoin = params.includeCutoffsTable
    ? `LEFT JOIN branch_product_history_cutoffs hc
         ON hc.organization_id = $2
        AND hc.branch_id = $4
        AND hc.article_id = (CASE WHEN btrim(m.idarti) ~ '^[0-9]{1,9}$' THEN btrim(m.idarti)::integer ELSE NULL END)`
    : "";
  const cutoffSalesFilter = params.includeCutoffsTable
    ? `AND (hc.cutoff_date IS NULL OR ${sqlSafeFedepoDateCast("m.fedepo")} >= hc.cutoff_date)`
    : "";

  const baseStockCte = params.includeBaseStockTable
    ? `, base_stock_cfg AS (
      SELECT article_id, base_stock
      FROM branch_product_base_stock
      WHERE organization_id = $2 AND branch_id = $4
        AND article_id IN (SELECT cp.article_id FROM catalog_products cp)
    )`
    : `, base_stock_cfg AS (
      SELECT NULL::integer AS article_id, NULL::numeric AS base_stock WHERE false
    )`;

  const cutoffsCte = params.includeCutoffsTable
    ? `, cutoffs_cfg AS (
      SELECT article_id, cutoff_date
      FROM branch_product_history_cutoffs
      WHERE organization_id = $2 AND branch_id = $4
        AND article_id IN (SELECT cp.article_id FROM catalog_products cp)
    )`
    : `, cutoffs_cfg AS (
      SELECT NULL::integer AS article_id, NULL::date AS cutoff_date WHERE false
    )`;

  // QA-052: pseudo-artículos de no-mercadería (VIRTUAL, ENVIO/S, CARGA, RECARGA como
  // primer token de la descripción) quedan fuera de sugerencias/pedidos/reposición.
  // article_replenishment_overrides guarda las excepciones caso por caso: true fuerza
  // inclusión aunque la regla excluya; false fuerza exclusión aunque la regla no atrape.
  const overrideJoin = params.includeOverridesTable
    ? `LEFT JOIN article_replenishment_overrides ov
         ON ov.organization_id = $2 AND ov.article_id = p.article_id`
    : "";
  const nonMerchandiseExclusion = params.includeOverridesTable
    ? `AND (
          ov.include_in_replenishment IS TRUE
          OR (
            ov.include_in_replenishment IS NOT FALSE
            AND NOT ${sqlNonMerchandiseMatch("p.payload->>'Descripcion'")}
          )
        )`
    : `AND NOT ${sqlNonMerchandiseMatch("p.payload->>'Descripcion'")}`;

  const ordersCtes = params.includeOrdersTables
    ? `, pending_orders AS (
      SELECT oi.article_id,
        SUM(
          CASE
            WHEN o.status IN ('DISPATCHED', 'PARTIALLY_RECEIVED') THEN
              GREATEST(
                0,
                COALESCE(oi.dispatched_quantity, oi.prepared_quantity, oi.approved_quantity, oi.requested_quantity) - COALESCE(oi.received_quantity, 0)
              )
            ELSE
              GREATEST(0, COALESCE(oi.approved_quantity, oi.requested_quantity))
          END
        ) AS pending_qty
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.organization_id = $2
        AND COALESCE(o.origin_branch_id, o.branch_id) = $4
        AND oi.article_id IN (SELECT cp.article_id FROM catalog_products cp)
        AND (
          o.status IN ('CONFIRMED', 'RECEIVED_BY_WAREHOUSE', 'IN_PREPARATION', 'PARTIALLY_PREPARED', 'PREPARED')
          OR (
            o.status IN ('DISPATCHED', 'PARTIALLY_RECEIVED')
            AND COALESCE(o.updated_at, o.created_at)::date >= ($1::date - interval '14 days')
            AND COALESCE(o.updated_at, o.created_at)::date <= ($1::date + interval '2 days')
          )
        )
      GROUP BY oi.article_id
    ), depot_committed AS (
      -- QA-037: stock comprometido por pedidos de OTRAS sucursales. Se excluye
      -- la sucursal consultada porque sus pendientes ya se muestran como
      -- pending_order_quantity y descuentan la sugerencia (QA-049). Como el
      -- despacho no descuenta automáticamente el saldo de depósito, los
      -- despachados siguen comprometiendo ese saldo hasta la recepción del PV.
      SELECT oi.article_id,
        SUM(
          CASE
            WHEN o.status IN ('DISPATCHED', 'PARTIALLY_RECEIVED') THEN
              GREATEST(
                0,
                COALESCE(oi.dispatched_quantity, oi.prepared_quantity, oi.approved_quantity, oi.requested_quantity) - COALESCE(oi.received_quantity, 0)
              )
            ELSE
              GREATEST(0, COALESCE(oi.approved_quantity, oi.requested_quantity))
          END
        ) AS committed_qty
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.organization_id = $2
        AND o.destination_branch_id = ${DEPOT_BRANCH_ID}
        AND COALESCE(o.origin_branch_id, o.branch_id) <> $4
        AND oi.article_id IN (SELECT cp.article_id FROM catalog_products cp)
        AND o.status IN ('CONFIRMED', 'RECEIVED_BY_WAREHOUSE', 'IN_PREPARATION', 'PARTIALLY_PREPARED', 'PREPARED', 'DISPATCHED', 'PARTIALLY_RECEIVED')
      GROUP BY oi.article_id
    )`
    : `, pending_orders AS (
      SELECT NULL::integer AS article_id, 0::numeric AS pending_qty WHERE false
    ), depot_committed AS (
      SELECT NULL::integer AS article_id, 0::numeric AS committed_qty WHERE false
    )`;

  return `
    WITH analysis_window AS (
      SELECT date_trunc('week', $1::date)::date - interval '${WEEKLY_REPLENISHMENT_WEEKS} weeks' AS from_date,
        date_trunc('week', $1::date)::date AS to_date,
        -- historia larga: las 104 semanas (2 años completos) anteriores a la semana de
        -- planeación; es la ventana más antigua de todas y contiene al resto
        (date_trunc('week', $1::date)::date - interval '${REPLENISHMENT_HISTORY_WEEKS} weeks')::date AS history_from_date,
        -- QA-026: las ventanas interanuales usan exactamente 52 semanas (364 días) hacia atrás,
        -- igual que la ventana de tendencia M3. Antes se usaba '- 1 year' calendario, que en lunes
        -- y años bisiestos queda desfasado una semana respecto del mismo día de semana del año pasado.
        (date_trunc('week', $1::date)::date - interval '364 days' - interval '${WEEKLY_REPLENISHMENT_WEEKS} weeks')::date AS yoy_from_date,
        (date_trunc('week', $1::date)::date - interval '364 days')::date AS yoy_to_date,
        -- ventana de tendencia estacional: las mismas 6 semanas del análisis, exactamente 52 semanas atrás
        (date_trunc('week', $1::date)::date - interval '${WEEKLY_REPLENISHMENT_WEEKS} weeks' - interval '364 days')::date AS ly_recent_from_date,
        (date_trunc('week', $1::date)::date - interval '364 days')::date AS ly_recent_to_date,
        -- ventana estacional futura: las semanas que tocan los días de cobertura, 52 semanas atrás
        (date_trunc('week', $1::date)::date - interval '364 days')::date AS ly_fwd_from_date,
        (date_trunc('week', ($1::date + interval '${REPLENISHMENT_COVERAGE_DAYS - 1} days')::date)::date - interval '364 days' + interval '1 week')::date AS ly_fwd_to_date
    ), forward_days AS (
      SELECT ($1::date + i)::date AS day FROM generate_series(0, ${REPLENISHMENT_COVERAGE_DAYS - 1}) AS i
    ), forward_cov AS (
      -- semanas tocadas por los días de cobertura y cuántos días caen en cada una,
      -- junto a la semana equivalente del año pasado (exactamente 52 semanas antes)
      SELECT date_trunc('week', day)::date AS week_start,
        COUNT(*) AS days,
        (date_trunc('week', day)::date - interval '364 days')::date AS ly_week_start
      FROM forward_days
      GROUP BY 1
    ), catalog_products AS (
      SELECT DISTINCT ON (p.article_id)
        p.article_id,
        p.payload->>'Descripcion' AS description,
        NULLIF(btrim(p.payload->>'Proveedor'), '') AS supplier_code,
        p.payload->>'Clasificacion' AS classification_code,
        ${SQL_RUBRO_EXPRESSION} AS rubro,
        btrim(p.payload->>'UnidadMedida') AS unit_measure,
        p.payload->>'Bulto' AS bulto_raw,
        COALESCE(NULLIF(btrim(p.payload->>'Estado'), ''), '1') = '1' AS is_active
      FROM products_raw p
      ${overrideJoin}
      WHERE p.organization_id = $2 AND p.source_id = $3 AND p.branch_id = $4 AND p.is_present
        ${nonMerchandiseExclusion}
        ${params.catalogActiveClause ?? ""}
        ${params.catalogRubroClause ?? ""}
        ${params.catalogSupplierClause ?? ""}
      ORDER BY p.article_id, p.is_present DESC
    ), sales AS (
      -- QA-026: ventas netas = facturas de venta menos notas de crédito NC_V/NC_F,
      -- la misma regla canónica del dashboard (signed-quantity.ts). Antes las NC no se
      -- descontaban: una venta anulada inflaba la demanda y disparaba falsos IRREGULAR_DEMAND.
      SELECT btrim(m.idarti)::integer AS article_id, date_trunc('week', ${sqlSafeFedepoTimestampCast("m.fedepo")})::date AS week_start, SUM(${signedQuantitySql}) AS quantity
      FROM stock_movements_raw m
      ${cutoffJoin}
      WHERE m.organization_id = $2 AND m.source_id = $3 AND m.branch_id = $4
        AND btrim(m.idarti) ~ '^[0-9]{1,9}$'
        AND btrim(m.idarti)::integer IN (SELECT cp.article_id FROM catalog_products cp)
        AND ${netSalesRowSql}
        -- fedepo es texto ISO 8601 de longitud uniforme (verificado en producción): la comparación
        -- como texto es cronológicamente equivalente. Las subconsultas escalares se evalúan una
        -- sola vez (initplan) y permiten a Postgres usar el índice btree de fedepo.
        -- Rango continuo [history_from_date, to_date): las 104 semanas de historia
        -- contienen todas las demás ventanas (análisis actual, retrospectiva año
        -- pasado, tendencia y estacional futura están dentro de los últimos 2 años).
        AND m.fedepo >= (SELECT history_from_date::text FROM analysis_window)
        AND m.fedepo < (SELECT to_date::text FROM analysis_window)
        ${cutoffSalesFilter}
      GROUP BY 1, 2
    ), weeks AS (
      SELECT generate_series(w.from_date, w.to_date - interval '1 week', interval '1 week')::date AS week_start FROM analysis_window w
    ), yoy_weeks AS (
      SELECT generate_series(w.yoy_from_date, w.yoy_to_date - interval '1 week', interval '1 week')::date AS week_start FROM analysis_window w
    ), stock_pv AS (
      SELECT article_id, SUM(saldo) AS current_stock FROM stock_levels_raw
      WHERE organization_id = $2 AND source_id = $3 AND branch_id = $4
        AND article_id IN (SELECT cp.article_id FROM catalog_products cp)
      GROUP BY article_id
    ), stock_depot AS (
      SELECT article_id, SUM(saldo) AS depot_stock FROM stock_levels_raw
      WHERE organization_id = $2 AND source_id = $5 AND branch_id = ${DEPOT_BRANCH_ID}
        AND article_id IN (SELECT cp.article_id FROM catalog_products cp)
      GROUP BY article_id
    )${baseStockCte}${cutoffsCte}${ordersCtes}, metric_grid AS (
      -- Grilla producto × semana solo para artículos con ventas en alguna de las dos ventanas.
      -- Los artículos sin ventas en ninguna ventana no necesitan fila: el LEFT JOIN desde items_base
      -- les asigna ceros, exactamente el mismo resultado que producía una fila de métricas en cero.
      SELECT grid.article_id, grid.week_start, grid.is_yoy, COALESCE(s.quantity, 0) AS quantity
      FROM (
        SELECT sa.article_id, w.week_start, false AS is_yoy
        FROM (SELECT DISTINCT article_id FROM sales) sa CROSS JOIN weeks w
        UNION ALL
        SELECT sa.article_id, yw.week_start, true AS is_yoy
        FROM (SELECT DISTINCT article_id FROM sales) sa CROSS JOIN yoy_weeks yw
      ) grid
      LEFT JOIN sales s ON s.article_id = grid.article_id AND s.week_start = grid.week_start
    ), valid_grid AS (
      -- QA-009: las semanas completamente anteriores al corte de historia del artículo
      -- no son demanda cero — son historia invalidada. Excluirlas de la grilla evita que
      -- el relleno con ceros diluya la mediana y el promedio (ej. real 30, calculado 15).
      -- Se conservan las semanas que contienen al menos un día post-corte; dentro de ellas,
      -- las semanas sin ventas sí cuentan como cero porque son demanda real observada.
      SELECT g.article_id, g.week_start, g.is_yoy, g.quantity
      FROM metric_grid g
      LEFT JOIN cutoffs_cfg gc ON gc.article_id = g.article_id
      WHERE gc.cutoff_date IS NULL OR (g.week_start + interval '1 week')::date > gc.cutoff_date
    ), metrics_agg AS (
      -- Una sola pasada de agregación calcula la tupla completa de ambas ventanas,
      -- en vez de un CTE por ventana unido con nested loop.
      SELECT article_id,
        COUNT(*) FILTER (WHERE quantity > 0 AND NOT is_yoy) AS active_weeks,
        percentile_cont(.5) WITHIN GROUP (ORDER BY quantity) FILTER (WHERE NOT is_yoy) AS weekly_demand,
        AVG(quantity) FILTER (WHERE NOT is_yoy) AS weekly_average,
        MAX(quantity) FILTER (WHERE NOT is_yoy) AS weekly_max,
        MIN(quantity) FILTER (WHERE NOT is_yoy) AS weekly_min,
        COUNT(*) FILTER (WHERE quantity > 0 AND is_yoy) AS yoy_active_weeks,
        percentile_cont(.5) WITHIN GROUP (ORDER BY quantity) FILTER (WHERE is_yoy) AS weekly_demand_yoy,
        AVG(quantity) FILTER (WHERE is_yoy) AS weekly_average_yoy,
        MAX(quantity) FILTER (WHERE is_yoy) AS weekly_max_yoy,
        MIN(quantity) FILTER (WHERE is_yoy) AS weekly_min_yoy
      FROM valid_grid
      GROUP BY article_id
    ), trend_sums AS (
      -- sumas para el factor de tendencia: últimas 6 semanas vs. las mismas 6 semanas hace un año
      SELECT s.article_id,
        COALESCE(SUM(s.quantity) FILTER (WHERE s.week_start >= w.from_date AND s.week_start < w.to_date), 0) AS cur_sum,
        COALESCE(SUM(s.quantity) FILTER (WHERE s.week_start >= w.ly_recent_from_date AND s.week_start < w.ly_recent_to_date), 0) AS ly_sum
      FROM sales s CROSS JOIN analysis_window w
      GROUP BY s.article_id
    ), seasonal_sums AS (
      -- base estacional: promedio de las ventas del año pasado en las mismas semanas que vienen,
      -- ponderado por cuántos días de cobertura caen en cada semana. Solo artículos con ventas
      -- positivas en esas semanas; los demás caen a la fórmula retrospectiva.
      SELECT s.article_id,
        SUM(s.quantity * fw.days) / ${REPLENISHMENT_COVERAGE_DAYS}::numeric AS seasonal_weekly
      FROM sales s
      JOIN forward_cov fw ON fw.ly_week_start = s.week_start
      GROUP BY s.article_id
      HAVING SUM(s.quantity) > 0
    ), history_sums AS (
      -- promedio semanal de las últimas ${REPLENISHMENT_HISTORY_WEEKS} semanas (2 años completos):
      -- respaldo para artículos sin venta reciente pero con señal estacional. Los ceros
      -- semanales cuentan; la suma neta se pisa en 0 por si las NC superan a las ventas.
      -- El denominador cuenta solo las semanas válidas: con corte de historia (QA-009)
      -- se divide por las semanas desde la semana que contiene el corte, no por 104.
      SELECT s.article_id,
        GREATEST(
          COALESCE(SUM(s.quantity) FILTER (WHERE s.week_start >= w.history_from_date AND s.week_start < w.to_date), 0),
          0
        ) / GREATEST(
          1::numeric,
          (w.to_date - GREATEST(
            w.history_from_date,
            COALESCE(date_trunc('week', cc.cutoff_date)::date, w.history_from_date)
          ))::numeric / 7
        ) AS history_weekly_104
      FROM sales s CROSS JOIN analysis_window w
      LEFT JOIN cutoffs_cfg cc ON cc.article_id = s.article_id
      GROUP BY s.article_id, w.to_date, w.history_from_date, cc.cutoff_date
    ), metrics AS (
      SELECT
        ma.article_id,
        CASE WHEN COALESCE(ma.weekly_demand_yoy, 0) > ma.weekly_demand
          THEN COALESCE(ma.yoy_active_weeks, 0)
          ELSE ma.active_weeks
        END AS active_weeks,
        -- M3 (validado por backtesting contra 3 años de ventas reales): la demanda semanal es el
        -- promedio entre la mediana retrospectiva de siempre y la previsión estacional M1
        -- (ventas del año pasado en las semanas que vienen × tendencia de este año).
        -- Sin datos del año pasado en esas semanas, se usa solo la retrospectiva.
        -- Variante de 2 años (validada por backtest lorenzo-two-years): si no vendió nada
        -- en las últimas 6 semanas pero sí hay señal estacional del año pasado en las
        -- semanas que vienen, la demanda es el promedio de los últimos 2 años completos.
        CASE
          WHEN COALESCE(ts.cur_sum, 0) = 0
            AND COALESCE(ss.seasonal_weekly, 0) > 0
            AND hs.history_weekly_104 IS NOT NULL
          THEN hs.history_weekly_104
          ELSE (
            GREATEST(ma.weekly_demand, COALESCE(ma.weekly_demand_yoy, 0))
            + COALESCE(
                ss.seasonal_weekly * (
                  CASE
                    WHEN COALESCE(ts.ly_sum, 0) > 0 AND COALESCE(ts.cur_sum, 0) > 0
                      THEN LEAST(2.0, GREATEST(0.5, ts.cur_sum / ts.ly_sum))
                    WHEN COALESCE(ts.ly_sum, 0) > 0 AND COALESCE(ts.cur_sum, 0) = 0
                      THEN 0.5
                    ELSE 1
                  END
                ),
                GREATEST(ma.weekly_demand, COALESCE(ma.weekly_demand_yoy, 0))
              )
          ) / 2
        END AS weekly_demand,
        hs.history_weekly_104 AS history_weekly_104,
        (
          COALESCE(ts.cur_sum, 0) = 0
          AND COALESCE(ss.seasonal_weekly, 0) > 0
          AND hs.history_weekly_104 IS NOT NULL
        ) AS uses_two_year_history,
        -- la mediana de la ventana ganadora, sin mezclar: se usa para detectar demanda irregular
        GREATEST(ma.weekly_demand, COALESCE(ma.weekly_demand_yoy, 0)) AS weekly_demand_window,
        ss.seasonal_weekly AS seasonal_weekly,
        CASE
          WHEN COALESCE(ts.ly_sum, 0) > 0 AND COALESCE(ts.cur_sum, 0) > 0
            THEN LEAST(2.0, GREATEST(0.5, ts.cur_sum / ts.ly_sum))
          WHEN COALESCE(ts.ly_sum, 0) > 0 AND COALESCE(ts.cur_sum, 0) = 0
            THEN 0.5
          ELSE 1
        END AS trend_factor,
        CASE WHEN COALESCE(ma.weekly_demand_yoy, 0) > ma.weekly_demand
          THEN COALESCE(ma.weekly_average_yoy, 0)
          ELSE ma.weekly_average
        END AS weekly_average,
        CASE WHEN COALESCE(ma.weekly_demand_yoy, 0) > ma.weekly_demand
          THEN COALESCE(ma.weekly_max_yoy, 0)
          ELSE ma.weekly_max
        END AS weekly_max,
        CASE WHEN COALESCE(ma.weekly_demand_yoy, 0) > ma.weekly_demand
          THEN COALESCE(ma.weekly_min_yoy, 0)
          ELSE ma.weekly_min
        END AS weekly_min
      FROM metrics_agg ma
      LEFT JOIN trend_sums ts ON ts.article_id = ma.article_id
      LEFT JOIN seasonal_sums ss ON ss.article_id = ma.article_id
      LEFT JOIN history_sums hs ON hs.article_id = ma.article_id
    ), items_base AS (
      SELECT
        p.article_id,
        p.description,
        p.supplier_code,
        p.classification_code,
        p.rubro,
        p.unit_measure,
        p.bulto_raw,
        p.is_active,
        COALESCE(sp.current_stock, 0) AS stock_current,
        sd.depot_stock,
        COALESCE(m.weekly_demand, 0) AS weekly_demand,
        COALESCE(m.weekly_demand_window, 0) AS weekly_demand_window,
        m.seasonal_weekly AS seasonal_weekly,
        m.trend_factor AS trend_factor,
        m.history_weekly_104 AS history_weekly_104,
        COALESCE(m.uses_two_year_history, false) AS uses_two_year_history,
        COALESCE(m.weekly_average, 0) AS weekly_average,
        COALESCE(m.weekly_max, 0) AS weekly_max,
        COALESCE(m.weekly_min, 0) AS weekly_min,
        COALESCE(m.active_weeks, 0) AS active_weeks,
        bs.base_stock,
        COALESCE(po.pending_qty, 0) AS pending_order_quantity,
        COALESCE(dc.committed_qty, 0) AS depot_committed_quantity,
        cc.cutoff_date::text AS history_cutoff_date,
        COALESCE(sr.supply_mode, 'UNDEFINED') AS supply_mode,
        -- QA-026: btrim defensivo — Alegón envía 'KG ' con espacios trailing, que antes no
        -- coincidía con 'KG' y el artículo continuo terminaba redondeado a entero (CEIL).
        -- QA-038: alias completos de unidades continuas (LT/LTS y mililitros incluidos).
        CASE WHEN UPPER(btrim(p.unit_measure)) IN ('KG', 'KILO', 'KILOS', 'L', 'LT', 'LTS', 'LITRO', 'LITROS', 'ML', 'MILILITRO', 'MILILITROS') THEN false ELSE true END AS is_discrete
      FROM catalog_products p
      LEFT JOIN metrics m ON m.article_id = p.article_id
      LEFT JOIN stock_pv sp ON sp.article_id = p.article_id
      LEFT JOIN stock_depot sd ON sd.article_id = p.article_id
      LEFT JOIN branch_product_supply_rules sr ON sr.organization_id = $2 AND sr.branch_id = $4 AND sr.article_id = p.article_id
      LEFT JOIN base_stock_cfg bs ON bs.article_id = p.article_id
      LEFT JOIN cutoffs_cfg cc ON cc.article_id = p.article_id
      LEFT JOIN pending_orders po ON po.article_id = p.article_id
      LEFT JOIN depot_committed dc ON dc.article_id = p.article_id
    ), target_calc AS (
      SELECT *,
        (weekly_demand * ${REPLENISHMENT_COVERAGE_DAYS}::numeric / ${DAYS_IN_WEEK}::numeric) AS demand_coverage,
        (
          active_weeks >= 3
          AND weekly_max - (CASE WHEN is_discrete THEN CEIL(weekly_demand_window) ELSE weekly_demand_window END) >= 20
          AND (
            (CASE WHEN is_discrete THEN CEIL(weekly_demand_window) ELSE weekly_demand_window END) = 0
            OR weekly_max >= (CASE WHEN is_discrete THEN CEIL(weekly_demand_window) ELSE weekly_demand_window END) * 3
          )
        ) AS irregular_demand
      FROM items_base
    ), target_resolved AS (
      SELECT *,
        CASE WHEN is_discrete THEN CEIL(demand_coverage) ELSE demand_coverage END AS demand_target_calc,
        -- QA-008: una previsión estacional positiva (ventas del año pasado en las semanas
        -- que vienen) es evidencia de demanda aunque las semanas retrospectivas hayan sido
        -- flojas o nulas — es el caso típico de inicio de temporada (Pan Dulce, Sidra).
        CASE
          WHEN base_stock IS NOT NULL THEN
            GREATEST(
              CASE WHEN (active_weeks >= 3 OR COALESCE(seasonal_weekly, 0) > 0) AND NOT irregular_demand
                THEN (CASE WHEN is_discrete THEN CEIL(demand_coverage) ELSE demand_coverage END)
                ELSE 0
              END,
              base_stock
            )
          WHEN active_weeks = 0 AND COALESCE(seasonal_weekly, 0) <= 0 THEN 0
          ELSE (CASE WHEN is_discrete THEN CEIL(demand_coverage) ELSE demand_coverage END)
        END AS effective_target
      FROM target_calc
    ), items AS (
      SELECT article_id, description, supplier_code, classification_code, rubro, unit_measure, bulto_raw, is_active,
        stock_current, depot_stock, weekly_demand, weekly_demand_window, seasonal_weekly, trend_factor,
        history_weekly_104, uses_two_year_history,
        effective_target AS target_stock_calc,
        weekly_average, weekly_max, weekly_min, active_weeks, base_stock,
        pending_order_quantity, depot_committed_quantity, history_cutoff_date,
        supply_mode, is_discrete,
        CASE
          WHEN stock_current < 0 THEN 'NEGATIVE_STOCK'
          WHEN base_stock IS NOT NULL THEN
            CASE
              WHEN active_weeks = 0 AND base_stock = 0 AND COALESCE(seasonal_weekly, 0) <= 0 THEN 'NO_DEMAND'
              WHEN irregular_demand AND GREATEST(0, stock_current) >= base_stock THEN 'IRREGULAR_DEMAND'
              WHEN (
                CASE WHEN is_discrete
                  THEN CEIL(GREATEST(0, effective_target - GREATEST(0, stock_current) - pending_order_quantity))
                  ELSE GREATEST(0, effective_target - GREATEST(0, stock_current) - pending_order_quantity)
                END
              ) > 0 THEN 'SUGGESTION_AVAILABLE'
              ELSE 'NO_SUGGESTION'
            END
          WHEN active_weeks = 0 AND COALESCE(seasonal_weekly, 0) <= 0 THEN 'NO_DEMAND'
          WHEN active_weeks < 3 AND COALESCE(seasonal_weekly, 0) <= 0 THEN 'INSUFFICIENT_HISTORY'
          WHEN irregular_demand THEN 'IRREGULAR_DEMAND'
          WHEN (
            CASE WHEN is_discrete
              THEN CEIL(GREATEST(0, effective_target - GREATEST(0, stock_current) - pending_order_quantity))
              ELSE GREATEST(0, effective_target - GREATEST(0, stock_current) - pending_order_quantity)
            END
          ) > 0 THEN 'SUGGESTION_AVAILABLE'
          ELSE 'NO_SUGGESTION'
        END AS status
      FROM target_resolved
    )
    SELECT *, COUNT(*) OVER() AS total_rows FROM (
      SELECT article_id, description, supplier_code, classification_code, rubro, unit_measure, bulto_raw, is_active,
        stock_current, depot_stock, weekly_demand, weekly_demand_window, seasonal_weekly, trend_factor, weekly_average, weekly_max, weekly_min,
        history_weekly_104, uses_two_year_history,
        active_weeks, base_stock, pending_order_quantity, depot_committed_quantity, history_cutoff_date,
        supply_mode, status,
        CASE WHEN status IN ('NEGATIVE_STOCK', 'INSUFFICIENT_HISTORY', 'IRREGULAR_DEMAND') THEN NULL
        ELSE target_stock_calc END AS target_stock,
        -- QA-049: los pedidos internos pendientes (confirmados, en preparación o despachados,
        -- todavía no recibidos por la sucursal) descuentan de la cantidad sugerida.
        CASE WHEN status IN ('NEGATIVE_STOCK', 'INSUFFICIENT_HISTORY', 'IRREGULAR_DEMAND') THEN NULL
        WHEN is_discrete THEN CEIL(GREATEST(0, target_stock_calc - GREATEST(0, stock_current) - pending_order_quantity))
        ELSE GREATEST(0, target_stock_calc - GREATEST(0, stock_current) - pending_order_quantity) END AS suggested_quantity
      FROM items
    ) decisions
    WHERE ($6::text IS NULL OR description ILIKE $6 ESCAPE '!' OR article_id::text ILIKE $6 ESCAPE '!' OR supplier_code ILIKE $6 ESCAPE '!' OR classification_code ILIKE $6 ESCAPE '!' OR rubro ILIKE $6 ESCAPE '!')
      AND ($7::text IS NULL OR status = $7)
      ${params.activeClause} ${params.filterClause} ${params.rubroClause} ${params.supplierClause}
    ORDER BY ${params.sortClause}, article_id ASC
    LIMIT $8 OFFSET $9
  `;
}

export async function getWeeklyReplenishment(options: {
  scope: Scope;
  depotSourceId: string;
  planningDate: string;
  search?: string;
  status?: WeeklyReplenishmentStatus;
  filter?: WeeklyReplenishmentFilter;
  sort?: WeeklyReplenishmentSort;
  rubro?: string;
  supplier?: string;
  includeInactive?: boolean;
  limit: number;
  offset: number;
}) {
  const filterClause = options.filter
    ? `AND (${filterConditions[options.filter]})`
    : "";
  const activeClause =
    options.filter === "INACTIVE" || options.includeInactive
      ? ""
      : "AND is_active = true";
  const sortClause = orderBy[options.sort ?? "SUGGESTED_DESC"];

  const values: unknown[] = [
    options.planningDate,
    options.scope.organizationId,
    options.scope.sourceId,
    options.scope.branchId,
    options.depotSourceId,
    options.search ? `%${escapeLikePattern(options.search)}%` : null,
    options.status ?? null,
    options.limit,
    options.offset,
  ];

  let rubroClause = "";
  let catalogRubroClause = "";
  if (
    options.rubro === "__SIN_RUBRO__" ||
    options.rubro === "SIN_RUBRO" ||
    options.rubro === "SIN RUBRO"
  ) {
    rubroClause = "AND (rubro IS NULL OR rubro = '' OR rubro = 'SIN RUBRO')";
    catalogRubroClause = `AND (${SQL_RUBRO_EXPRESSION} IS NULL OR ${SQL_RUBRO_EXPRESSION} = '' OR ${SQL_RUBRO_EXPRESSION} = 'SIN RUBRO')`;
  } else if (options.rubro) {
    values.push(options.rubro);
    rubroClause = `AND rubro = $${values.length}`;
    catalogRubroClause = `AND ${SQL_RUBRO_EXPRESSION} = $${values.length}`;
  }

  let supplierClause = "";
  let catalogSupplierClause = "";
  if (
    options.supplier === "__SIN_PROVEEDOR__" ||
    options.supplier === "SIN_PROVEEDOR" ||
    options.supplier === "SIN PROVEEDOR"
  ) {
    supplierClause = "AND (supplier_code IS NULL OR supplier_code = '' OR supplier_code = 'SIN PROVEEDOR')";
    catalogSupplierClause = "AND (NULLIF(btrim(p.payload->>'Proveedor'), '') IS NULL OR btrim(p.payload->>'Proveedor') = 'SIN PROVEEDOR')";
  } else if (options.supplier) {
    values.push(options.supplier);
    supplierClause = `AND supplier_code = $${values.length}`;
    catalogSupplierClause = `AND NULLIF(btrim(p.payload->>'Proveedor'), '') = $${values.length}`;
  }

  const catalogActiveClause =
    options.filter === "INACTIVE" || options.includeInactive
      ? ""
      : "AND COALESCE(NULLIF(btrim(p.payload->>'Estado'), ''), '1') = '1'";

  let includeBaseStockTable = true;
  let includeCutoffsTable = true;
  let includeOrdersTables = true;
  let includeOverridesTable = true;

  let result;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const sql = buildWeeklyReplenishmentQuery({
        filterClause,
        activeClause,
        rubroClause,
        supplierClause,
        catalogActiveClause,
        catalogRubroClause,
        catalogSupplierClause,
        sortClause,
        includeBaseStockTable,
        includeCutoffsTable,
        includeOrdersTables,
        includeOverridesTable,
      });
      result = await query<WeeklyReplenishmentSqlRow>(sql, values);
      break;
    } catch (error) {
      if (!isUndefinedRelationError(error)) {
        throw error;
      }
      const message = (error as Error).message ?? "";
      let changed = false;
      if (includeBaseStockTable && message.includes("branch_product_base_stock")) {
        includeBaseStockTable = false;
        changed = true;
      }
      if (includeCutoffsTable && message.includes("branch_product_history_cutoffs")) {
        includeCutoffsTable = false;
        changed = true;
      }
      if (
        includeOrdersTables &&
        (message.includes("order_items") || message.includes("orders"))
      ) {
        includeOrdersTables = false;
        changed = true;
      }
      // QA-052: si la migración 024 todavía no se aplicó, la exclusión de
      // no-mercadería sigue activa por regla pero sin excepciones manuales.
      if (includeOverridesTable && message.includes("article_replenishment_overrides")) {
        includeOverridesTable = false;
        changed = true;
      }
      if (!changed) {
        includeBaseStockTable = false;
        includeCutoffsTable = false;
        includeOrdersTables = false;
        includeOverridesTable = false;
      }
    }
  }

  if (!result) {
    throw new Error("No se pudo calcular la reposición semanal.");
  }

  let rubros: string[] = [];
  try {
    const rubrosResult = await query<{ rubro: string }>(
      `SELECT DISTINCT ${SQL_RUBRO_EXPRESSION} AS rubro
       FROM products_raw p
       WHERE p.organization_id = $1 AND p.source_id = $2 AND p.branch_id = $3 AND p.is_present
       ORDER BY rubro ASC`,
      [options.scope.organizationId, options.scope.sourceId, options.scope.branchId]
    );
    rubros = rubrosResult.rows.map((r) => r.rubro).filter(Boolean);
  } catch {
    // Graceful fallback if distinct query fails in isolated test fixtures
  }

  let suppliers: string[] = [];
  try {
    const suppliersResult = await query<{ supplier: string }>(
      `SELECT DISTINCT btrim(p.payload->>'Proveedor') AS supplier
       FROM products_raw p
       WHERE p.organization_id = $1 AND p.source_id = $2 AND p.branch_id = $3 AND p.is_present
         AND NULLIF(btrim(p.payload->>'Proveedor'), '') IS NOT NULL
       ORDER BY supplier ASC`,
      [options.scope.organizationId, options.scope.sourceId, options.scope.branchId]
    );
    suppliers = suppliersResult.rows.map((r) => r.supplier).filter(Boolean);
  } catch {
    // Graceful fallback if distinct query fails in isolated test fixtures
  }

  const branchLabel =
    options.scope.branchId === 2
      ? "Centro"
      : options.scope.branchId === 3
        ? "Jardín"
        : options.scope.branchId === 1
          ? "Depósito"
          : `Sucursal ${options.scope.branchId}`;

  return {
    planning_date: options.planningDate,
    location: {
      branch_id: options.scope.branchId,
      label: branchLabel,
    },
    window_weeks: WEEKLY_REPLENISHMENT_WEEKS,
    coverage_days: REPLENISHMENT_COVERAGE_DAYS,
    total: result.rows[0] ? Number(result.rows[0].total_rows) : 0,
    rubros,
    suppliers,
    items: result.rows.map((row): WeeklyReplenishmentItem => {
      const stockDepot = numberOrNull(row.depot_stock);
      const depotState = depotStockState(stockDepot);
      const activeWeeks = Number(row.active_weeks);
      const stockCurrent = Number(row.stock_current);
      const presentation = resolveProductPresentation({
        bulto: row.bulto_raw,
        unitMeasure: row.unit_measure,
      });
      const seasonalWeekly = numberOrNull(row.seasonal_weekly);
      const warnings = [
        ...(stockCurrent < 0 ? ["NEGATIVE_STOCK"] : []),
        ...(activeWeeks < 3 && !(seasonalWeekly !== null && seasonalWeekly > 0) ? ["INSUFFICIENT_HISTORY"] : []),
        ...(row.status === "IRREGULAR_DEMAND" ? ["IRREGULAR_DEMAND"] : []),
        depotState,
      ];
      return {
        article_id: row.article_id,
        description: row.description,
        supplier_code: row.supplier_code,
        classification_code: row.classification_code,
        rubro: row.rubro ?? null,
        unit_measure: row.unit_measure,
        package_units: presentation.packageUnits,
        presentation: presentation.presentation,
        presentation_display: presentation.displayText,
        is_active: row.is_active,
        stock_current: stockCurrent,
        stock_depot: stockDepot,
        depot_stock_state: depotState,
        weekly_demand: Number(row.weekly_demand),
        weekly_demand_window: numberOrNull(row.weekly_demand_window),
        seasonal_weekly: numberOrNull(row.seasonal_weekly),
        trend_factor: numberOrNull(row.trend_factor),
        history_weekly_104: numberOrNull(row.history_weekly_104),
        uses_two_year_history: row.uses_two_year_history === true,
        weekly_average: Number(row.weekly_average),
        weekly_max: Number(row.weekly_max),
        weekly_min: Number(row.weekly_min),
        active_weeks: activeWeeks,
        base_stock: numberOrNull(row.base_stock),
        pending_order_quantity: Number(row.pending_order_quantity ?? 0),
        depot_committed_quantity: Number(row.depot_committed_quantity ?? 0),
        history_cutoff_date: row.history_cutoff_date ?? null,
        target_stock: numberOrNull(row.target_stock),
        suggested_quantity: numberOrNull(row.suggested_quantity),
        requested_quantity: numberOrNull(row.suggested_quantity) ?? 0,
        status: row.status,
        supply_mode: row.supply_mode,
        warnings,
        fulfillment_type:
          depotState === "DEPOT_NO_ROW"
            ? "SUPPLIER_PURCHASE_CANDIDATE"
            : depotState === "DEPOT_STOCK_POSITIVE"
              ? "INTERNAL_REPLENISHMENT_CANDIDATE"
              : "DEPOT_REVIEW_REQUIRED",
      };
    }),
  };
}
