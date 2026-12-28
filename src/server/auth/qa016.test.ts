import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const { query, withTransaction } = vi.hoisted(() => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ query, withTransaction }));

import { isRateLimited, recordLoginAttempt, LOGIN_RATE_LIMIT } from "./rate-limit";

type StoredRateLimitRow = { attempts: Date[] };
let rateLimitRows: Map<string, StoredRateLimitRow>;

function installFakeRateLimitDatabase() {
  rateLimitRows = new Map();

  query.mockImplementation(async (text: string, values: readonly unknown[] = []) => {
    if (!text.includes("SELECT attempts FROM auth_rate_limits")) {
      throw new Error(`Unexpected rate-limit read SQL: ${text}`);
    }
    const row = rateLimitRows.get(String(values[0]));
    return { rows: row ? [{ attempts: [...row.attempts] }] : [] };
  });

  withTransaction.mockImplementation(async (handler) => {
    const client = {
      query: async (text: string, values: readonly unknown[] = []) => {
        const key = String(values[0]);
        if (text.startsWith("INSERT INTO auth_rate_limits")) {
          if (!rateLimitRows.has(key)) rateLimitRows.set(key, { attempts: [] });
          return { rows: [] };
        }
        if (text.includes("SELECT attempts FROM auth_rate_limits") && text.includes("FOR UPDATE")) {
          const row = rateLimitRows.get(key);
          return { rows: row ? [{ attempts: [...row.attempts] }] : [] };
        }
        if (text.startsWith("UPDATE auth_rate_limits")) {
          rateLimitRows.set(key, { attempts: [...(values[1] as Date[])] });
          return { rows: [] };
        }
        throw new Error(`Unexpected rate-limit write SQL: ${text}`);
      },
    };
    return handler(client);
  });
}

describe("QA-016: headers de seguridad y rate limiting", () => {
  it("la config de Next define los headers de seguridad ausentes en producción", () => {
    const config = readFileSync(join(process.cwd(), "next.config.ts"), "utf8");
    expect(config).toContain("Strict-Transport-Security");
    expect(config).toContain("Content-Security-Policy");
    expect(config).toContain("X-Frame-Options");
    expect(config).toContain("X-Content-Type-Options");
    expect(config).toContain("Referrer-Policy");
    expect(config).toContain("Permissions-Policy");
    // x-powered-by exponía Next.js en todas las respuestas HTML.
    expect(config).toContain("poweredByHeader: false");
  });

  it("el endpoint de login aplica rate limiting por IP antes de consultar la base", () => {
    const route = readFileSync(join(process.cwd(), "src/app/api/auth/login/route.ts"), "utf8");
    expect(route).toContain("isRateLimited");
    expect(route).toContain("recordLoginAttempt");
    expect(route).toContain("429");
    // La verificación precede al chequeo real de credenciales (await verifyPassword,
    // no el import) y a la consulta SQL.
    expect(route.indexOf("isRateLimited(ip)")).toBeLessThan(route.indexOf("await verifyPassword"));
    expect(route).toContain("await isRateLimited(ip)");
    expect(route).toContain("await recordLoginAttempt(ip)");
  });

  it("la implementación persistente crea/asegura la fila antes de bloquearla FOR UPDATE", () => {
    const source = readFileSync(join(process.cwd(), "src/server/auth/rate-limit.ts"), "utf8");
    expect(source).toContain("auth_rate_limits");
    expect(source).toContain("ON CONFLICT (key) DO NOTHING");
    expect(source).toContain("FOR UPDATE");
    const insertPosition = source.indexOf(
      '"INSERT INTO auth_rate_limits (key) VALUES ($1) ON CONFLICT (key) DO NOTHING"',
    );
    const lockPosition = source.indexOf(
      '"SELECT attempts FROM auth_rate_limits WHERE key = $1 FOR UPDATE"',
    );
    expect(insertPosition).toBeGreaterThanOrEqual(0);
    expect(lockPosition).toBeGreaterThanOrEqual(0);
    expect(insertPosition).toBeLessThan(lockPosition);
  });

  describe("rate limiter persistente en PostgreSQL", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      installFakeRateLimitDatabase();
    });

    it("permite hasta el máximo de intentos fallidos en la ventana", async () => {
      const now = Date.now();
      for (let i = 0; i < LOGIN_RATE_LIMIT.maxAttempts; i++) {
        await expect(recordLoginAttempt("1.2.3.4", now)).resolves.toBe(false);
      }
      await expect(isRateLimited("1.2.3.4", now)).resolves.toBe(true);
      await expect(recordLoginAttempt("1.2.3.4", now)).resolves.toBe(true);
      expect(rateLimitRows.get("1.2.3.4")?.attempts).toHaveLength(LOGIN_RATE_LIMIT.maxAttempts);
    });

    it("los intentos viejos fuera de la ventana no cuentan", async () => {
      const now = Date.now();
      for (let i = 0; i < LOGIN_RATE_LIMIT.maxAttempts; i++) {
        await recordLoginAttempt("1.2.3.4", now - LOGIN_RATE_LIMIT.windowMs - 1000);
      }
      await expect(isRateLimited("1.2.3.4", now)).resolves.toBe(false);
    });

    it("cada IP tiene su propio contador persistido", async () => {
      const now = Date.now();
      for (let i = 0; i < LOGIN_RATE_LIMIT.maxAttempts; i++) {
        await recordLoginAttempt("1.2.3.4", now);
      }
      await expect(isRateLimited("5.6.7.8", now)).resolves.toBe(false);
    });

    it("el upsert limpia timestamps fuera de ventana al persistir un nuevo intento", async () => {
      const now = Date.now();
      const insideWindow = now - 1000;
      rateLimitRows.set("1.2.3.4", {
        attempts: [new Date(now - LOGIN_RATE_LIMIT.windowMs - 1000), new Date(insideWindow)],
      });

      await expect(recordLoginAttempt("1.2.3.4", now)).resolves.toBe(false);

      expect(rateLimitRows.get("1.2.3.4")?.attempts.map((attempt) => attempt.getTime())).toEqual([
        insideWindow,
        now,
      ]);
    });
  });
});
