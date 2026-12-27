import { describe, expect, it, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isRateLimited, recordLoginAttempt, resetRateLimits, LOGIN_RATE_LIMIT } from "./rate-limit";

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
  });

  describe("rate limiter en memoria", () => {
    beforeEach(() => resetRateLimits());

    it("permite hasta el máximo de intentos fallidos en la ventana", () => {
      const now = Date.now();
      for (let i = 0; i < LOGIN_RATE_LIMIT.maxAttempts; i++) {
        expect(recordLoginAttempt("1.2.3.4", now)).toBe(false);
      }
      expect(isRateLimited("1.2.3.4", now)).toBe(true);
      expect(recordLoginAttempt("1.2.3.4", now)).toBe(true);
    });

    it("los intentos viejos fuera de la ventana no cuentan", () => {
      const now = Date.now();
      for (let i = 0; i < LOGIN_RATE_LIMIT.maxAttempts; i++) {
        recordLoginAttempt("1.2.3.4", now - LOGIN_RATE_LIMIT.windowMs - 1000);
      }
      expect(isRateLimited("1.2.3.4", now)).toBe(false);
    });

    it("cada IP tiene su propio contador", () => {
      const now = Date.now();
      for (let i = 0; i < LOGIN_RATE_LIMIT.maxAttempts; i++) {
        recordLoginAttempt("1.2.3.4", now);
      }
      expect(isRateLimited("5.6.7.8", now)).toBe(false);
    });
  });
});
