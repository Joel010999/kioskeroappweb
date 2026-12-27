import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { AUTH_SESSION_COOKIE, parseSession } from "@/server/auth/context";
import { query } from "@/server/db/client";

export async function POST() {
  // QA-017: además de limpiar la cookie del navegador, la sesión queda revocada en
  // servidor — una cookie copiada antes del logout deja de ser válida de inmediato.
  // Antes seguía funcionando hasta 7 días porque el token stateless no tenía invalidación.
  // La invalidación cubre todas las sesiones del usuario (cierre global, el comportamiento
  // seguro esperado en una app operativa compartida).
  try {
    const secret = process.env.AUTH_SESSION_SECRET;
    const token = (await cookies()).get(AUTH_SESSION_COOKIE)?.value;
    if (secret && token) {
      const session = parseSession(token, secret);
      await query("UPDATE users SET session_invalidated_at = now() WHERE id = $1", [session.userId]);
    }
  } catch {
    // Sesión ya inválida o expirada: el logout igualmente limpia la cookie (idempotente).
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(AUTH_SESSION_COOKIE, "", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 0 });
  return response;
}
