import { describe, expect, it } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  STAGING_ORG_NAME,
  STAGING_SOURCES,
  STAGING_USERS,
  buildSyntheticMovements,
  buildSyntheticProducts,
  validateStagingExecutionEnvironment,
  // @ts-expect-error ESM script module without .d.ts
} from "../../../scripts/staging/staging-data.mjs";

const rootDir = process.cwd();

describe("Staging bootstrap DDL, migration order & isolation guards", () => {
  it("bootstrap.sql defines all 5 required external Alegon/source tables and production abort guards", async () => {
    const ddl = await readFile(join(rootDir, "scripts/staging/bootstrap.sql"), "utf8");

    expect(ddl).toContain("CREATE TABLE IF NOT EXISTS organizations");
    expect(ddl).toContain("CREATE TABLE IF NOT EXISTS sources");
    expect(ddl).toContain("CREATE TABLE IF NOT EXISTS products_raw");
    expect(ddl).toContain("CREATE TABLE IF NOT EXISTS stock_levels_raw");
    expect(ddl).toContain("CREATE TABLE IF NOT EXISTS stock_movements_raw");
    expect(ddl).toContain(STAGING_ORG_NAME);
    expect(ddl).toContain("RAISE EXCEPTION 'ABORT:");
    expect(ddl).toContain("source_id NOT LIKE 'staging_%'");

    for (const sourceId of Object.values(STAGING_SOURCES)) {
      expect(ddl).toContain(sourceId);
    }
  });

  it("migrations 001..028 are strictly contiguous, numbered sequentially, and free of duplicates", async () => {
    const files = (await readdir(join(rootDir, "migrations")))
      .filter((f) => f.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b, "en"));

    expect(files.length).toBeGreaterThanOrEqual(28);

    files.forEach((file, index) => {
      const expectedPrefix = String(index + 1).padStart(3, "0") + "_";
      expect(file.startsWith(expectedPrefix)).toBe(true);
    });
  });

  it("rejects execution unless explicit staging isolation confirmation and safe environment are set", () => {
    expect(() =>
      validateStagingExecutionEnvironment({
        STAGING_DATABASE_URL: "postgresql://postgres:pass@switchyard.proxy.rlwy.net:1234/railway",
      })
    ).toThrow(/STAGING_CONFIRM_ISOLATED/);

    expect(() =>
      validateStagingExecutionEnvironment({
        STAGING_CONFIRM_ISOLATED: "true",
        RAILWAY_ENVIRONMENT_NAME: "production",
        STAGING_DATABASE_URL: "postgresql://postgres:pass@switchyard.proxy.rlwy.net:1234/railway",
      })
    ).toThrow(/producción/i);

    expect(() =>
      validateStagingExecutionEnvironment({
        STAGING_CONFIRM_ISOLATED: "true",
        WHATSAPP_PAIRING_NUMBER: "5491112345678",
        STAGING_DATABASE_URL: "postgresql://postgres:pass@switchyard.proxy.rlwy.net:1234/railway",
      })
    ).toThrow(/WHATSAPP_PAIRING_NUMBER/);

    expect(() =>
      validateStagingExecutionEnvironment({
        STAGING_CONFIRM_ISOLATED: "true",
        STAGING_DATABASE_URL: "postgresql://postgres:pass@prod-db.internal:5432/kioskero_prod",
      })
    ).toThrow(/producción/i);

    const ok = validateStagingExecutionEnvironment({
      STAGING_CONFIRM_ISOLATED: "true",
      RAILWAY_ENVIRONMENT_NAME: "staging",
      WHATSAPP_PAIRING_NUMBER: "",
      STAGING_DATABASE_URL: "postgresql://postgres:pass@switchyard.proxy.rlwy.net:54321/railway",
    });
    expect(ok.usingDedicatedStagingVar).toBe(true);
    expect(ok.hostname).toBe("switchyard.proxy.rlwy.net");
  });

  it("synthetic staging dataset covers all QA scenarios cleanly", () => {
    const products = buildSyntheticProducts();
    const movements = buildSyntheticMovements();

    expect(products.length).toBeGreaterThanOrEqual(28);
    expect(STAGING_USERS.map((u: { branchId: number }) => u.branchId).sort()).toEqual([1, 2, 3]);

    // Modelo por local (migración 026 corrige la transitoria 025): cada usuario QA
    // tiene un único rol de su local; no existe rol ADMIN. Sigue habiendo 3 usuarios.
    expect(STAGING_USERS).toHaveLength(3);
    const rolesByBranch = new Map(STAGING_USERS.map((u: { branchId: number; role: string }) => [u.branchId, u.role]));
    expect(rolesByBranch.get(2)).toBe("PV_OPERATOR");
    expect(rolesByBranch.get(3)).toBe("PV_OPERATOR");
    expect(rolesByBranch.get(1)).toBe("WAREHOUSE_OPERATOR");

    // 1002 active 50350 product has zero sales movements
    const p1002 = products.find((p: { articleId: number }) => p.articleId === 1002);
    expect(p1002?.supplierCode).toBe("50350");
    expect(p1002?.estado).toBe("1");
    expect(movements.some((m: { idarti: string }) => m.idarti === "1002")).toBe(false);

    // 1003 inactive 50350 product
    const p1003 = products.find((p: { articleId: number }) => p.articleId === 1003);
    expect(p1003?.estado).toBe("0");

    // >= 15 active 50350 items to exercise WhatsApp pagination (>10)
    const active50350 = products.filter(
      (p: { supplierCode: string; estado: string }) => p.supplierCode === "50350" && p.estado === "1"
    );
    expect(active50350.length).toBeGreaterThanOrEqual(15);

    // Non-numeric idarti edge case included to verify regex guards in live PostgreSQL
    expect(movements.some((m: { idarti: string }) => m.idarti === "NO-NUM-TEST")).toBe(true);
  });

  it("QA fixtures 1029..1034 exist as active STAGING_QA products with expected attributes", () => {
    const products = buildSyntheticProducts();
    expect(products).toHaveLength(34);

    const byId = (id: number) => products.find((p: { articleId: number }) => p.articleId === id);

    const cases = [
      { id: 1029, description: "VIRTUAL", rubro: "SERVICIOS", stockDepot: 0, stockCentro: 0, stockJardin: 0 },
      { id: 1030, description: "ENVIOS", rubro: "SERVICIOS", stockDepot: 0, stockCentro: 0, stockJardin: 0 },
      { id: 1031, description: "CARGADOR P/AUTO STAGING", rubro: "VARIOS", stockDepot: 12, stockCentro: 1, stockJardin: 1 },
      { id: 1032, description: "SERVICIO ESPECIAL MANUAL STAGING", rubro: "SERVICIOS", stockDepot: 0, stockCentro: 0, stockJardin: 0 },
      { id: 1033, description: "PAN DULCE ESTACIONAL DOS ANOS", rubro: "ALMACEN", stockDepot: 30, stockCentro: 0, stockJardin: 0 },
      { id: 1034, description: "PRODUCTO BASE STOCK FLOOR", rubro: "ALMACEN", stockDepot: 20, stockCentro: 0, stockJardin: 0 },
    ];

    for (const c of cases) {
      const p = byId(c.id);
      expect(p, `missing product ${c.id}`).toBeDefined();
      expect(p).toMatchObject({
        articleId: c.id,
        description: c.description,
        brand: "STAGING_QA",
        rubro: c.rubro,
        unitMeasure: "UN",
        estado: "1",
        stopti: "",
        stockDepot: c.stockDepot,
        stockCentro: c.stockCentro,
        stockJardin: c.stockJardin,
      });
    }
  });

  it("seeds QA-052 overrides (1030 true / 1032 false), base stock 1034 and QA-051 second order in init-staging", async () => {
    const initSrc = await readFile(join(rootDir, "scripts/staging/init-staging.mjs"), "utf8");

    // QA-052: overrides con upsert idempotente
    expect(initSrc).toContain("article_replenishment_overrides");
    expect(initSrc).toContain("($1,1030,true");
    expect(initSrc).toContain("($1,1032,false");
    expect(initSrc).toContain("ON CONFLICT (organization_id, article_id) DO UPDATE");

    // QA-050: base stock 1034 = 10 en Centro
    expect(initSrc).toContain("($1, 2, 1034, 10,");

    // QA-051: pedido Centro existente etiquetado con target_supplier='50350'
    // y segundo pedido activo misma semana/proveedor (sin unicidad por proveedor/semana)
    expect(initSrc).toContain("target_supplier = '50350'");
    expect(initSrc).toContain("staging-seed-second-centro-50350");
    expect(initSrc).toContain("period_unique_index");
  });

  it("re-seed refreshes time-relative fixtures: movements re-anchor fedepo and active orders reset to the current week", async () => {
    const initSrc = await readFile(join(rootDir, "scripts/staging/init-staging.mjs"), "utf8");

    // stock_movements_raw: upsert restaura todos los campos, incluida la fecha relativa
    expect(initSrc).toContain("ON CONFLICT (external_key) DO UPDATE");
    expect(initSrc).toContain("fedepo = EXCLUDED.fedepo");
    expect(initSrc).toContain("numero = EXCLUDED.numero");

    // los tres pedidos activos (Centro x2, Jardín) restauran planning_date a la
    // semana actual en cada corrida para no envejecer
    const planningRestorations = initSrc.split("planning_date = date_trunc('week', CURRENT_DATE)::date").length - 1;
    expect(planningRestorations).toBeGreaterThanOrEqual(3);
    expect(initSrc).toContain("status = 'IN_PREPARATION'");
    expect((initSrc.match(/status = 'CONFIRMED'/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(initSrc).toContain("confirmed_at = now() - interval '1 day'");

    // un pedido completado durante pruebas vuelve a estado activo sin timestamp
    expect((initSrc.match(/completed_at = NULL/g) ?? []).length).toBeGreaterThanOrEqual(3);

    // los items de los pedidos activos restauran cantidades (recepciones de
    // smoke tests no contaminan el siguiente seed); el histórico puede seguir DO NOTHING
    expect((initSrc.match(/ON CONFLICT \(order_id, article_id\) DO UPDATE/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(initSrc).toContain("received_quantity = EXCLUDED.received_quantity");
    expect(initSrc).toContain("dispatched_quantity = EXCLUDED.dispatched_quantity");
  });

  it("movements for art. 1033 cover weeks 7..104 (98 sales) with nothing in the last 6 weeks", () => {
    const referenceDate = new Date("2026-12-19T00:00:00Z");
    const movements = buildSyntheticMovements(referenceDate);

    const mv1033 = movements.filter((m: { idarti: string }) => m.idarti === "1033");
    expect(mv1033).toHaveLength(98);
    expect(mv1033.every((m: { branchId: number; tipomov: string; codcom: string }) =>
      m.branchId === 2 && m.tipomov === "VT" && m.codcom === "TICK"
    )).toBe(true);

    // ninguna venta en las últimas 6 semanas (42 días) respecto a la fecha fija
    const sixWeeksAgo = new Date(referenceDate.getTime() - 42 * 24 * 60 * 60 * 1000);
    expect(mv1033.every((m: { fedepo: string }) => new Date(m.fedepo) < sixWeeksAgo)).toBe(true);

    // sí cubre las semanas 50..52 atrás (señal estacional del año pasado)
    for (const week of [50, 51, 52]) {
      expect(mv1033.some((m: { externalKey: string }) => m.externalKey === `stg-vt-c-1033-w${week}`)).toBe(true);
    }
    expect(mv1033.some((m: { externalKey: string }) => m.externalKey === "stg-vt-c-1033-w104")).toBe(true);
  });

  it("art. 1034 keeps a minimal demand profile (1 unit/week/branch)", () => {
    const movements = buildSyntheticMovements(new Date("2026-12-19T00:00:00Z"));
    const mv1034 = movements.filter((m: { idarti: string }) => m.idarti === "1034");
    expect(mv1034).toHaveLength(16); // 8 semanas x Centro + Jardín
    expect(mv1034.every((m: { cantidad: number }) => m.cantidad === 1)).toBe(true);
  });

  it("init-staging discovers migrations dynamically and no longer references a fixed 001..019 range", async () => {
    const initSrc = await readFile(join(rootDir, "scripts/staging/init-staging.mjs"), "utf8");

    expect(initSrc).not.toContain("001..019");
    expect(initSrc).toContain("readdir(MIGRATIONS_DIR)");
    expect(initSrc).toContain('.endsWith(".sql")');
  });

  it("init-staging seeds one membership per user role and verifies zero ADMIN memberships", async () => {
    const initSrc = await readFile(join(rootDir, "scripts/staging/init-staging.mjs"), "utf8");

    expect(initSrc).not.toContain("u.roles");
    expect(initSrc).toContain("u.branchId, u.role]");
    expect(initSrc).toContain("depot_warehouse_memberships");
    expect(initSrc).toContain("admin_memberships !== 0");
    expect(initSrc).toContain("memberships_role_check");
  });

  it("migration 026 removes ADMIN memberships and restores the per-branch role CHECK", async () => {
    const migration = await readFile(join(rootDir, "migrations/026_remove_platform_admin_role.sql"), "utf8");

    expect(migration).toContain("DELETE FROM memberships WHERE role = 'ADMIN'");
    expect(migration).toContain("CHECK (role IN ('PV_OPERATOR','WAREHOUSE_OPERATOR'))");
  });

  it("migration 027 enforces one active source per organization+branch", async () => {
    const migration = await readFile(join(rootDir, "migrations/027_sources_active_uniqueness.sql"), "utf8");

    expect(migration).toContain("CREATE UNIQUE INDEX IF NOT EXISTS sources_one_active_per_branch_idx");
    expect(migration).toContain("ON sources (organization_id, branch_id)");
    expect(migration).toContain("WHERE is_active = true");
  });

  it("migration 028 persists login rate-limit buckets in PostgreSQL", async () => {
    const migration = await readFile(join(rootDir, "migrations/028_auth_rate_limits.sql"), "utf8");

    expect(migration).toContain("CREATE TABLE IF NOT EXISTS auth_rate_limits");
    expect(migration).toContain("key text PRIMARY KEY");
    expect(migration).toContain("attempts timestamptz[] NOT NULL DEFAULT '{}'");
    expect(migration).toContain("updated_at timestamptz NOT NULL DEFAULT now()");
  });

  it("migrate.mjs serializes runners with a transaction-scoped advisory lock and the pool caps statement time", async () => {
    const migrateSrc = await readFile(join(rootDir, "scripts/migrate.mjs"), "utf8");
    const clientSrc = await readFile(join(rootDir, "src/server/db/client.ts"), "utf8");

    // El lock va inmediatamente después de BEGIN, antes de leer el estado de migraciones.
    expect(migrateSrc).toMatch(/BEGIN"?\);\s*\n\s*await client\.query\("SELECT pg_advisory_xact_lock\(hashtextextended\('renderbyte_schema_migrations', 0\)\)"\)/);
    expect(clientSrc).toContain("statement_timeout: 30_000");
  });

  it("verify-live tolerates extra pending orders (QA-049 total) and asserts the pairing route is gone", async () => {
    const verifySrc = await readFile(join(rootDir, "scripts/staging/verify-live-staging.mjs"), "utf8");

    // QA-049: piso de 5 (fixture) tolerando pedidos extra de smoke tests, y la
    // fórmula siempre descuenta el pending TOTAL devuelto por la API
    expect(verifySrc).toContain("pending_order_quantity >= 5");
    expect(verifySrc).toContain("- art1007.pending_order_quantity");
    expect(verifySrc).not.toContain("pending_order_quantity === 5");

    // QA-003: la URL de pairing ya no existe — la suite verifica el 404 sin sesión
    expect(verifySrc).toContain('request("/api/admin/whatsapp/pairing")');
    expect(verifySrc).toContain("res.status === 404");
    expect(verifySrc).not.toContain("authHeaders(cookieDeposito)");
    expect(verifySrc).not.toContain('"unlinked"');
  });

  it("verify-live sends a same-origin Origin on unsafe methods and probes an evil Origin (CSRF)", async () => {
    const verifySrc = await readFile(join(rootDir, "scripts/staging/verify-live-staging.mjs"), "utf8");

    // request() agrega Origin same-origin por defecto en métodos no seguros
    expect(verifySrc).toContain('SAFE_METHODS.has(method) ? {} : { Origin: new URL(BASE_URL).origin }');
    // y un header explícito lo sobrescribe para la prueba negativa
    expect(verifySrc).toContain('Origin: "https://evil.example"');
    expect(verifySrc).toContain("CSRF_VALIDATION_FAILED");
  });
});

