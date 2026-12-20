import { describe, expect, it } from "vitest";
import { buildQuantityContrast, findExplainProductMatch } from "./explain-product-matcher";

type TestItem = {
  article_id: number;
  description: string;
  suggested_quantity: number | null;
  package_units?: number | null;
};

function item(
  article_id: number,
  description: string,
  suggested_quantity: number | null,
  package_units?: number | null,
): TestItem {
  return { article_id, description, suggested_quantity, package_units };
}

const items: TestItem[] = [
  item(6114, "BAGGIO 200cc MULTIFRUTA (18)", 193, 18),
  item(6112, "BAGGIO 200cc DURAZNO (18).", 88, 18),
  item(6122, "BAGGIO 1L DURAZNO (8).", 68, 8),
  item(6124, "BAGGIO 1L MULTIFRUTA (8)", 49, 8),
  item(6110, "BAGGIO 200cc NARANJA (18)", 34, 18),
  item(6120, "BAGGIO 1L NARANJA (8)", 18, 8),
  item(6113, "BAGGIO 200cc PERA (18)", 18, 18),
  item(2467, "ACEITE DE OLIVA 500CC LA POSTA (6).", 3, 6),
  item(2468, "ACEITE DE OLIVA 250CC LA POSTA (6).", 0, 6),
];

describe("findExplainProductMatch", () => {
  it("encuentra un producto específico por marca, tamaño y variedad", () => {
    const result = findExplainProductMatch(items, { productSearch: "baggio 200cc naranja" });
    expect(result.kind).toBe("match");
    if (result.kind === "match") expect(result.item.article_id).toBe(6110);
  });

  it("marca genérica plural sin variedad: devuelve candidatos en vez de elegir cualquiera", () => {
    const result = findExplainProductMatch(items, { productSearch: "baggios" });
    expect(result.kind).toBe("ambiguous");
    if (result.kind === "ambiguous") {
      expect(result.candidates.length).toBeGreaterThan(1);
      expect(result.candidates.some((c) => c.article_id === 6112)).toBe(true);
    }
  });

  it("usa la cantidad mencionada como bultos para desambiguar", () => {
    const result = findExplainProductMatch(items, { productSearch: "baggios", mentionedQuantity: 5 });
    expect(result.kind).toBe("match");
    if (result.kind === "match") expect(result.item.article_id).toBe(6112);
  });

  it("tolera unidades de medida separadas por espacio en audio/transcripción", () => {
    const result = findExplainProductMatch(items, { productSearch: "aceite de oliva 500 cc la posta" });
    expect(result.kind).toBe("match");
    if (result.kind === "match") expect(result.item.article_id).toBe(2467);
  });

  it("tolera plural y plural de jugo sin confundir con otros jugos", () => {
    const result = findExplainProductMatch(items, { productSearch: "jugos baggios" });
    expect(result.kind).toBe("ambiguous");
    if (result.kind === "ambiguous") {
      expect(result.candidates.every((c) => c.description.toLowerCase().includes("baggio"))).toBe(true);
    }
  });

  it("no fuerza coincidencias lejanas como 'bajos'", () => {
    const result = findExplainProductMatch(items, { productSearch: "bajos" });
    expect(result.kind).toBe("none");
  });
});

describe("buildQuantityContrast", () => {
  it("corrige cuando la cantidad mencionada no coincide con la real en bultos", () => {
    const r = buildQuantityContrast({ mentionedQuantity: 5, suggestedQuantity: 180, packageUnits: 18 });
    expect(r?.kind).toBe("mismatch");
    expect(r?.text).toContain("no sugiere 5");
  });

  it("acepta el redondeo a bulto entero (4,9 bultos ~ 5)", () => {
    const r = buildQuantityContrast({ mentionedQuantity: 5, suggestedQuantity: 88, packageUnits: 18 });
    expect(r?.kind).toBe("match");
  });

  it("acepta coincidencia exacta en unidades", () => {
    const r = buildQuantityContrast({ mentionedQuantity: 88, suggestedQuantity: 88, packageUnits: 18 });
    expect(r?.kind).toBe("match");
  });

  it("avisa cuando el producto no tiene sugerencia", () => {
    const r = buildQuantityContrast({ mentionedQuantity: 5, suggestedQuantity: 0, packageUnits: 18 });
    expect(r?.kind).toBe("no_suggestion");
    expect(r?.text).toContain("no sugiere pedir nada");
  });

  it("no opina sin cantidad mencionada", () => {
    expect(buildQuantityContrast({ suggestedQuantity: 88, packageUnits: 18 })).toBeNull();
  });
});
