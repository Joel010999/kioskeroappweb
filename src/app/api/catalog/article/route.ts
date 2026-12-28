import { getAuthorizedScope } from "@/server/auth/scope";
import { canOperateBranch } from "@/server/auth/policies";
import { ForbiddenError, NotFoundError } from "@/server/auth/errors";
import { query } from "@/server/db/client";
import { parseOptionalPositiveInteger, RequestValidationError } from "@/server/validation/request";
import { apiResponse } from "../../dashboard/_shared";

export const runtime = "nodejs";

type CatalogArticleRow = {
  article_id: number;
  description: string | null;
  unit_measure: string | null;
  is_active: boolean;
};

/**
 * Lookup mínimo de catálogo para correcciones manuales de importación.
 * No expone demanda ni sugerencias: eso pertenece exclusivamente al motor semanal
 * de reposición. El alcance de sucursal lo resuelve getAuthorizedScope (membership
 * activa), por lo que un PV solo ve su punto de venta y depósito solo su depósito.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  return apiResponse(async () => {
    const articleId = parseOptionalPositiveInteger(params.get("article_id"), "article_id");
    if (!articleId) throw new RequestValidationError("article_id is required.");

    const { context, scope } = await getAuthorizedScope(params);
    if (!canOperateBranch(context, scope.branchId)) throw new ForbiddenError();

    const result = await query<CatalogArticleRow>(
      `SELECT
         p.article_id,
         NULLIF(btrim(p.payload->>'Descripcion'), '') AS description,
         NULLIF(btrim(p.payload->>'UnidadMedida'), '') AS unit_measure,
         COALESCE(NULLIF(btrim(p.payload->>'Estado'), ''), '1') = '1' AS is_active
       FROM products_raw p
       WHERE p.organization_id = $1
         AND p.source_id = $2
         AND p.branch_id = $3
         AND p.article_id = $4
         AND p.is_present = true
       LIMIT 1`,
      [scope.organizationId ?? context.organizationId, scope.sourceId, scope.branchId, articleId],
    );

    const row = result.rows[0];
    if (!row) throw new NotFoundError("The article does not exist in this branch catalog.");

    return {
      article_id: Number(row.article_id),
      description: row.description,
      unit_measure: row.unit_measure,
      is_active: Boolean(row.is_active),
    };
  });
}
