import { describe, expect, it } from "vitest";
import { resolveProductPresentation } from "./presentations";

describe("resolveProductPresentation", () => {
  it("resolves products with bulto > 1 as Bulto with equivalence", () => {
    const res18 = resolveProductPresentation({ bulto: "18", unitMeasure: "1 UN" });
    expect(res18.presentation).toBe("Bulto");
    expect(res18.packageUnits).toBe(18);
    expect(res18.displayText).toBe("Bulto (18 u.)");
    expect(res18.badgeText).toBe("Bulto x18");

    const res24 = resolveProductPresentation({ bulto: 24, unitMeasure: "1 UN" });
    expect(res24.presentation).toBe("Bulto");
    expect(res24.packageUnits).toBe(24);
    expect(res24.displayText).toBe("Bulto (24 u.)");
    expect(res24.badgeText).toBe("Bulto x24");
  });

  it("resolves products with bulto = 1 as Unidad", () => {
    const res1 = resolveProductPresentation({ bulto: "1", unitMeasure: "1 UN" });
    expect(res1.presentation).toBe("Unidad");
    expect(res1.packageUnits).toBe(1);
    expect(res1.displayText).toBe("Unidad");
    expect(res1.badgeText).toBe("Unidad");
  });

  it("parses bulto with decimal comma and keeps bulto > 1 prevalent", () => {
    const res = resolveProductPresentation({ bulto: "12,0", unitMeasure: "1 UN" });
    expect(res.presentation).toBe("Bulto");
    expect(res.packageUnits).toBe(12);
    expect(res.displayText).toBe("Bulto (12 u.)");
  });

  it("keeps continuous unit measure when bulto = 1 (QA-038)", () => {
    expect(resolveProductPresentation({ bulto: "1", unitMeasure: "KG" }).presentation).toBe("Kg");
    expect(resolveProductPresentation({ bulto: 1, unitMeasure: "LITROS" }).presentation).toBe("Litro");
    const ml = resolveProductPresentation({ bulto: "1", unitMeasure: "MILILITRO" });
    expect(ml.presentation).toBe("Mililitro");
    expect(ml.packageUnits).toBeNull();
  });

  it("resolves every continuous unit alias without bulto (QA-038)", () => {
    expect(resolveProductPresentation({ bulto: null, unitMeasure: "KG " }).presentation).toBe("Kg");
    expect(resolveProductPresentation({ bulto: null, unitMeasure: "KILOS" }).presentation).toBe("Kg");
    expect(resolveProductPresentation({ bulto: null, unitMeasure: "LT" }).presentation).toBe("Litro");
    expect(resolveProductPresentation({ bulto: null, unitMeasure: "LTS" }).presentation).toBe("Litro");
    expect(resolveProductPresentation({ bulto: null, unitMeasure: "ML" }).presentation).toBe("Mililitro");
    expect(resolveProductPresentation({ bulto: null, unitMeasure: "MILILITROS" }).presentation).toBe("Mililitro");
  });

  it("resolves unit measure when bulto is missing or zero", () => {
    const resKg = resolveProductPresentation({ bulto: null, unitMeasure: "KG" });
    expect(resKg.presentation).toBe("Kg");
    expect(resKg.packageUnits).toBeNull();
    expect(resKg.displayText).toBe("Kg");

    const resLitro = resolveProductPresentation({ bulto: "0", unitMeasure: "Litro" });
    expect(resLitro.presentation).toBe("Litro");
    expect(resLitro.packageUnits).toBeNull();

    const resUn = resolveProductPresentation({ bulto: "", unitMeasure: "1 UN" });
    expect(resUn.presentation).toBe("Unidad");
    expect(resUn.packageUnits).toBe(1);

    const res12Un = resolveProductPresentation({ bulto: null, unitMeasure: "12 UN" });
    expect(res12Un.presentation).toBe("Bulto");
    expect(res12Un.packageUnits).toBe(12);
  });

  it("handles missing or unrecorded presentation safely without inventing data", () => {
    const resEmpty = resolveProductPresentation({});
    expect(resEmpty.presentation).toBe("No especificada");
    expect(resEmpty.packageUnits).toBeNull();
    expect(resEmpty.displayText).toBe("-");

    const resNull = resolveProductPresentation(undefined);
    expect(resNull.presentation).toBe("No especificada");
    expect(resNull.displayText).toBe("-");
  });
});
