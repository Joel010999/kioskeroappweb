import { describe, expect, it } from "vitest";
import { formatReplenishmentResponse } from "./formatters";

describe("QA-030: stock negativo no se presenta como 'Pedir: 0 u.'", () => {
  const baseData = {
    branchName: "Centro",
    planningDate: "2026-12-26",
    totalSuggested: 2,
    isDepotCurrent: true,
  };

  it("un artículo NEGATIVE_STOCK va a la sección de revisión manual, sin cantidad a pedir", () => {
    // Evidencia WA-SIM-16: art. 1025 con stock -2 salía como "Pedir: 0 u.".
    const text = formatReplenishmentResponse({
      ...baseData,
      items: [
        {
          articleId: 1025,
          description: "Alfajor Triple",
          stockCurrent: -2,
          stockDepot: 40,
          suggestedQuantity: 0,
          weeklyDemand: 5,
          status: "NEGATIVE_STOCK",
        },
        {
          articleId: 1001,
          description: "Caramelo Masticable",
          stockCurrent: 2,
          stockDepot: 30,
          suggestedQuantity: 16,
          weeklyDemand: 8,
          status: "SUGGESTION_AVAILABLE",
        },
      ],
    });

    // El negativo NO puede aparecer con una cantidad a pedir.
    expect(text).not.toMatch(/Alfajor Triple[\s\S]{0,120}Pedir:/);
    // Va en la sección de revisión manual con su stock real visible.
    expect(text).toContain("Revisión manual");
    expect(text).toContain("Alfajor Triple");
    expect(text).toContain("-2 u.");
    // El artículo normal sigue igual.
    expect(text).toMatch(/Caramelo Masticable[\s\S]{0,120}\*Pedir: 16 u\.\*/);
  });

  it("un stock negativo sin status explícito también se clasifica como revisión manual", () => {
    const text = formatReplenishmentResponse({
      ...baseData,
      items: [
        {
          articleId: 2001,
          description: "Gaseosa Cola",
          stockCurrent: -7,
          stockDepot: null,
          suggestedQuantity: 0,
          weeklyDemand: null,
        },
      ],
    });

    expect(text).not.toContain("Pedir: 0 u.");
    expect(text).toContain("Revisión manual");
    expect(text).toContain("-7 u.");
  });

  it("un pedido sin negativos no muestra la sección de revisión manual", () => {
    const text = formatReplenishmentResponse({
      ...baseData,
      items: [
        {
          articleId: 1001,
          description: "Caramelo Masticable",
          stockCurrent: 2,
          stockDepot: 30,
          suggestedQuantity: 16,
          weeklyDemand: 8,
          status: "SUGGESTION_AVAILABLE",
        },
      ],
    });

    expect(text).not.toContain("Revisión manual");
    expect(text).toContain("Pedir: 16 u.");
  });

  it("la cantidad cero legítima (target cubierto) no existe más como salida del motor para negativos", () => {
    // Guarda de regresión del defecto original: ningún ítem con sugerencia 0 y stock
    // negativo puede imprimirse como "Pedir: 0 u." sin importar qué status traiga.
    const text = formatReplenishmentResponse({
      ...baseData,
      items: [
        {
          articleId: 3001,
          description: "Chicle Menta",
          stockCurrent: -1,
          stockDepot: 5,
          suggestedQuantity: 0,
          weeklyDemand: 3,
          status: null,
        },
      ],
    });

    expect(text).not.toContain("Pedir: 0 u.");
  });
});
