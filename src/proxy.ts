import { NextResponse, type NextRequest } from "next/server";

const AUTH_SESSION_COOKIE = "quiosquero_session";
const protectedPrefixes = ["/dashboard", "/replenishment", "/base-stock", "/orders", "/supply-rules", "/workspaces"];
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// El proxy más cercano a Next agrega su valor al final de la lista — el último no
// vacío es el que ve el servidor (Railway termina TLS delante de Next).
function lastForwardedValue(value: string | null): string | undefined {
  return value?.split(",").map((item) => item.trim()).filter(Boolean).at(-1);
}

export function expectedRequestOrigin(request: NextRequest): string {
  const forwardedHost = lastForwardedValue(request.headers.get("x-forwarded-host"));
  const forwardedProto = lastForwardedValue(request.headers.get("x-forwarded-proto"));
  const host = forwardedHost || request.headers.get("host") || request.nextUrl.host;
  const protocol = forwardedProto || request.nextUrl.protocol.replace(":", "");
  return `${protocol}://${host}`;
}

export function isValidCsrfOrigin(request: NextRequest): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === expectedRequestOrigin(request);
  } catch {
    return false;
  }
}

export function proxy(request: NextRequest) {
  if (
    request.nextUrl.pathname.startsWith("/api/") &&
    !SAFE_METHODS.has(request.method.toUpperCase()) &&
    !isValidCsrfOrigin(request)
  ) {
    return NextResponse.json({ error: "CSRF_VALIDATION_FAILED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const isProtected = protectedPrefixes.some((prefix) => request.nextUrl.pathname === prefix || request.nextUrl.pathname.startsWith(`${prefix}/`));
  if (isProtected && !request.cookies.get(AUTH_SESSION_COOKIE)) return NextResponse.redirect(new URL("/login", request.url));
  return NextResponse.next();
}

export const config = { matcher: ["/dashboard/:path*", "/replenishment/:path*", "/base-stock/:path*", "/orders/:path*", "/supply-rules/:path*", "/workspaces/:path*", "/api/:path*"] };
