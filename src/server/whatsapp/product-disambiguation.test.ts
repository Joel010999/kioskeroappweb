import { beforeEach, describe, expect, it } from "vitest";
import { parseUserMessage } from "./router";
import {
  clearPendingClarification,
  resolvePendingClarification,
  setPendingClarification,
} from "./context";
import { buildDisambiguationCandidates } from "./processor";

const testPhone = "5493885196480";

const candidates = [
  { id: 100, label: "BAGGIO 200cc DURAZNO (18)", suggestedQuantity: 40, packageUnits: 18 },
  { id: 101, label: "BAGGIO 200cc MULTIFRUTA (18)", suggestedQuantity: 30, packageUnits: 18 },
  { id: 102, label: "BAGGIO 1L DURAZNO (8).", suggestedQuantity: 111, packageUnits: 8 },
  { id: 103, label: "BAGGIO 1L MULTIFRUTA (8)", suggestedQuantity: 80, packageUnits: 8 },
  { id: 104, label: "BAGGIO 200cc NARANJA (18)", suggestedQuantity: 68, packageUnits: 18 },
  { id: 105, label: "BAGGIO 125cc MULTIFRUTA (18).", suggestedQuantity: 23, packageUnits: 18 },
  { id: 106, label: "BAGGIO 1L NARANJA (8)", suggestedQuantity: 18, packageUnits: 8 },
];

function setPending() {
  setPendingClarification(testPhone, {
    intentType: "EXPLAIN_SUGGESTION",
    slots: {
      branchTarget: "CENTRO",
      branchId: 2,
      productSearch: "baggio",
      disambiguationCandidates: candidates,
    },
    clarificationType: "PRODUCT_DISAMBIGUATION",
  });
}

function resolvedArticleId(text: string) {
  setPending();
  const res = resolvePendingClarification(testPhone, text);
  return res.type === "RESOLVED" ? res.intent.slots.articleId : res;
}

describe("parseUserMessage — typos en 'por qué sugiere'", () => {
  it("entiende 'sufiere' como 'sugiere' y conserva el formato del producto", () => {
    const r = parseUserMessage("Baggio 125 multifruta por que sufiere 23 unidades");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
    expect(r.slots.productSearch).toBe("baggio 125 multifruta");
    expect(r.slots.mentionedQuantity).toBe(23);
  });

  it.each([
    "por que sugerie baggio naranja",
    "xq suguiere 5 baggio",
    "porqe sujiere baggio 1l naranja",
  ])("detecta EXPLAIN_SUGGESTION con typo: %s", (text) => {
    expect(parseUserMessage(text).type).toBe("EXPLAIN_SUGGESTION");
  });

  it.each(["por que llueve tanto", "cuanto stock hay de baggio"])(
    "no confunde con explicación: %s",
    (text) => {
      expect(parseUserMessage(text).type).not.toBe("EXPLAIN_SUGGESTION");
    }
  );
});

describe("parseUserMessage — la cantidad mencionada no contamina el nombre del producto", () => {
  it("'el sistema dice 5' separa la cantidad del producto", () => {
    const intent = parseUserMessage("por que el sistema dice 5 baggio naranja");
    expect(intent.type).toBe("EXPLAIN_SUGGESTION");
    expect(intent.slots.mentionedQuantity).toBe(5);
    expect(intent.slots.productSearch).toBe("baggio naranja");
  });

  it("conserva el tamaño que forma parte del nombre", () => {
    const intent = parseUserMessage("por que sugiere 23 unidades de baggio 125 multifruta");
    expect(intent.type).toBe("EXPLAIN_SUGGESTION");
    expect(intent.slots.mentionedQuantity).toBe(23);
    expect(intent.slots.productSearch).toBe("baggio 125 multifruta");
  });
});

describe("PRODUCT_DISAMBIGUATION — elección por número u ordinal", () => {
  beforeEach(() => {
    clearPendingClarification(testPhone);
  });

  it.each([
    ["5", 104],
    ["6", 105],
    ["7", 106],
    ["la 6", 105],
    ["opcion 6", 105],
    ["el numero 6", 105],
    ["#6", 105],
    ["sexto", 105],
    ["la sexta", 105],
    ["el septimo", 106],
    ["1", 100],
    ["primero", 100],
    ["segundo", 101],
  ])("resuelve %s → artículo %s", (text, articleId) => {
    expect(resolvedArticleId(text)).toBe(articleId);
  });

  it.each(["9", "0"])("repite la pregunta fuera de rango: %s", (text) => {
    setPending();
    const res = resolvePendingClarification(testPhone, text);
    expect(res.type).toBe("RE_PROMPT");
    if (res.type === "RE_PROMPT") {
      expect(res.message).toContain("entre 1 y 7");
    }
  });

  it("'9043' sigue yendo por código de artículo", () => {
    expect(resolvedArticleId("9043")).toBe(9043);
  });

  it("'1 litro multifruta' no se toma como la opción 1", () => {
    expect(resolvedArticleId("1 litro multifruta")).not.toBe(100);
  });
});

describe("PRODUCT_DISAMBIGUATION — respuesta por cantidad sugerida", () => {
  beforeEach(() => {
    clearPendingClarification(testPhone);
  });

  it.each([
    ["23 unidades", 105],
    ["la de 23", 105],
    ["el de 23 unidades", 105],
    ["la de 111", 102],
  ])("resuelve %s → artículo %s", (text, articleId) => {
    expect(resolvedArticleId(text)).toBe(articleId);
  });

  it("'la de 99' repite la pregunta cuando no hay una única opción", () => {
    setPending();
    const res = resolvePendingClarification(testPhone, "la de 99");
    expect(res.type).toBe("RE_PROMPT");
    if (res.type === "RE_PROMPT") {
      expect(res.message).toContain("No encontré una única opción");
    }
  });
});

describe("PRODUCT_DISAMBIGUATION — respuesta con nombre de producto", () => {
  beforeEach(() => {
    clearPendingClarification(testPhone);
  });

  it("resuelve la frase completa de la usuaria contra los candidatos", () => {
    setPending();
    const res = resolvePendingClarification(testPhone, "Baggio 125 multifruta por que sufiere 23 unidades");
    expect(res.type).toBe("RESOLVED");
    if (res.type === "RESOLVED") {
      expect(res.intent.type).toBe("EXPLAIN_SUGGESTION");
      expect(res.intent.slots.articleId).toBe(105);
      expect(res.intent.slots.mentionedQuantity).toBe(23);
    }
  });

  it("'125 multifruta' identifica la variedad", () => {
    expect(resolvedArticleId("125 multifruta")).toBe(105);
  });

  it("'baggio multifruta' ambiguo cae al fallback sin un único artículo", () => {
    setPending();
    const res = resolvePendingClarification(testPhone, "baggio multifruta");
    expect(res.type).toBe("RESOLVED");
    if (res.type === "RESOLVED") {
      expect(res.intent.slots.articleId).toBeUndefined();
      expect(res.intent.slots.productSearch).toBe("baggio multifruta");
    }
  });
});

describe("buildDisambiguationCandidates", () => {
  it("conserva id, label, suggestedQuantity y packageUnits", () => {
    const built = buildDisambiguationCandidates([
      { articleId: 105, description: "BAGGIO 125cc MULTIFRUTA (18).", suggestedQuantity: 23, packageUnits: 18 },
    ]);
    expect(built).toEqual([
      { id: 105, label: "BAGGIO 125cc MULTIFRUTA (18).", suggestedQuantity: 23, packageUnits: 18 },
    ]);
  });
});
