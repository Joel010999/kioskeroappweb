import { getCurrentUser } from "@/server/auth/context";
import { canAdministerPlatform } from "@/server/auth/policies";
import { ForbiddenError } from "@/server/auth/errors";
import { DEPOT_BRANCH_ID } from "@/server/analytics/weekly-replenishment";
import { apiResponse } from "@/app/api/dashboard/_shared";
import { getEncryptedPairingCode } from "@/server/whatsapp/baileys/pairing-store";
import { query } from "@/server/db/client";

export const runtime = "nodejs";

/**
 * Protected administrative endpoint to retrieve the temporary pairing code.
 * Requires active authenticated session with platform administration role.
 * QA-003: antes bastaba cualquier sesión (incluso un operador de punto de venta)
 * para leer el código y enlazar el bot a otro teléfono.
 * Does NOT expose session credentials, private keys, or tokens.
 */
export async function GET() {
  return apiResponse(async () => {
    // 1. Verify caller has authenticated access — las APIs usan getCurrentUser directamente
    // (getAuthorizedContext redirige a /login, que es comportamiento de páginas).
    const context = await getCurrentUser();
    if (!context || !context.userActive) {
      throw new Error("Unauthorized");
    }

    // 2. QA-003: control de rol — solo administración de plataforma puede leer el código.
    if (!canAdministerPlatform(context, DEPOT_BRANCH_ID)) {
      throw new ForbiddenError("Solo la administración de plataforma puede obtener el código de vinculación.");
    }

    // 2. Fetch pending encrypted pairing code (if active and not expired)
    const pairing = await getEncryptedPairingCode("default");
    if (pairing) {
      return {
        status: "pending",
        code: pairing.code,
        expiresAt: pairing.expiresAt,
      };
    }

    // 3. Check if session is already established
    try {
      const res = await query<{ count: string }>(
        "SELECT count(*) as count FROM whatsapp_baileys_session WHERE session_id = 'default' AND key_id = 'creds'"
      );
      const hasCreds = parseInt(res.rows?.[0]?.count ?? "0", 10) > 0;
      return {
        status: hasCreds ? "connected" : "unlinked",
      };
    } catch {
      return {
        status: "unknown",
      };
    }
  });
}
