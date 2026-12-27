import type { Scope } from "@/server/analytics/types";
import { redirect } from "next/navigation";
import { getCurrentUser, type AuthorizationContext } from "./context";
import { ForbiddenError, UnauthenticatedError } from "./errors";
import { canAccessBranch } from "./policies";
import { getSourceForBranch } from "./sources";

/**
 * QA-019: las páginas (server components) entran por acá exclusivamente — las APIs usan
 * getAuthorizedScope, que sigue devolviendo 401. Una cookie vencida o inválida redirige
 * a /login en vez de explotar como HTTP 500 en el render de la página.
 */
export async function getAuthorizedContext() {
  try {
    return await getCurrentUser();
  } catch (cause) {
    if (cause instanceof UnauthenticatedError) redirect("/login");
    throw cause;
  }
}

export async function getAuthorizedScope(params: Pick<URLSearchParams, "get">): Promise<{ context: AuthorizationContext; scope: Scope }> {
  const context = await getCurrentUser();
  const requestedBranch = params.get("branch_id");
  const branchId = requestedBranch === null ? context.memberships[0]?.branchId : Number(requestedBranch);
  if (!branchId || !canAccessBranch(context, branchId)) throw new ForbiddenError("You cannot access this branch.");
  return { context, scope: { organizationId: context.organizationId, branchId, sourceId: await getSourceForBranch(context.organizationId, branchId) } };
}
