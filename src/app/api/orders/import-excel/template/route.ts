import { NextResponse } from "next/server";
import { generateOrderTemplateWorkbook } from "@/server/orders/excel-import";
import { getCurrentUser } from "@/server/auth/context";

export const runtime = "nodejs";

export async function GET() {
  // La plantilla no se sirve sin sesión — antes cualquiera podía descargarla (auditado en producción).
  try {
    await getCurrentUser();
  } catch {
    return new NextResponse(JSON.stringify({ error: "UNAUTHENTICATED" }), { status: 401 });
  }
  const buffer = generateOrderTemplateWorkbook();

  return new NextResponse(buffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="plantilla_pedido_kioskero.xlsx"',
      "Cache-Control": "no-cache",
    },
  });
}
