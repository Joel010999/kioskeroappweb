import { DepositUploadClient } from "@/features/deposit/deposit-upload-client";
import { getAuthorizedContext } from "@/server/auth/scope";
import { canManageDepotStock } from "@/server/auth/policies";
import { ForbiddenError } from "@/server/auth/errors";
import { DEPOT_BRANCH_ID } from "@/server/analytics/weekly-replenishment";

/**
 * QA-001/002: la página de carga de stock del depósito estaba accesible sin autenticación
 * (client component puro, confirmado en producción) y cualquier rol podía usarla.
 * Ahora exige sesión vigente y rol de operario de depósito antes de renderizar el formulario.
 */
export default async function DepositUploadPage() {
  const context = await getAuthorizedContext();
  if (!canManageDepotStock(context, DEPOT_BRANCH_ID)) throw new ForbiddenError();
  return <DepositUploadClient />;
}
