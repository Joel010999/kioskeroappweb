import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("QA-015: organization_id no hardcodeado", () => {
  it("el repositorio de pedidos no contiene organization_id = 1 literal en SQL productivo", () => {
    const source = readFileSync(join(process.cwd(), "src/server/orders/repository.ts"), "utf8");
    // Quita comentarios antes de buscar el patrón — el comentario explicativo sí menciona el defecto.
    const withoutComments = source.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(withoutComments).not.toMatch(/organization_id\s*=\s*1(?![\d.])/);
    expect(withoutComments).not.toMatch(/organization_id=1(?![\d.])/);
  });

  it("las vistas del depósito filtran por la organización del contexto autenticado", () => {
    const source = readFileSync(join(process.cwd(), "src/server/orders/repository.ts"), "utf8");
    expect(source).toContain("organizationId: number | null");
    expect(source).toContain("o.organization_id = $8");
  });

  it("el API de pedidos envía la organización del contexto autenticado", () => {
    const route = readFileSync(join(process.cwd(), "src/app/api/orders/route.ts"), "utf8");
    expect(route).toContain("organizationId: context.organizationId");
  });

  it("el bot de WhatsApp resuelve la organización del entorno en lugar de asumir 1", () => {
    const queries = readFileSync(join(process.cwd(), "src/server/whatsapp/queries.ts"), "utf8");
    expect(queries).toContain("organizationId: scope.organizationId");
  });
});
