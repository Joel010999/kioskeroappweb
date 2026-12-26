import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canAdministerPlatform } from "./policies";
import type { AuthorizationContext } from "./context";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(),
}));

import { query } from "@/server/db/client";
import { cookies } from "next/headers";
import { getCurrentUser, createDevelopmentSessionToken, parseSession } from "./context";

function ctx(memberships: Array<{ branchId: number; role: string; active: boolean }>): AuthorizationContext {
  return { userId: 1, organizationId: 1, userActive: true, memberships } as never;
}

describe("QA-003: código de vinculación WhatsApp requiere administración de plataforma", () => {
  it("un operador de punto de venta no puede administrar la plataforma", () => {
    expect(canAdministerPlatform(ctx([{ branchId: 2, role: "PV_OPERATOR", active: true }]), 1)).toBe(false);
  });

  it("el operario del depósito sí puede (rol de mayor confianza del modelo actual)", () => {
    expect(canAdministerPlatform(ctx([{ branchId: 1, role: "WAREHOUSE_OPERATOR", active: true }]), 1)).toBe(true);
  });

  it("el endpoint de pairing aplica el control de rol", () => {
    const route = readFileSync(join(process.cwd(), "src/app/api/admin/whatsapp/pairing/route.ts"), "utf8");
    expect(route).toContain("canAdministerPlatform");
    expect(route).toContain("ForbiddenError");
  });
});

describe("QA-017: el logout revoca la sesión en servidor", () => {
  const secret = "test-secret";
  const now = Date.now();

  beforeEach(() => {
    vi.mocked(query).mockReset();
  });

  it("los tokens nuevos incluyen iat (momento de emisión)", () => {
    const token = createDevelopmentSessionToken(7, 1, secret);
    const payload = parseSession(token, secret);
    expect(payload.iat).toBeGreaterThan(now - 5000);
  });

  it("un token emitido antes de la invalidación queda rechazado", async () => {
    // Token emitido "hace una hora" — simulamos iat viejo construyendo el token a mano.
    const oldIat = now - 3_600_000;
    const encoded = Buffer.from(JSON.stringify({ userId: 7, organizationId: 1, expiresAt: now + 86_400_000, iat: oldIat })).toString("base64url");
    const { createHmac } = await import("node:crypto");
    const signature = createHmac("sha256", secret).update(encoded).digest("base64url");
    const token = `${encoded}.${signature}`;

    vi.mocked(cookies).mockResolvedValue({
      get: () => ({ value: token }),
    } as never);
    // El usuario cerró sesión hace 5 minutos → session_invalidated_at posterior al iat del token.
    const invalidatedAt = new Date(now - 300_000).toISOString();
    vi.mocked(query).mockImplementation(async (sql: string) => {
      if (sql.includes("session_invalidated_at")) {
        return { rows: [{ id: "7", session_invalidated_at: invalidatedAt }] } as never;
      }
      return { rows: [] } as never;
    });

    process.env.AUTH_SESSION_SECRET = secret;
    await expect(getCurrentUser()).rejects.toThrow(/revoked/i);
  });

  it("un token emitido después de la invalidación sigue válido (nuevo login post-logout)", async () => {
    const freshIat = now - 60_000; // hace un minuto
    const encoded = Buffer.from(JSON.stringify({ userId: 7, organizationId: 1, expiresAt: now + 86_400_000, iat: freshIat })).toString("base64url");
    const { createHmac } = await import("node:crypto");
    const signature = createHmac("sha256", secret).update(encoded).digest("base64url");
    const token = `${encoded}.${signature}`;

    vi.mocked(cookies).mockResolvedValue({
      get: () => ({ value: token }),
    } as never);
    // Invalidación de ayer — anterior al iat del token.
    const invalidatedAt = new Date(now - 86_400_000).toISOString();
    vi.mocked(query).mockImplementation(async (sql: string) => {
      if (sql.includes("session_invalidated_at")) {
        return { rows: [{ id: "7", session_invalidated_at: invalidatedAt }] } as never;
      }
      return { rows: [{ branch_id: 1, role: "WAREHOUSE_OPERATOR", active: true }] } as never;
    });

    process.env.AUTH_SESSION_SECRET = secret;
    const context = await getCurrentUser();
    expect(context.userId).toBe(7);
  });

  it("sin invalidación registrada (NULL), un token viejo sin iat sigue válido — compatibilidad", async () => {
    // Tokens emitidos antes de QA-017 no tienen iat; no deben romperse hasta que el
    // usuario cierre sesión por primera vez.
    const encoded = Buffer.from(JSON.stringify({ userId: 7, organizationId: 1, expiresAt: now + 86_400_000 })).toString("base64url");
    const { createHmac } = await import("node:crypto");
    const signature = createHmac("sha256", secret).update(encoded).digest("base64url");
    const token = `${encoded}.${signature}`;

    vi.mocked(cookies).mockResolvedValue({
      get: () => ({ value: token }),
    } as never);
    vi.mocked(query).mockImplementation(async (sql: string) => {
      if (sql.includes("session_invalidated_at")) {
        return { rows: [{ id: "7", session_invalidated_at: null }] } as never;
      }
      return { rows: [{ branch_id: 1, role: "WAREHOUSE_OPERATOR", active: true }] } as never;
    });

    process.env.AUTH_SESSION_SECRET = secret;
    const context = await getCurrentUser();
    expect(context.userId).toBe(7);
  });

  it("el endpoint de logout invalida la sesión en la base de datos", () => {
    const route = readFileSync(join(process.cwd(), "src/app/api/auth/logout/route.ts"), "utf8");
    expect(route).toContain("UPDATE users SET session_invalidated_at = now()");
    expect(route).toContain("maxAge: 0");
  });
});
