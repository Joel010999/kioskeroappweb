import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

describe("QA-023/024: reglas responsive de logout y tablas", () => {
  it("el texto del botón de logout no se oculta en mobile (era una caja vacía de 28×21px)", () => {
    // La regla icono-only del botón refresh no debe aplicar al botón de logout,
    // que no tiene ícono y depende del texto para ser visible.
    expect(css).toContain(".refresh:not(.logout-button) span { display:none; }");
    expect(css).not.toMatch(/\.refresh span \{ display:none; \}/);
  });

  it("el componente LogoutButton lleva la clase logout-button", async () => {
    const source = readFileSync(
      join(process.cwd(), "src/features/navigation/logout-button.tsx"),
      "utf8"
    );
    expect(source).toContain("logout-button");
  });

  it("la transformación mobile de tablas no usa selectores de elemento globales (rompían tablas en modales)", () => {
    // Antes: 'table,thead,tbody,tr,th,td { display:block' sin scope dentro del media
    // query convertía TODAS las tablas del DOM en bloques — incluidas las de modales.
    expect(css).not.toMatch(/^\s*table,thead/m);
    expect(css).not.toContain("overflow:visible; }table,thead");
    expect(css).toContain(".stock-table-wrap table,.stock-table-wrap thead");
  });

  it("la primera celda de orders-table pierde el min-width de 260px en mobile (overflow 519px en 375px)", () => {
    expect(css).toMatch(/\.orders-table td:first-child \{ display:block; min-width:0;/);
  });
});
