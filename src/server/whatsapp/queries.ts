import { query } from "@/server/db/client";
import type { Period, Scope } from "@/server/analytics/types";
import { buildFreshnessWarning } from "@/server/whatsapp/freshness";
import { getAttention, getDataHealth, getOverview, getStock, getTopProducts } from "@/server/analytics/dashboard";
import { getOrder, listOrders, listWarehouseOrders } from "@/server/orders/repository";
import { DEPOT_BRANCH_ID, getWeeklyReplenishment } from "@/server/analytics/weekly-replenishment";
import { describePlanningWindow, getNextPlanningSaturday } from "@/server/analytics/weekly-replenishment-rules";
import { getSourceForBranch } from "@/server/auth/sources";
import {
  generateInventoryExcelBuffer,
  generateReplenishmentExcelBuffer,
  isEligibleForReplenishmentExcel,
  type InventoryExportItem,
  type ReplenishmentExportItem,
  type NegativeStockExportItem,
} from "@/features/excel/order-export";
import { resolveRubroName, SQL_RUBRO_EXPRESSION } from "@/server/catalog/rubros";
import { isUndefinedRelationError } from "@/server/catalog/history-cutoffs";
import { calculateProductSimilarity, expandSearchToken, resolveKnownAlias } from "@/server/catalog/fuzzy-search";
import { resolveSupplier } from "@/server/catalog/suppliers";
import {
  getAllBranchesProvenance,
  getBranchProvenance,
  getServerTime,
  logInventoryAudit,
  type BranchProvenance,
} from "@/server/inventory/freshness";
import type { BranchTarget } from "./types";

const DEFAULT_ORG_ID = 1;

/**
 * Resolves the Scope for a given branch safely, with fallback if sources table
 * is empty or during isolated tests.
 */
export async function resolveScope(branchId: number): Promise<Scope> {
  const orgId = Number(process.env.DASHBOARD_ORGANIZATION_ID || DEFAULT_ORG_ID);
  let sourceId = process.env.DASHBOARD_SOURCE_ID || `branch_${branchId}_source`;

  try {
    sourceId = await getSourceForBranch(orgId, branchId);
  } catch {
    // Fallback if not configured in sources table
  }

  return {
    organizationId: orgId,
    branchId,
    sourceId,
  };
}

export type ProductStockItem = {
  articleId: number;
  description: string;
  brand?: string;
  rubro?: string;
  bulto?: string;
  stockCentro: number | null;
  stockJardin: number | null;
  stockDepot: number | null;
  depotSnapshotDate?: string;
  depotSnapshotFilename?: string;
  isCentroCurrent?: boolean;
  isJardinCurrent?: boolean;
  isDepotCurrent?: boolean;
  centroRecorded?: boolean;
  jardinRecorded?: boolean;
  depotRecorded?: boolean;
  centroProvenance?: BranchProvenance;
  jardinProvenance?: BranchProvenance;
  depotProvenance?: BranchProvenance;
  queriedAt?: string;
};

/**
 * Queries stock of a product across all 3 locations (Depósito, Centro, Jardín)
 * or for a specific location. Employs exact, alias, and fuzzy error-tolerant matching.
 */
export async function queryProductStock(
  search: { articleId?: number; productSearch?: string },
  branchTarget: BranchTarget = "ALL",
  branchId?: number
): Promise<{ items: ProductStockItem[]; totalFound: number }> {
  const orgId = Number(process.env.DASHBOARD_ORGANIZATION_ID || DEFAULT_ORG_ID);

  // 1. Find matching products in products_raw
  let productsRes: {
    rows: Array<{
      article_id: number;
      description: string;
      brand: string | null;
      rubro: string | null;
      bulto: string | null;
    }>;
  } = { rows: [] };

  if (search.articleId !== undefined) {
    productsRes = await query<{
      article_id: number;
      description: string;
      brand: string | null;
      rubro: string | null;
      bulto: string | null;
    }>(
      `SELECT DISTINCT ON (p.article_id)
         p.article_id,
         COALESCE(p.payload->>'Descripcion', p.payload->>'ArticuloDesc', 'Artículo ' || p.article_id) AS description,
         p.payload->>'Marca' AS brand,
         p.payload->>'Rubro' AS rubro,
         p.payload->>'Bulto' AS bulto
       FROM products_raw p
       WHERE p.organization_id = $1 AND p.is_present = true AND p.article_id = $2
       ORDER BY p.article_id, p.branch_id
       LIMIT 5`,
      [orgId, search.articleId]
    );
  } else if (search.productSearch) {
    const rawSearch = search.productSearch.trim();
    const cleanSearch = rawSearch.replace(/[¿?¡!,;:"'.]/g, " ").replace(/\s+/g, " ").trim();
    const alias = resolveKnownAlias(rawSearch) || resolveKnownAlias(cleanSearch);

    // 1.1 First try: Multi-token combined matching across Marca + Descripcion
    const tokens = cleanSearch.split(/\s+/).filter((t) => t.length >= 2);
    if (tokens.length > 0 && !/[;]|--|\/\*/.test(cleanSearch)) {
      const tokenValues: unknown[] = [orgId];
      const andClauses: string[] = [];

      for (const token of tokens) {
        const expansions = expandSearchToken(token);
        const subOr: string[] = [];
        for (const exp of expansions) {
          tokenValues.push(`%${exp}%`);
          subOr.push(
            `(COALESCE(p.payload->>'Marca', '') || ' ' || COALESCE(p.payload->>'Descripcion', '')) ILIKE $${tokenValues.length}`
          );
        }
        andClauses.push(`(${subOr.join(" OR ")})`);
      }

      const multiRes = await query<{
        article_id: number;
        description: string;
        brand: string | null;
        rubro: string | null;
        bulto: string | null;
      }>(
        `SELECT DISTINCT ON (p.article_id)
           p.article_id,
           COALESCE(p.payload->>'Descripcion', p.payload->>'ArticuloDesc', 'Artículo ' || p.article_id) AS description,
           p.payload->>'Marca' AS brand,
           p.payload->>'Rubro' AS rubro,
           p.payload->>'Bulto' AS bulto
         FROM products_raw p
         WHERE p.organization_id = $1 AND p.is_present = true
           AND ${andClauses.join(" AND ")}
         ORDER BY p.article_id, p.branch_id
         LIMIT 250`,
        tokenValues
      );

      if (multiRes.rows.length > 0) {
        productsRes = multiRes;
      }
    }

    // 1.2 Try canonical alias if available and still 0 results
    if (productsRes.rows.length === 0 && alias) {
      const aliasTokens = alias.split(/\s+/).filter((t) => t.length >= 2);
      const aliasValues: unknown[] = [orgId];
      const andAliasClauses: string[] = [];

      for (const aToken of aliasTokens) {
        aliasValues.push(`%${aToken}%`);
        andAliasClauses.push(
          `(COALESCE(p.payload->>'Marca', '') || ' ' || COALESCE(p.payload->>'Descripcion', '')) ILIKE $${aliasValues.length}`
        );
      }

      const aliasRes = await query<{
        article_id: number;
        description: string;
        brand: string | null;
        rubro: string | null;
        bulto: string | null;
      }>(
        `SELECT DISTINCT ON (p.article_id)
           p.article_id,
           COALESCE(p.payload->>'Descripcion', p.payload->>'ArticuloDesc', 'Artículo ' || p.article_id) AS description,
           p.payload->>'Marca' AS brand,
           p.payload->>'Rubro' AS rubro,
           p.payload->>'Bulto' AS bulto
         FROM products_raw p
         WHERE p.organization_id = $1 AND p.is_present = true
           AND ${andAliasClauses.join(" AND ")}
         ORDER BY p.article_id, p.branch_id
         LIMIT 250`,
        aliasValues
      );

      if (aliasRes.rows.length > 0) {
        productsRes = aliasRes;
      }
    }

    // 1.3 Direct single substring fallback if still 0
    if (productsRes.rows.length === 0) {
      const directRes = await query<{
        article_id: number;
        description: string;
        brand: string | null;
        rubro: string | null;
        bulto: string | null;
      }>(
        `SELECT DISTINCT ON (p.article_id)
           p.article_id,
           COALESCE(p.payload->>'Descripcion', p.payload->>'ArticuloDesc', 'Artículo ' || p.article_id) AS description,
           p.payload->>'Marca' AS brand,
           p.payload->>'Rubro' AS rubro,
           p.payload->>'Bulto' AS bulto
         FROM products_raw p
         WHERE p.organization_id = $1 AND p.is_present = true
           AND ((COALESCE(p.payload->>'Marca', '') || ' ' || COALESCE(p.payload->>'Descripcion', '')) ILIKE $2
                OR p.article_id::text ILIKE $2)
         ORDER BY p.article_id, p.branch_id
         LIMIT 250`,
        [orgId, `%${rawSearch}%`]
      );
      if (directRes.rows.length > 0) {
        productsRes = directRes;
      }
    }

    // 1.4 If still 0, try token-based candidate search with fuzzy scoring
    if (productsRes.rows.length === 0 && !/[;]|--|\/\*/.test(rawSearch) && cleanSearch.length >= 3) {
      const broadTokens = cleanSearch.split(/\s+/).filter((t) => t.length >= 3);
      const orClauses: string[] = [];
      const tokenValues: unknown[] = [orgId];

      for (const token of broadTokens) {
        tokenValues.push(`%${token}%`);
        orClauses.push(
          `p.payload->>'Descripcion' ILIKE $${tokenValues.length} OR p.payload->>'Marca' ILIKE $${tokenValues.length}`
        );
        if (token.length >= 4) {
          tokenValues.push(`%${token.slice(0, 3)}%`);
          orClauses.push(
            `p.payload->>'Descripcion' ILIKE $${tokenValues.length} OR p.payload->>'Marca' ILIKE $${tokenValues.length}`
          );
        }
      }

      if (orClauses.length > 0) {
        const broadRes = await query<{
          article_id: number;
          description: string;
          brand: string | null;
          rubro: string | null;
          bulto: string | null;
        }>(
          `SELECT DISTINCT ON (p.article_id)
             p.article_id,
             COALESCE(p.payload->>'Descripcion', p.payload->>'ArticuloDesc', 'Artículo ' || p.article_id) AS description,
             p.payload->>'Marca' AS brand,
             p.payload->>'Rubro' AS rubro,
             p.payload->>'Bulto' AS bulto
           FROM products_raw p
           WHERE p.organization_id = $1 AND p.is_present = true
             AND (${orClauses.join(" OR ")})
           LIMIT 250`,
          tokenValues
        );

        if (broadRes.rows.length > 0) {
          const scored = broadRes.rows
            .map((p) => ({
              product: p,
              match: calculateProductSimilarity(cleanSearch, p.description, p.brand),
            }))
            .filter((item) => item.match.score >= 0.6)
            .sort((a, b) => b.match.score - a.match.score);

          if (scored.length > 0) {
            productsRes = { rows: scored.slice(0, 100).map((s) => s.product) };
          }
        }
      }
    }
  }

  if (productsRes.rows.length === 0) {
    return { items: [], totalFound: 0 };
  }

  const now = getServerTime();
  const branchesProv = await getAllBranchesProvenance(orgId, now);
  const depotProv = branchesProv[1];
  const centroProv = branchesProv[2];
  const jardinProv = branchesProv[3];

  const articleIds = productsRes.rows.map((r) => r.article_id);

  // 2. Query live stock in POS locations from stock_levels_raw
  const posStockRes = await query<{
    article_id: number;
    branch_id: number;
    saldo: string;
  }>(
    `SELECT sl.article_id, sl.branch_id, SUM(sl.saldo) AS saldo
     FROM stock_levels_raw sl
     WHERE sl.organization_id = $1 AND sl.article_id = ANY($2::integer[])
     GROUP BY sl.article_id, sl.branch_id`,
    [orgId, articleIds]
  );

  const posMap = new Map<string, number>();
  for (const row of posStockRes.rows) {
    posMap.set(`${row.article_id}_${row.branch_id}`, Number(row.saldo));
  }

  // Audit log source querying and timestamps
  logInventoryAudit({
    queryType: "STOCK_PRODUCT",
    articleIds,
    searchQuery: search.productSearch,
    sources: {
      centro: {
        status: centroProv.freshnessLevel,
        sourceUpdatedAt: centroProv.lastUpdatedAt,
        isCurrent: centroProv.freshnessLevel === "CURRENT",
      },
      jardin: {
        status: jardinProv.freshnessLevel,
        sourceUpdatedAt: jardinProv.lastUpdatedAt,
        isCurrent: jardinProv.freshnessLevel === "CURRENT",
      },
      deposito: {
        status: depotProv.freshnessLevel,
        sourceUpdatedAt: depotProv.lastUpdatedAt,
        isCurrent: depotProv.freshnessLevel === "CURRENT",
        originalFilename: depotProv.originalFilename,
      },
    },
    queriedAt: now.toISOString(),
  });

  const items: ProductStockItem[] = productsRes.rows.map((p) => {
    const hasCentro = posMap.has(`${p.article_id}_2`);
    const hasJardin = posMap.has(`${p.article_id}_3`);
    const hasDepot = posMap.has(`${p.article_id}_1`);

    const centroStock = hasCentro ? posMap.get(`${p.article_id}_2`)! : null;
    const jardinStock = hasJardin ? posMap.get(`${p.article_id}_3`)! : null;
    const depotStock = hasDepot ? posMap.get(`${p.article_id}_1`)! : null;

    return {
      articleId: p.article_id,
      description: p.description,
      brand: p.brand || undefined,
      rubro: p.rubro || undefined,
      bulto: p.bulto || undefined,
      stockCentro: branchTarget === "JARDIN" || branchTarget === "DEPOSITO" ? null : centroStock,
      stockJardin: branchTarget === "CENTRO" || branchTarget === "DEPOSITO" ? null : jardinStock,
      stockDepot:
        branchTarget === "CENTRO" || branchTarget === "JARDIN"
          ? null
          : (depotProv.freshnessLevel === "UNAVAILABLE" ? null : depotStock),
      depotSnapshotDate: depotProv.historicalSnapshot?.uploadedAt || undefined,
      depotSnapshotFilename: depotProv.historicalSnapshot?.originalFilename || undefined,
      centroProvenance: centroProv,
      jardinProvenance: jardinProv,
      depotProvenance: depotProv,
      isCentroCurrent: centroProv.freshnessLevel === "CURRENT" && hasCentro,
      isJardinCurrent: jardinProv.freshnessLevel === "CURRENT" && hasJardin,
      isDepotCurrent: depotProv.freshnessLevel === "CURRENT" && hasDepot,
      centroRecorded: hasCentro,
      jardinRecorded: hasJardin,
      depotRecorded: hasDepot,
      queriedAt: now.toISOString(),
    };
  });

  return { items, totalFound: items.length };
}

/**
 * Queries lowest stock products using existing getStock service and real branch filters.
 * Supports filtering by rubro or supplier when specified.
 * Falls back to latest processed depot snapshot if Depósito Central has no rows in stock_levels_raw.
 */
export async function queryLowStock(
  branchTarget: BranchTarget = "ALL",
  branchId?: number,
  limit = 10,
  targetRubro?: string,
  targetSupplierCode?: string
): Promise<{
  branchName: string;
  branchId: number;
  rubro?: string;
  total: number;
  items: Array<{
    articleId: number;
    description: string;
    saldo: number;
    stockStatus: "OUT_OF_STOCK" | "AVAILABLE";
  }>;
  provenance?: BranchProvenance;
  isCurrent?: boolean;
}> {
  const targetBranch =
    branchId ??
    (branchTarget === "CENTRO" ? 2 : branchTarget === "JARDIN" ? 3 : branchTarget === "DEPOSITO" ? 1 : 1);
  const branchName = targetBranch === 1 ? "Depósito Central" : targetBranch === 2 ? "Centro" : "Jardín";
  const orgId = Number(process.env.DASHBOARD_ORGANIZATION_ID || DEFAULT_ORG_ID);
  const now = getServerTime();
  const branchProv = await getBranchProvenance(targetBranch, orgId, now);

  logInventoryAudit({
    queryType: "STOCK_LOW",
    sources: {
      [branchName]: {
        status: branchProv.freshnessLevel,
        sourceUpdatedAt: branchProv.lastUpdatedAt,
        isCurrent: branchProv.freshnessLevel === "CURRENT",
        originalFilename: branchProv.originalFilename,
      },
    },
    queriedAt: now.toISOString(),
  });

  try {
    // 1. If rubro or supplier filter is requested, query stock_levels_raw with products_raw directly
    if (targetRubro || targetSupplierCode) {
      const filters: string[] = ["sl.organization_id = $1", "sl.branch_id = $2"];
      const qValues: unknown[] = [orgId, targetBranch];

      if (targetRubro) {
        qValues.push(`%${targetRubro}%`);
        filters.push(
          `(p.payload->>'Rubro' ILIKE $${qValues.length} OR p.payload->>'Clasificacion' ILIKE $${qValues.length} OR p.payload->>'Descripcion' ILIKE $${qValues.length} OR p.payload->>'Marca' ILIKE $${qValues.length})`
        );
      }
      if (targetSupplierCode) {
        qValues.push(targetSupplierCode);
        filters.push(`p.payload->>'Proveedor' = $${qValues.length}`);
      }

      qValues.push(limit);

      // QA-014: el deduplicado por artículo ocurre en la subconsulta interior; el orden
      // que alimenta al LIMIT es por saldo ascendente (peores faltantes primero) y el
      // total real de coincidencias viaja en COUNT(*) OVER() — antes se truncaba por
      // código de artículo y los faltantes graves quedaban invisibles.
      const rubroStockRes = await query<{
        article_id: number;
        description: string;
        saldo: string;
        total_count: string;
      }>(
        `SELECT article_id, description, saldo, COUNT(*) OVER() AS total_count
         FROM (
           SELECT DISTINCT ON (sl.article_id)
             sl.article_id,
             COALESCE(p.payload->>'Descripcion', 'Artículo ' || sl.article_id) AS description,
             sl.saldo
           FROM stock_levels_raw sl
           JOIN products_raw p ON p.organization_id = sl.organization_id AND p.article_id = sl.article_id AND p.branch_id = sl.branch_id
           WHERE ${filters.join(" AND ")}
           ORDER BY sl.article_id, sl.saldo ASC
         ) deduped
         ORDER BY saldo ASC, article_id ASC
         LIMIT $${qValues.length}`,
        qValues
      );

      const sortedRows = rubroStockRes.rows;
      const realTotal = rubroStockRes.rows[0] ? Number(rubroStockRes.rows[0].total_count) : 0;
      return {
        branchName,
        branchId: targetBranch,
        rubro: targetRubro,
        total: realTotal,
        items: sortedRows.map((r) => ({
          articleId: r.article_id,
          description: r.description,
          saldo: Number(r.saldo),
          stockStatus: Number(r.saldo) <= 0 ? "OUT_OF_STOCK" : "AVAILABLE",
        })),
        provenance: branchProv,
        isCurrent: branchProv.freshnessLevel === "CURRENT",
      };
    }

    const scope = await resolveScope(targetBranch);
    const stockData = await getStock(scope, { limit, offset: 0 });

    if (stockData && stockData.rows && stockData.rows.length > 0) {
      return {
        branchName,
        branchId: targetBranch,
        total: stockData.total,
        items: stockData.rows.map((r) => ({
          articleId: r.article_id,
          description: r.description ?? `Artículo ${r.article_id}`,
          saldo: r.saldo,
          stockStatus: r.stock_status,
        })),
        provenance: branchProv,
        isCurrent: branchProv.freshnessLevel === "CURRENT",
      };
    }

    return {
      branchName,
      branchId: targetBranch,
      total: 0,
      items: [],
      provenance: branchProv,
      isCurrent: branchProv.freshnessLevel === "CURRENT",
    };
  } catch {
    return {
      branchName,
      branchId: targetBranch,
      total: 0,
      items: [],
      provenance: branchProv,
      isCurrent: false,
    };
  }
}

/**
 * Queries items available in Depósito Central that are out of stock or low in a retail branch.
 * Validates freshness: if Depósito snapshot is older than threshold (e.g. 48h) or absent,
 * does NOT confirm products as available.
 */
export async function queryDepositAvailability(
  branchId: number = 2,
  rubro?: string,
  limit = 10
): Promise<{
  branchName: string;
  branchId: number;
  rubro?: string;
  total: number;
  items: Array<{
    articleId: number;
    description: string;
    branchStock: number;
    depotStock: number;
    rubro?: string;
  }>;
  depotProvenance?: BranchProvenance;
  isDepotCurrent?: boolean;
}> {
  const orgId = Number(process.env.DASHBOARD_ORGANIZATION_ID || DEFAULT_ORG_ID);
  const targetBranch = branchId === 3 ? 3 : 2;
  const branchName = targetBranch === 2 ? "Centro" : "Jardín";
  const now = getServerTime();
  const depotProv = await getBranchProvenance(1, orgId, now);

  logInventoryAudit({
    queryType: "DEPOSIT_AVAILABILITY",
    sources: {
      deposito: {
        status: depotProv.freshnessLevel,
        sourceUpdatedAt: depotProv.lastUpdatedAt,
        isCurrent: depotProv.freshnessLevel === "CURRENT",
        originalFilename: depotProv.originalFilename,
      },
    },
    queriedAt: now.toISOString(),
  });

  // Strict validation: if depot connection is outdated or missing,
  // DO NOT claim products are available in warehouse!
  if (depotProv.freshnessLevel !== "CURRENT") {
    return {
      branchName,
      branchId: targetBranch,
      rubro,
      total: 0,
      items: [],
      depotProvenance: depotProv,
      isDepotCurrent: false,
    };
  }

  try {
    const qValues: unknown[] = [orgId, targetBranch];
    let rubroFilter = "";
    if (rubro) {
      qValues.push(`%${rubro}%`);
      rubroFilter = `AND (p.payload->>'Rubro' ILIKE $${qValues.length} OR p.payload->>'Clasificacion' ILIKE $${qValues.length} OR p.payload->>'Descripcion' ILIKE $${qValues.length})`;
    }
    qValues.push(limit);

    const res = await query<{
      article_id: number;
      description: string;
      rubro: string | null;
      branch_stock: string;
      depot_stock: string;
      total_count: string;
    }>(
      `WITH depot_stock AS (
         SELECT sl.article_id, SUM(sl.saldo) AS depot_saldo
         FROM stock_levels_raw sl
         WHERE sl.organization_id = $1 AND sl.branch_id = 1
         GROUP BY sl.article_id
         HAVING SUM(sl.saldo) > 0
       ),
       branch_stock AS (
         SELECT sl.article_id, SUM(sl.saldo) AS branch_saldo
         FROM stock_levels_raw sl
         WHERE sl.organization_id = $1 AND sl.branch_id = $2
         GROUP BY sl.article_id
       )
       SELECT article_id, description, rubro, branch_stock, depot_stock, COUNT(*) OVER() AS total_count
       FROM (
         SELECT DISTINCT ON (p.article_id)
           p.article_id,
           COALESCE(p.payload->>'Descripcion', 'Artículo ' || p.article_id) AS description,
           p.payload->>'Rubro' AS rubro,
           COALESCE(bs.branch_saldo, 0) AS branch_stock,
           ds.depot_saldo AS depot_stock
         FROM depot_stock ds
         JOIN products_raw p ON p.organization_id = $1 AND p.article_id = ds.article_id AND p.is_present = true
         LEFT JOIN branch_stock bs ON bs.article_id = ds.article_id
         WHERE COALESCE(bs.branch_saldo, 0) <= 0
           ${rubroFilter}
         ORDER BY p.article_id, ds.depot_saldo DESC
       ) deduped
       ORDER BY depot_stock DESC, article_id ASC
       LIMIT $${qValues.length}`,
      qValues
    );

    // QA-014: el orden por disponibilidad y el conteo real se resuelven dentro del SQL;
    // antes el LIMIT truncaba por código de artículo y el total reportaba solo lo truncado.
    const sorted = res.rows;
    const realTotal = res.rows[0] ? Number(res.rows[0].total_count) : 0;

    return {
      branchName,
      branchId: targetBranch,
      rubro,
      total: realTotal,
      items: sorted.map((r) => ({
        articleId: r.article_id,
        description: r.description,
        branchStock: Number(r.branch_stock),
        depotStock: Number(r.depot_stock),
        rubro: r.rubro || undefined,
      })),
      depotProvenance: depotProv,
      isDepotCurrent: true,
    };
  } catch {
    return {
      branchName,
      branchId: targetBranch,
      rubro,
      total: 0,
      items: [],
      depotProvenance: depotProv,
      isDepotCurrent: false,
    };
  }
}

/**
 * Queries products out of stock or with negative stock.
 */
export async function queryStockAlerts(
  branchTarget: BranchTarget = "ALL",
  branchId?: number
): Promise<{
  branchName: string;
  negativeCount: number;
  outOfStockCount: number;
  negativeItems: Array<{ articleId: number; description: string; saldo: number }>;
  outOfStockItems: Array<{ articleId: number; description: string }>;
  provenance?: BranchProvenance;
  isCurrent?: boolean;
}> {
  const targetBranch =
    branchId ??
    (branchTarget === "CENTRO" ? 2 : branchTarget === "JARDIN" ? 3 : branchTarget === "DEPOSITO" ? 1 : 2);
  const scope = await resolveScope(targetBranch);
  const branchName = targetBranch === 1 ? "Depósito Central" : targetBranch === 2 ? "Centro" : "Jardín";
  const orgId = Number(process.env.DASHBOARD_ORGANIZATION_ID || DEFAULT_ORG_ID);

  const now = getServerTime();
  const branchProv = await getBranchProvenance(targetBranch, orgId, now);

  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000);
  const fromStr = thirtyDaysAgo.toISOString().slice(0, 10);
  const toStr = now.toISOString().slice(0, 10);

  const period: Period = {
    from: fromStr,
    to: toStr,
    toExclusive: now.toISOString().slice(0, 10),
    previousFrom: fromStr,
    previousToExclusive: toStr,
  };

  const attention = await getAttention(scope, period);

  logInventoryAudit({
    queryType: "STOCK_OUT_ALERT",
    sources: {
      [branchName]: {
        status: branchProv.freshnessLevel,
        sourceUpdatedAt: branchProv.lastUpdatedAt,
        isCurrent: branchProv.freshnessLevel === "CURRENT",
        originalFilename: branchProv.originalFilename,
      },
    },
    queriedAt: now.toISOString(),
  });

  return {
    branchName,
    negativeCount: attention.negative_stock.count,
    outOfStockCount: attention.out_of_stock.count,
    negativeItems: (attention.negative_stock.items as any[]).slice(0, 5).map((i) => ({
      articleId: Number(i.article_id),
      description: i.description ?? `Artículo ${i.article_id}`,
      saldo: Number(i.saldo),
    })),
    outOfStockItems: (attention.out_of_stock.items as any[]).slice(0, 5).map((i) => ({
      articleId: Number(i.article_id),
      description: i.description ?? `Artículo ${i.article_id}`,
    })),
    provenance: branchProv,
    isCurrent: branchProv.freshnessLevel === "CURRENT",
  };
}

/**
 * Queries weekly replenishment suggestions for Centro or Jardín.
 * Supports filtering by targetRubro and/or targetSupplierCode.
 */
export async function queryReplenishment(
  branchId: number,
  targetRubro?: string,
  targetSupplierCode?: string,
  targetSupplierName?: string
): Promise<{
  branchName: string;
  planningDate: string;
  rubro?: string;
  supplierCode?: string;
  supplierName?: string;
  items: Array<{
    articleId: number;
    description: string;
    stockCurrent: number;
    stockDepot: number | null;
    suggestedQuantity: number;
    weeklyDemand: number | null;
    status: string;
  }>;
  totalSuggested: number;
  depotProvenance?: BranchProvenance;
  isDepotCurrent?: boolean;
}> {
  const scope = await resolveScope(branchId);
  const depotScope = await resolveScope(DEPOT_BRANCH_ID);
  const orgId = Number(process.env.DASHBOARD_ORGANIZATION_ID || DEFAULT_ORG_ID);
  const now = getServerTime();
  const depotProv = await getBranchProvenance(DEPOT_BRANCH_ID, orgId, now);

  const planningDate = getNextPlanningSaturday(now);

  const replenishment = await getWeeklyReplenishment({
    scope,
    depotSourceId: depotScope.sourceId,
    planningDate,
    rubro: targetRubro,
    supplier: targetSupplierCode,
    filter: "TO_REPLENISH",
    limit: 200,
    offset: 0,
  });

  const branchName = branchId === 2 ? "Centro" : branchId === 3 ? "Jardín" : `Sucursal ${branchId}`;

  logInventoryAudit({
    queryType: "REPLENISHMENT",
    sources: {
      deposito: {
        status: depotProv.freshnessLevel,
        sourceUpdatedAt: depotProv.lastUpdatedAt,
        isCurrent: depotProv.freshnessLevel === "CURRENT",
        originalFilename: depotProv.originalFilename,
      },
    },
    queriedAt: now.toISOString(),
  });

  return {
    branchName,
    planningDate,
    rubro: targetRubro,
    supplierCode: targetSupplierCode,
    supplierName: targetSupplierName,
    items: replenishment.items.map((row) => ({
      articleId: row.article_id,
      description: row.description ?? `Artículo ${row.article_id}`,
      stockCurrent: row.stock_current,
      stockDepot: row.stock_depot,
      suggestedQuantity: row.suggested_quantity ?? 0,
      weeklyDemand: row.weekly_demand,
      status: row.status,
    })),
    totalSuggested: replenishment.total,
    depotProvenance: depotProv,
    isDepotCurrent: depotProv.freshnessLevel === "CURRENT",
  };
}

export type ReplenishmentExcelQueryInput = {
  branchId: number;
  rubro?: string;
  supplierCode?: string;
  supplierName?: string;
};

export type ReplenishmentExcelQueryResult = {
  branchName: string;
  branchId: number;
  planningDate: string;
  rubro?: string;
  supplierCode?: string;
  supplierName?: string;
  totalEligible: number;
  negativeStockCount: number;
  negativeStockProducts?: Array<{
    articleId: number;
    description: string | null;
    currentStock: number;
  }>;
  excelBuffer: Buffer | null;
  items: ReplenishmentExportItem[];
};

/**
 * Queries all replenishment items for a rubro, supplier, and/or branch without truncation (limit: 5000),
 * separates items with negative stock requiring manual review, applies mandatory export
 * eligibility rules, and generates the .xlsx binary buffer using existing export logic.
 */
export async function queryReplenishmentExcelData(
  branchIdOrOptions: number | ReplenishmentExcelQueryInput,
  rubroOrOptions?: string | { supplierCode?: string; supplierName?: string; rubro?: string },
  maybeSupplierCode?: string,
  maybeSupplierName?: string
): Promise<ReplenishmentExcelQueryResult> {
  let branchId: number;
  let rubro: string | undefined;
  let supplierCode: string | undefined;
  let supplierName: string | undefined;

  if (typeof branchIdOrOptions === "object") {
    branchId = branchIdOrOptions.branchId;
    rubro = branchIdOrOptions.rubro;
    supplierCode = branchIdOrOptions.supplierCode;
    supplierName = branchIdOrOptions.supplierName;
  } else {
    branchId = branchIdOrOptions;
    if (typeof rubroOrOptions === "string") {
      rubro = rubroOrOptions;
      supplierCode = maybeSupplierCode;
      supplierName = maybeSupplierName;
    } else if (rubroOrOptions && typeof rubroOrOptions === "object") {
      rubro = rubroOrOptions.rubro;
      supplierCode = rubroOrOptions.supplierCode;
      supplierName = rubroOrOptions.supplierName;
    }
  }

  const scope = await resolveScope(branchId);
  const depotScope = await resolveScope(DEPOT_BRANCH_ID);
  const now = getServerTime();
  const planningDate = getNextPlanningSaturday(now);
  const branchName = branchId === 2 ? "Centro" : branchId === 3 ? "Jardín" : `Sucursal ${branchId}`;

  // Query all items for this rubro/supplier across all pages without silent truncation
  const replenishment = await getWeeklyReplenishment({
    scope,
    depotSourceId: depotScope.sourceId,
    planningDate,
    rubro: rubro ? rubro : undefined,
    supplier: supplierCode ? supplierCode : undefined,
    filter: "TO_REPLENISH",
    limit: 5000,
    offset: 0,
  });

  let negativeStockCount = 0;
  const negativeStockProducts: Array<{
    articleId: number;
    description: string | null;
    currentStock: number;
  }> = [];
  const negativeStockExportItems: NegativeStockExportItem[] = [];
  const eligibleExportItems: ReplenishmentExportItem[] = [];
  const seen = new Set<number>();

  for (const item of replenishment.items) {
    if (seen.has(item.article_id)) continue;
    seen.add(item.article_id);

    const resolvedRubro = resolveRubroName(item.classification_code, item.rubro) || rubro || "Sin rubro";

    // Negative stock tracking: do NOT fabricate quantities for negative stock products
    if (item.stock_current < 0 || item.status === "NEGATIVE_STOCK") {
      negativeStockCount++;
      negativeStockProducts.push({
        articleId: item.article_id,
        description: item.description,
        currentStock: item.stock_current,
      });
      negativeStockExportItems.push({
        article_id: item.article_id,
        description: item.description,
        current_stock: item.stock_current,
        rubro: resolvedRubro,
        supplier_code: item.supplier_code,
        stock_depot: item.stock_depot,
        weekly_demand: item.weekly_demand,
      });
    }

    // Differentiate clearly: requested_quantity is the intended order quantity,
    // which for initial suggestion equals suggested_quantity (or 0 if negative/null)
    const requested = item.requested_quantity > 0 ? item.requested_quantity : (item.suggested_quantity ?? 0);

    // Apply mandatory export eligibility rule: incluirEnExcel = seleccionado && cantidadSolicitada > 0
    if (
      isEligibleForReplenishmentExcel({
        selected: true,
        requestedQuantity: requested,
      })
    ) {
      eligibleExportItems.push({
        article_id: item.article_id,
        description: item.description,
        rubro: resolvedRubro,
        classification_code: item.classification_code,
        stock_current: item.stock_current,
        stock_depot: item.stock_depot,
        suggested_quantity: item.suggested_quantity,
        requested_quantity: requested,
        supply_mode: item.supply_mode,
        supplier_code: item.supplier_code,
        unit_measure: item.unit_measure,
        package_units: item.package_units,
        presentation: item.presentation,
        presentation_display: item.presentation_display,
        selected: true,
      });
    }
  }

  let excelBuffer: Buffer | null = null;
  if (eligibleExportItems.length > 0 || negativeStockExportItems.length > 0) {
    let title = "Reposición Semanal";
    if (rubro && supplierCode) {
      const dispRubro = rubro === "__SIN_RUBRO__" ? "Sin rubro" : rubro;
      title = `Pedido a Depósito - ${dispRubro} (${supplierName || supplierCode})`;
    } else if (supplierCode) {
      title = `Pedido a Depósito - Proveedor ${supplierName || supplierCode}`;
    } else if (rubro) {
      title = `Pedido a Depósito - ${rubro === "__SIN_RUBRO__" ? "Sin rubro" : rubro}`;
    }

    excelBuffer = generateReplenishmentExcelBuffer({
      items: eligibleExportItems,
      branchLabel: branchName,
      planningDate,
      title,
      negativeStockItems: negativeStockExportItems,
    });
  }

  return {
    branchName,
    branchId,
    planningDate,
    rubro: rubro ? (rubro === "__SIN_RUBRO__" ? "Sin rubro" : rubro) : undefined,
    supplierCode,
    supplierName,
    totalEligible: eligibleExportItems.length,
    negativeStockCount,
    negativeStockProducts,
    excelBuffer,
    items: eligibleExportItems,
  };
}

/**
 * Queries detailed order information by order number or ID.
 */
export async function queryOrderDetail(orderNumber: number) {
  const depotScope = await resolveScope(DEPOT_BRANCH_ID);
  return getOrder(depotScope, orderNumber);
}

/**
 * Queries recent orders.
 */
export async function queryRecentOrders(
  branchTarget: BranchTarget = "ALL",
  branchId?: number,
  limit = 5
) {
  if (branchTarget === "DEPOSITO" || branchId === 1) {
    const scope = await resolveScope(DEPOT_BRANCH_ID);
    return listWarehouseOrders({ organizationId: scope.organizationId ?? null, limit, offset: 0 });
  }

  if (branchId !== undefined) {
    const scope = await resolveScope(branchId);
    return listOrders(scope, { limit, offset: 0 });
  }

  // All: return warehouse unified view
  const scope = await resolveScope(DEPOT_BRANCH_ID);
  return listWarehouseOrders({ organizationId: scope.organizationId ?? null, limit, offset: 0 });
}

/**
 * Queries pending orders across the organization.
 */
export async function queryPendingOrders() {
  const scope = await resolveScope(DEPOT_BRANCH_ID);
  const summary = await listWarehouseOrders({ organizationId: scope.organizationId ?? null, limit: 10, offset: 0 });
  const pendingOrders = summary.rows.filter(
    (o) => o.status === "CONFIRMED" || o.status === "IN_PREPARATION" || o.status === "DISPATCHED"
  );

  return {
    summary: summary.summary,
    orders: pendingOrders.slice(0, 6),
  };
}

/**
 * Queries supplier information for a product.
 */
export async function queryProductSupplier(search: { articleId?: number; productSearch?: string }) {
  const orgId = Number(process.env.DASHBOARD_ORGANIZATION_ID || DEFAULT_ORG_ID);
  const values: unknown[] = [orgId];
  let where = "p.organization_id = $1 AND p.is_present = true";

  if (search.articleId !== undefined) {
    values.push(search.articleId);
    where += ` AND p.article_id = $${values.length}`;
  } else if (search.productSearch) {
    values.push(`%${search.productSearch}%`);
    where += ` AND (p.payload->>'Descripcion' ILIKE $${values.length} OR p.article_id::text ILIKE $${values.length})`;
  }

  const res = await query<{
    article_id: number;
    description: string;
    supplier_code: string | null;
    supplier_name: string | null;
    brand: string | null;
    rubro: string | null;
  }>(
    `SELECT DISTINCT ON (p.article_id)
       p.article_id,
       COALESCE(p.payload->>'Descripcion', p.payload->>'ArticuloDesc', 'Artículo ' || p.article_id) AS description,
       p.payload->>'Proveedor' AS supplier_code,
       s.name AS supplier_name,
       p.payload->>'Marca' AS brand,
       p.payload->>'Rubro' AS rubro
     FROM products_raw p
     LEFT JOIN suppliers s ON s.external_code = btrim(p.payload->>'Proveedor') AND s.organization_id = p.organization_id
     WHERE ${where}
     LIMIT 5`,
    values
  );

  return res.rows;
}

/**
 * Queries products associated with a specific supplier name or code.
 * Leverages resolveSupplier to map brand names (e.g. Arcor, Baggio, Marlboro)
 * to numeric supplier codes and query real product catalog data.
 */
export async function querySupplierProducts(supplierSearch: string) {
  const orgId = Number(process.env.DASHBOARD_ORGANIZATION_ID || DEFAULT_ORG_ID);
  const resolved = resolveSupplier(supplierSearch);

  let targetCode: string | null = null;
  let targetName: string = supplierSearch;

  if (resolved.status === "EXACT") {
    targetCode = resolved.supplier.code;
    targetName = resolved.supplier.name;
  } else if (/^\d+$/.test(supplierSearch.trim())) {
    targetCode = supplierSearch.trim();
  }

  const values: unknown[] = [orgId];
  let whereSupplier = "";

  if (targetCode) {
    values.push(targetCode);
    const codeIdx = values.length;
    values.push(`%${targetName}%`);
    const nameIdx = values.length;
    whereSupplier = `(p.payload->>'Proveedor' = $${codeIdx} OR s.external_code = $${codeIdx} OR s.name ILIKE $${nameIdx} OR p.payload->>'Marca' ILIKE $${nameIdx})`;
  } else {
    values.push(`%${supplierSearch}%`);
    const searchIdx = values.length;
    whereSupplier = `(s.name ILIKE $${searchIdx} OR s.external_code ILIKE $${searchIdx} OR p.payload->>'Proveedor' ILIKE $${searchIdx} OR p.payload->>'Marca' ILIKE $${searchIdx})`;
  }

  const res = await query<{
    article_id: number;
    description: string;
    supplier_code: string | null;
    supplier_name: string | null;
    brand: string | null;
  }>(
    `SELECT DISTINCT ON (p.article_id)
       p.article_id,
       COALESCE(p.payload->>'Descripcion', p.payload->>'ArticuloDesc', 'Artículo ' || p.article_id) AS description,
       p.payload->>'Proveedor' AS supplier_code,
       s.name AS supplier_name,
       p.payload->>'Marca' AS brand,
       p.payload->>'Rubro' AS rubro,
       COALESCE(NULLIF(btrim(p.payload->>'Estado'), ''), '1') = '1' AS is_active
     FROM products_raw p
     LEFT JOIN suppliers s ON s.external_code = btrim(p.payload->>'Proveedor') AND s.organization_id = p.organization_id
     WHERE p.organization_id = $1 AND p.is_present = true
       AND COALESCE(NULLIF(btrim(p.payload->>'Estado'), ''), '1') = '1'
       AND ${whereSupplier}
     ORDER BY p.article_id, p.branch_id
     LIMIT 250`,
    values
  );

  return res.rows;
}

export type InventoryReportItem = {
  articleId: number;
  description: string;
  brand?: string;
  rubro: string;
  supplierCode?: string;
  supplierName?: string;
  isActive: boolean;
  unitMeasure?: string;
  bulto?: string;
  stockCentro: number | null;
  stockJardin: number | null;
  stockDepot: number | null;
  baseStockCentro: number | null;
  baseStockJardin: number | null;
};

export type CompleteInventoryResult = {
  branchTarget: BranchTarget;
  branchName: string;
  rubro?: string;
  supplierCode?: string;
  supplierName?: string;
  total: number;
  items: InventoryReportItem[];
  queriedAt: string;
  centroProvenance?: BranchProvenance;
  jardinProvenance?: BranchProvenance;
  depotProvenance?: BranchProvenance;
};

function buildCompleteInventorySql(options: {
  whereClauses: string[];
  includeBaseStock: boolean;
  limitParam: string;
}): string {
  const baseStockCte = options.includeBaseStock
    ? `base_stock_agg AS (
      SELECT article_id,
        MAX(CASE WHEN branch_id = 2 THEN base_stock END) AS base_stock_centro,
        MAX(CASE WHEN branch_id = 3 THEN base_stock END) AS base_stock_jardin
      FROM branch_product_base_stock
      WHERE organization_id = $1
      GROUP BY article_id
    )`
    : `base_stock_agg AS (
      SELECT NULL::integer AS article_id, NULL::numeric AS base_stock_centro, NULL::numeric AS base_stock_jardin WHERE false
    )`;

  return `
    WITH catalog AS (
      SELECT DISTINCT ON (p.article_id)
        p.article_id,
        COALESCE(p.payload->>'Descripcion', p.payload->>'ArticuloDesc', 'Artículo ' || p.article_id) AS description,
        p.payload->>'Marca' AS brand,
        ${SQL_RUBRO_EXPRESSION} AS rubro,
        NULLIF(btrim(p.payload->>'Proveedor'), '') AS supplier_code,
        p.payload->>'UnidadMedida' AS unit_measure,
        p.payload->>'Bulto' AS bulto,
        COALESCE(NULLIF(btrim(p.payload->>'Estado'), ''), '1') = '1' AS is_active
      FROM products_raw p
      WHERE ${options.whereClauses.join(" AND ")}
      ORDER BY p.article_id, p.is_present DESC, p.branch_id ASC
    ),
    stock_agg AS (
      SELECT
        sl.article_id,
        MAX(CASE WHEN sl.branch_id = 2 THEN sl.saldo END) AS stock_centro_single,
        SUM(CASE WHEN sl.branch_id = 2 THEN sl.saldo ELSE 0 END) AS stock_centro_sum,
        COUNT(*) FILTER (WHERE sl.branch_id = 2) AS has_centro,
        SUM(CASE WHEN sl.branch_id = 3 THEN sl.saldo ELSE 0 END) AS stock_jardin_sum,
        COUNT(*) FILTER (WHERE sl.branch_id = 3) AS has_jardin,
        SUM(CASE WHEN sl.branch_id = 1 THEN sl.saldo ELSE 0 END) AS stock_depot_sum,
        COUNT(*) FILTER (WHERE sl.branch_id = 1) AS has_depot
      FROM stock_levels_raw sl
      WHERE sl.organization_id = $1
      GROUP BY sl.article_id
    ),
    ${baseStockCte}
    SELECT
      c.article_id,
      c.description,
      c.brand,
      c.rubro,
      c.supplier_code,
      s.name AS supplier_name,
      c.unit_measure,
      c.bulto,
      c.is_active,
      CASE WHEN COALESCE(sa.has_centro, 0) > 0 THEN sa.stock_centro_sum ELSE NULL END AS stock_centro,
      CASE WHEN COALESCE(sa.has_jardin, 0) > 0 THEN sa.stock_jardin_sum ELSE NULL END AS stock_jardin,
      CASE WHEN COALESCE(sa.has_depot, 0) > 0 THEN sa.stock_depot_sum ELSE NULL END AS stock_depot,
      bs.base_stock_centro,
      bs.base_stock_jardin
    FROM catalog c
    LEFT JOIN stock_agg sa ON sa.article_id = c.article_id
    LEFT JOIN base_stock_agg bs ON bs.article_id = c.article_id
    LEFT JOIN suppliers s ON s.organization_id = $1 AND s.external_code = c.supplier_code
    ORDER BY c.rubro ASC, c.description ASC, c.article_id ASC
    LIMIT ${options.limitParam}
  `;
}

/**
 * Queries full inventory across Centro, Jardín, and/or Depósito Central,
 * supporting filtering by rubro, supplier (code or name/brand), and active status.
 */
export async function queryCompleteInventory(options: {
  branchTarget?: BranchTarget;
  branchId?: number;
  rubro?: string;
  supplierCode?: string;
  supplierName?: string;
  supplierSearch?: string;
  includeInactive?: boolean;
  limit?: number;
}): Promise<CompleteInventoryResult> {
  const orgId = Number(process.env.DASHBOARD_ORGANIZATION_ID || DEFAULT_ORG_ID);
  const now = getServerTime();
  const branchTarget: BranchTarget =
    options.branchTarget ??
    (options.branchId === 1
      ? "DEPOSITO"
      : options.branchId === 2
      ? "CENTRO"
      : options.branchId === 3
      ? "JARDIN"
      : "ALL");
  const branchName =
    branchTarget === "CENTRO"
      ? "Centro"
      : branchTarget === "JARDIN"
      ? "Jardín"
      : branchTarget === "DEPOSITO"
      ? "Depósito Central"
      : "Centro, Jardín y Depósito";

  const whereClauses: string[] = ["p.organization_id = $1", "p.is_present = true"];
  const values: unknown[] = [orgId];

  if (!options.includeInactive) {
    whereClauses.push("COALESCE(NULLIF(btrim(p.payload->>'Estado'), ''), '1') = '1'");
  }

  if (options.branchId === 2 || options.branchId === 3) {
    values.push(options.branchId);
    whereClauses.push(`p.branch_id = $${values.length}`);
  }

  if (options.rubro) {
    if (
      options.rubro === "__SIN_RUBRO__" ||
      (options.rubro ?? "").trim().toUpperCase() === "SIN RUBRO"
    ) {
      // QA-014: SQL_RUBRO_EXPRESSION produce 'SIN RUBRO' en mayúsculas; comparar contra
      // 'Sin rubro' nunca matcheaba (el = de Postgres es case-sensitive) y el inventario
      // de artículos sin rubro siempre salía en cero.
      whereClauses.push(`(${SQL_RUBRO_EXPRESSION} = 'SIN RUBRO')`);
    } else {
      values.push(options.rubro);
      const rIdx = values.length;
      values.push(`%${options.rubro}%`);
      const rLikeIdx = values.length;
      whereClauses.push(
        `(${SQL_RUBRO_EXPRESSION} ILIKE $${rLikeIdx} OR ${SQL_RUBRO_EXPRESSION} = $${rIdx} OR p.payload->>'Rubro' ILIKE $${rLikeIdx} OR p.payload->>'Clasificacion' ILIKE $${rLikeIdx})`
      );
    }
  }

  const effectiveSupplierSearch = options.supplierCode || options.supplierName || options.supplierSearch;
  let resolvedCode = options.supplierCode;
  let resolvedName = options.supplierName;
  if (!resolvedCode && effectiveSupplierSearch) {
    const resolved = resolveSupplier(effectiveSupplierSearch);
    if (resolved.status === "EXACT") {
      resolvedCode = resolved.supplier.code;
      resolvedName = resolved.supplier.name;
    } else if (/^\d+$/.test(effectiveSupplierSearch.trim())) {
      resolvedCode = effectiveSupplierSearch.trim();
    }
  }

  if (resolvedCode) {
    values.push(resolvedCode);
    whereClauses.push(`btrim(p.payload->>'Proveedor') = $${values.length}`);
  } else if (effectiveSupplierSearch) {
    values.push(`%${effectiveSupplierSearch}%`);
    const sIdx = values.length;
    whereClauses.push(
      `(btrim(p.payload->>'Proveedor') ILIKE $${sIdx} OR p.payload->>'Marca' ILIKE $${sIdx} OR EXISTS (
        SELECT 1 FROM suppliers sup
        WHERE sup.organization_id = p.organization_id
          AND sup.external_code = btrim(p.payload->>'Proveedor')
          AND sup.name ILIKE $${sIdx}
      ))`
    );
  }

  const maxRows = options.limit ?? 5000;
  values.push(maxRows);
  const limitParam = `$${values.length}`;

  type InventorySqlRow = {
    article_id: number;
    description: string;
    brand: string | null;
    rubro: string;
    supplier_code: string | null;
    supplier_name: string | null;
    unit_measure: string | null;
    bulto: string | null;
    is_active: boolean;
    stock_centro: string | null;
    stock_jardin: string | null;
    stock_depot: string | null;
    base_stock_centro: string | null;
    base_stock_jardin: string | null;
  };

  let res: { rows: InventorySqlRow[] };
  try {
    res = await query<InventorySqlRow>(
      buildCompleteInventorySql({ whereClauses, includeBaseStock: true, limitParam }),
      values
    );
  } catch (error) {
    if (!isUndefinedRelationError(error)) {
      throw error;
    }
    res = await query<InventorySqlRow>(
      buildCompleteInventorySql({ whereClauses, includeBaseStock: false, limitParam }),
      values
    );
  }

  const branchesProv = await getAllBranchesProvenance(orgId, now);

  logInventoryAudit({
    queryType: "COMPLETE_INVENTORY",
    searchQuery: [options.rubro, resolvedCode || effectiveSupplierSearch].filter(Boolean).join(" | "),
    articleIds: res.rows.slice(0, 50).map((r) => r.article_id),
    sources: {
      centro: {
        status: branchesProv[2].freshnessLevel,
        sourceUpdatedAt: branchesProv[2].lastUpdatedAt,
        isCurrent: branchesProv[2].freshnessLevel === "CURRENT",
      },
      jardin: {
        status: branchesProv[3].freshnessLevel,
        sourceUpdatedAt: branchesProv[3].lastUpdatedAt,
        isCurrent: branchesProv[3].freshnessLevel === "CURRENT",
      },
      deposito: {
        status: branchesProv[1].freshnessLevel,
        sourceUpdatedAt: branchesProv[1].lastUpdatedAt,
        isCurrent: branchesProv[1].freshnessLevel === "CURRENT",
        originalFilename: branchesProv[1].originalFilename,
      },
    },
    queriedAt: now.toISOString(),
  });

  const items: InventoryReportItem[] = res.rows.map((r) => ({
    articleId: r.article_id,
    description: r.description,
    brand: r.brand ?? undefined,
    rubro: r.rubro || "Sin rubro",
    supplierCode: r.supplier_code ?? undefined,
    supplierName: r.supplier_name ?? resolvedName ?? undefined,
    isActive: Boolean(r.is_active),
    unitMeasure: r.unit_measure ?? undefined,
    bulto: r.bulto ?? undefined,
    stockCentro:
      branchTarget === "JARDIN" || branchTarget === "DEPOSITO"
        ? null
        : r.stock_centro === null
        ? null
        : Number(r.stock_centro),
    stockJardin:
      branchTarget === "CENTRO" || branchTarget === "DEPOSITO"
        ? null
        : r.stock_jardin === null
        ? null
        : Number(r.stock_jardin),
    stockDepot:
      branchTarget === "CENTRO" || branchTarget === "JARDIN"
        ? null
        : r.stock_depot === null
        ? null
        : Number(r.stock_depot),
    baseStockCentro:
      branchTarget === "JARDIN" || branchTarget === "DEPOSITO"
        ? null
        : r.base_stock_centro === null
        ? null
        : Number(r.base_stock_centro),
    baseStockJardin:
      branchTarget === "CENTRO" || branchTarget === "DEPOSITO"
        ? null
        : r.base_stock_jardin === null
        ? null
        : Number(r.base_stock_jardin),
  }));

  return {
    branchTarget,
    branchName,
    rubro: options.rubro,
    supplierCode: resolvedCode,
    supplierName: resolvedCode || effectiveSupplierSearch ? (resolvedName || items[0]?.supplierName) : undefined,
    total: items.length,
    items,
    queriedAt: now.toISOString(),
    centroProvenance: branchesProv[2],
    jardinProvenance: branchesProv[3],
    depotProvenance: branchesProv[1],
  };
}

export async function queryInventoryExcelData(options: {
  branchTarget?: BranchTarget;
  branchId?: number;
  rubro?: string;
  supplierCode?: string;
  supplierName?: string;
  supplierSearch?: string;
  includeInactive?: boolean;
}) {
  const report = await queryCompleteInventory({ ...options, limit: 15000 });
  if (report.items.length === 0) {
    return {
      ...report,
      excelBuffer: null as Buffer | null,
    };
  }

  const scopeParts: string[] = [];
  if (report.rubro) scopeParts.push(`Rubro: ${report.rubro}`);
  if (report.supplierName || report.supplierCode) {
    scopeParts.push(`Proveedor: ${report.supplierName || report.supplierCode}`);
  }
  const scopeDescription = scopeParts.length > 0 ? scopeParts.join(" · ") : "Catálogo completo";

  const exportItems: InventoryExportItem[] = report.items.map((item) => ({
    article_id: item.articleId,
    description: item.description,
    brand: item.brand,
    rubro: item.rubro,
    supplier_code: item.supplierCode,
    supplier_name: item.supplierName,
    is_active: item.isActive,
    unit_measure: item.unitMeasure,
    bulto: item.bulto,
    stock_centro: item.stockCentro,
    stock_jardin: item.stockJardin,
    stock_depot: item.stockDepot,
    base_stock_centro: item.baseStockCentro,
    base_stock_jardin: item.baseStockJardin,
  }));

  const excelBuffer = generateInventoryExcelBuffer({
    items: exportItems,
    branchLabel: report.branchName,
    scopeDescription,
    generatedAt: report.queriedAt,
  });

  return {
    ...report,
    excelBuffer,
  };
}

/**
 * Queries period overview (units, movements, variation) for a branch or all branches.
 */
export async function queryPeriodOverview(period: Period, branchId?: number) {
  const targetBranch = branchId ?? 2; // Default to Centro if ALL, or query Centro
  const scope = await resolveScope(targetBranch);
  const overview = await getOverview(scope, period);
  const health = await getDataHealth(scope);
  const freshnessWarning = buildFreshnessWarning({
    periodFrom: period.from,
    periodTo: period.to,
    lastMovementAt: health.last_movement,
    lastReceivedAt: health.last_received_at,
  });

  return {
    branchName: targetBranch === 2 ? "Centro" : targetBranch === 3 ? "Jardín" : "Depósito",
    periodLabel: `${period.from} al ${period.to}`,
    freshnessWarning,
    ...overview,
  };
}

/**
 * Queries top products sold during a period.
 */
export async function queryTopProductsMetrics(period: Period, branchId?: number, limit = 5) {
  const targetBranch = branchId ?? 2;
  const scope = await resolveScope(targetBranch);
  const products = await getTopProducts(scope, period, limit);

  return {
    branchName: targetBranch === 2 ? "Centro" : targetBranch === 3 ? "Jardín" : "Depósito",
    products,
  };
}

/**
 * Queries data health and synchronization status.
 */
export async function querySystemHealthStatus(branchId = 2) {
  const scope = await resolveScope(branchId);
  return getDataHealth(scope);
}

// ---- EXPLAIN_SUGGESTION: explicación del porqué de una sugerencia ----

import { explainReplenishmentItem, formatQuantityWithPackage } from "@/server/analytics/explain-replenishment";
import { findExplainProductMatch, buildQuantityContrast } from "@/server/whatsapp/explain-product-matcher";

export type ExplainSuggestionCandidate = {
  articleId: number;
  description: string;
  suggestedQuantity: number | null;
  packageUnits: number | null;
};

export async function queryExplainSuggestion(
  params: { productSearch?: string; articleId?: number; mentionedQuantity?: number },
  branchId: number,
): Promise<
  | { found: true; explanation: string; description: string }
  | { found: false; reason: "AMBIGUOUS" | "NOT_FOUND"; candidates?: ExplainSuggestionCandidate[] }
> {
  const scope = await resolveScope(branchId);
  const depotScope = await resolveScope(DEPOT_BRANCH_ID);
  const planningDate = getNextPlanningSaturday(getServerTime());

  const data = await getWeeklyReplenishment({
    scope,
    depotSourceId: depotScope.sourceId,
    planningDate,
    limit: 2000,
    offset: 0,
  });

  const matchResult = findExplainProductMatch(data.items, params);
  const toCandidate = (item: (typeof data.items)[number]): ExplainSuggestionCandidate => ({
    articleId: item.article_id,
    description: item.description ?? "",
    suggestedQuantity: item.suggested_quantity,
    packageUnits: item.package_units ?? null,
  });

  if (matchResult.kind !== "match") {
    const candidates = matchResult.candidates.map(toCandidate);
    return {
      found: false,
      reason: matchResult.kind === "ambiguous" ? "AMBIGUOUS" : "NOT_FOUND",
      candidates: candidates.length ? candidates : undefined,
    };
  }

  const match = matchResult.item;
  const { text } = explainReplenishmentItem(match, describePlanningWindow(planningDate, getServerTime()));
  const suggestionPart =
    match.suggested_quantity != null && match.suggested_quantity > 0
      ? `la sugerencia es pedir ${formatQuantityWithPackage(match.suggested_quantity, match.package_units)}`
      : "no hay sugerencia de pedido";
  const contrast = buildQuantityContrast({
    mentionedQuantity: params.mentionedQuantity,
    suggestedQuantity: match.suggested_quantity,
    packageUnits: match.package_units,
  });
  const contrastPrefix =
    contrast && contrast.kind !== "match" ? `⚠️ ${contrast.text}\n\n` : "";
  return {
    found: true,
    description: match.description ?? "",
    explanation: `${contrastPrefix}*${match.description}* — ${suggestionPart}.\n\n${text}`,
  };
}
