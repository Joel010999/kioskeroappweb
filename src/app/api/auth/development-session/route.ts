import { NextResponse } from "next/server";
import { createDevelopmentSessionToken, AUTH_SESSION_COOKIE } from "@/server/auth/context";
import { query } from "@/server/db/client";
import { NotFoundError } from "@/server/auth/errors";
import { RequestValidationError } from "@/server/validation/request";
import { apiResponse } from "../../dashboard/_shared";

export const runtime = "nodejs";

const developmentUsers = {
  PV1: "centro@gmail.com",
  PV2: "jardin@gmail.com",
  WAREHOUSE: "deposito@gmail.com",
} as const;

type DevelopmentUserKey = keyof typeof developmentUsers;

const allowedHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function requestHostname(request: Request): string {
  const host = request.headers.get("host") ?? "";
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  return host.split(":")[0];
}

function assertDevelopmentSessionEnabled(request: Request) {
  if (process.env.NODE_ENV !== "development" || process.env.ALLOW_DEVELOPMENT_SESSION !== "true" || !allowedHosts.has(requestHostname(request))) throw new NotFoundError();
}

function parseKey(key: unknown): DevelopmentUserKey {
  if (key !== "PV1" && key !== "PV2" && key !== "WAREHOUSE") throw new RequestValidationError("user must be PV1, PV2, or WAREHOUSE.");
  return key;
}

async function createSession(key: DevelopmentUserKey) {
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret) throw new RequestValidationError("AUTH_SESSION_SECRET must be configured.");
  const result = await query<{ id: string; organization_id: number }>("SELECT m.user_id AS id, m.organization_id FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.email=$1 AND u.active=true AND m.active=true LIMIT 2", [developmentUsers[key]]);
  if (result.rows.length !== 1) throw new NotFoundError("Development user is not configured.");
  return createDevelopmentSessionToken(Number(result.rows[0].id), result.rows[0].organization_id, secret);
}

const sessionCookieOptions = { httpOnly: true, sameSite: "lax", secure: false, path: "/", maxAge: 8 * 60 * 60 } as const;

export async function POST(request: Request) {
  return apiResponse(async () => {
    assertDevelopmentSessionEnabled(request);
    const body: unknown = await request.json();
    const key = parseKey(body && typeof body === "object" && !Array.isArray(body) ? (body as { user?: unknown }).user : undefined);
    const token = await createSession(key);
    const response = NextResponse.json({ user: key });
    response.cookies.set(AUTH_SESSION_COOKIE, token, sessionCookieOptions);
    return response;
  });
}

export async function GET(request: Request) {
  return apiResponse(async () => {
    assertDevelopmentSessionEnabled(request);
    const key = parseKey(new URL(request.url).searchParams.get("user") ?? undefined);
    const token = await createSession(key);
    const response = NextResponse.redirect(new URL("/dashboard", request.url));
    response.cookies.set(AUTH_SESSION_COOKIE, token, sessionCookieOptions);
    return response;
  });
}
