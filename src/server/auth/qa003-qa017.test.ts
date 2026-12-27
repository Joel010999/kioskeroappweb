import { describe, expect, it, vi, beforeEach } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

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

describe("QA-003: el código de vinculación WhatsApp no se expone en la web", () => {
  it("la ruta /api/admin/whatsapp/pairing no existe", () => {
    expect(existsSync(join(process.cwd(), "src/app/api/admin/whatsapp/pairing/route.ts"))).toBe(false);
  });

  it("la migración 026 elimina las membresías ADMIN y restaura el CHECK por local", () => {
    const migration = readFileSync(join(process.cwd(), "migrations/026_remove_platform_admin_role.sql"), "utf8");
    expect(migration).toContain("DELETE FROM memberships WHERE role = 'ADMIN'");
    expect(migration).toContain("CHECK (role IN ('PV_OPERATOR','WAREHOUSE_OPERATOR'))");
    expect(migration).not.toContain("'ADMIN')");
  });

  it("el modelo de autorización no conoce rol ADMIN ni política de plataforma", () => {
    const context = readFileSync(join(process.cwd(), "src/server/auth/context.ts"), "utf8");
    const policies = readFileSync(join(process.cwd(), "src/server/auth/policies.ts"), "utf8");
    expect(context).not.toContain('"ADMIN"');
    expect(context).toContain('"PV_OPERATOR" | "WAREHOUSE_OPERATOR"');
    expect(policies).not.toContain("canAdministerPlatform");
    expect(policies).not.toContain('"ADMIN"');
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
