import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("@/server/auth/context", () => ({
  getCurrentUser: vi.fn(),
}));

import { getAuthorizedContext } from "./scope";
import { getCurrentUser } from "./context";
import { UnauthenticatedError } from "./errors";

describe("QA-019: sesión vencida redirige a /login en vez de HTTP 500", () => {
  it("getAuthorizedContext redirige a /login cuando la sesión expiró", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(
      new UnauthenticatedError("Session has expired. Please log in again.")
    );

    await expect(getAuthorizedContext()).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("getAuthorizedContext redirige a /login cuando la cookie es inválida", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(
      new UnauthenticatedError("Session is invalid or expired.")
    );

    await expect(getAuthorizedContext()).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("errores que no son de autenticación no se tragan: se relanzan igual", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(new Error("database connection lost"));

    await expect(getAuthorizedContext()).rejects.toThrow("database connection lost");
  });

  it("una sesión válida retorna el contexto sin redirigir", async () => {
    const fakeContext = { userId: 1, organizationId: 1, memberships: [] };
    vi.mocked(getCurrentUser).mockResolvedValue(fakeContext as never);

    await expect(getAuthorizedContext()).resolves.toBe(fakeContext);
  });
});

describe("QA-025: pedido inexistente no queda cargando para siempre", () => {
  it("el detalle de pedido muestra el error cuando falla la carga (no solo skeleton)", () => {
    const source = readFileSync(
      join(process.cwd(), "src/features/orders/orders-client.tsx"),
      "utf8"
    );
    // La rama de carga sin pedido debe contemplar el estado de error:
    // antes el early return del skeleton ignoraba el error por completo.
    const skeletonBlock = source.slice(
      source.indexOf("if (!order)"),
      source.indexOf("if (!order)") + 900
    );
    expect(skeletonBlock).toContain("error ?");
    expect(skeletonBlock).toContain("orders-error");
    expect(skeletonBlock).toContain("Volver a pedidos");
  });
});
