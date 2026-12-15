import { NextResponse } from "next/server";
import { confirmInternalReplenishment } from "@/server/orders/internal-replenishment";
import { RequestValidationError, parseOptionalCalendarDate, parseOptionalPositiveInteger } from "@/server/validation/request";
import { apiResponse } from "../../../dashboard/_shared";
import { getAuthorizedScope } from "@/server/auth/scope";
import { getSourceForBranch } from "@/server/auth/sources";
import { DEPOT_BRANCH_ID } from "@/server/analytics/weekly-replenishment";
import { ForbiddenError } from "@/server/auth/errors";
import { canConfirmReplenishment } from "@/server/auth/policies";

export const runtime = "nodejs";
export async function POST(request: Request) { return apiResponse(async () => {
  const body: unknown = await request.json(); if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestValidationError("Request body must be an object.");
  const input = body as { branch_id?: unknown; planning_date?: unknown; items?: unknown; idempotency_token?: unknown; supplier?: unknown; target_supplier?: unknown };
  const branchId = parseOptionalPositiveInteger(String(input.branch_id ?? ""), "branch_id"); const planningDate = parseOptionalCalendarDate(typeof input.planning_date === "string" ? input.planning_date : null, "planning_date");
  const idempotencyToken = typeof input.idempotency_token === "string" ? input.idempotency_token : null;
  const rawSupplier = input.supplier ?? input.target_supplier;
  const targetSupplier = typeof rawSupplier === "string" && rawSupplier.trim() ? rawSupplier.trim() : undefined;
  if (!branchId || !planningDate || !idempotencyToken || !Array.isArray(input.items)) throw new RequestValidationError("branch_id, planning_date, idempotency_token and items are required.");
  const { context, scope } = await getAuthorizedScope(new URLSearchParams({ branch_id: String(branchId) }));
  if (branchId !== scope.branchId || !canConfirmReplenishment(context, scope.branchId)) throw new ForbiddenError();
  const items = input.items.map((item) => { if (!item || typeof item !== "object") throw new RequestValidationError("Each item must be an object."); const row=item as { article_id?: unknown; requested_quantity?: unknown }; if (!Number.isSafeInteger(row.article_id) || typeof row.requested_quantity !== "number" || !Number.isFinite(row.requested_quantity) || row.requested_quantity < 0) throw new RequestValidationError("Each item needs a valid article_id and requested_quantity."); return { article_id: Number(row.article_id), requested_quantity: row.requested_quantity }; });
  const result = await confirmInternalReplenishment({
    scope,
    depotSourceId: await getSourceForBranch(scope.organizationId ?? context.organizationId, DEPOT_BRANCH_ID),
    planningDate,
    items,
    actorId: String(context.userId),
    idempotencyToken,
    targetSupplier,
  });
  let orderNumber = result.id;
  try {
    const { query } = await import("@/server/db/client");
    const row = await query<{ order_number: string }>("SELECT order_number FROM orders WHERE id=$1", [result.id]);
    if (row?.rows?.[0]?.order_number) orderNumber = Number(row.rows[0].order_number);
  } catch {}
  if ("conflict" in result && result.conflict === "EXISTING_WEEKLY_ORDER") {
    return NextResponse.json(
      {
        error: "ORDER_ALREADY_EXISTS",
        message: "Ya existe una solicitud activa para esta semana. Los productos no se agregaron.",
        order_id: result.id,
        order_number: orderNumber,
      },
      { status: 409 },
    );
  }
  return { ...result, order_number: orderNumber };
}); }
