import { NextResponse } from "next/server";
import {
  AUTH_SESSION_COOKIE,
  createDevelopmentSessionToken,
  SESSION_COOKIE_MAX_AGE_SECONDS,
} from "@/server/auth/context";
import { verifyPassword } from "@/server/auth/passwords";
import { isRateLimited, recordLoginAttempt } from "@/server/auth/rate-limit";
import { query } from "@/server/db/client";
import { parseJsonObject, RequestValidationError } from "@/server/validation/request";
import { apiResponse } from "../../dashboard/_shared";

export const runtime = "nodejs";
const invalidCredentials = () => NextResponse.json({ error: "INVALID_CREDENTIALS" }, { status: 401 });
const rateLimited = () => NextResponse.json({ error: "TOO_MANY_ATTEMPTS" }, { status: 429 });
const DUMMY_PASSWORD_HASH = "scrypt$kioskero-login-timing$xaqlwzduUcknGZ2EofecFN0qocXftgNVxHSnHiIIC8yB8gUM7h5FZEhmLTXjWjgOhorQOEHQA4FDZOzxlCXW-g";

export async function POST(request: Request) {
  return apiResponse(async () => {
    // QA-016: límite de intentos por IP — antes el login no tenía ninguna protección
    // contra fuerza bruta. La verificación ocurre antes de tocar la base de datos.
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      "unknown";
    if (await isRateLimited(ip)) return rateLimited();

    const input = (await parseJsonObject(request)) as { email?: unknown; password?: unknown };
    if (typeof input.email !== "string" || typeof input.password !== "string") throw new RequestValidationError("email and password are required.");
    const email = input.email.trim().toLowerCase();
    if (!email || !input.password) return invalidCredentials();

    // El intento cuenta contra el límite solo cuando falla — el login exitoso no castiga
    // al operario legítimo que usa el sistema todo el día.
    const user = await query<{ id: string; organization_id: number | null; password_hash: string | null }>("SELECT id, organization_id, password_hash FROM users WHERE email=$1 AND active=true LIMIT 1", [email]);
    const record = user.rows[0];
    // Una sola derivación scrypt siempre: usuarios inexistentes verifican contra un
    // hash dummy para no filtrar por timing si el email existe.
    const passwordValid = await verifyPassword(input.password, record?.password_hash ?? DUMMY_PASSWORD_HASH);
    if (!record || !record.organization_id || !passwordValid) {
      // El chequeo previo puede quedar desactualizado ante requests concurrentes;
      // el registro transaccional es la decisión final compartida entre instancias.
      if (await recordLoginAttempt(ip)) return rateLimited();
      return invalidCredentials();
    }
    const secret = process.env.AUTH_SESSION_SECRET;
    if (!secret) throw new Error("AUTH_SESSION_SECRET must be configured.");
    const response = NextResponse.json({ ok: true });
    response.cookies.set(
      AUTH_SESSION_COOKIE,
      createDevelopmentSessionToken(Number(record.id), record.organization_id, secret),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
      }
    );
    return response;
  });
}
