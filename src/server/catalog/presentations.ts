/**
 * Módulo de resolución y normalización de Presentaciones y Bultos comerciales
 * de La Casa del Kioskero.
 *
 * Determina si un producto se comercializa por Bulto (con su equivalencia en unidades),
 * por Unidad individual, o por otra unidad de medida real registrada en el sistema.
 */

export type ProductPresentation = {
  /** Tipo de presentación comercial ("Bulto", "Unidad", "Kg", "Litro", etc.) */
  presentation: string;
  /** Cantidad de unidades individuales que componen el bulto/paquete (null si es por unidad o no aplica) */
  packageUnits: number | null;
  /** Texto descriptivo legible para mostrar en listados y tablas (ej: "Bulto (18 u.)", "Unidad") */
  displayText: string;
  /** Texto compacto para etiquetas/badges visuales (ej: "Bulto x18", "Unidad") */
  badgeText: string;
};

/** Unidades de medida continuas (peso/volumen): se comercializan fraccionadas,
 *  nunca como "Unidad" aunque el bulto informado sea 1. */
function continuousPresentation(uMed: string): "Kg" | "Litro" | "Mililitro" | null {
  // "MILILITRO" contiene "LITRO": hay que resolverlo antes que el litro.
  if (uMed.includes("MILILITRO") || uMed === "ML") return "Mililitro";
  if (uMed.includes("KG") || uMed.includes("KILO")) return "Kg";
  if (uMed.includes("LITRO") || uMed === "L" || uMed === "LT" || uMed === "LTS") return "Litro";
  return null;
}

export function resolveProductPresentation(input?: {
  bulto?: string | number | null;
  unitMeasure?: string | null;
}): ProductPresentation {
  if (!input) {
    return {
      presentation: "No especificada",
      packageUnits: null,
      displayText: "-",
      badgeText: "-",
    };
  }

  // 1. Analizar el campo Bulto del catálogo real
  const bultoRaw = input.bulto;
  let bultoNum: number | null = null;

  if (typeof bultoRaw === "number" && Number.isFinite(bultoRaw) && bultoRaw > 0) {
    bultoNum = bultoRaw;
  } else if (typeof bultoRaw === "string" && bultoRaw.trim() !== "") {
    // El ERP puede enviar el bulto con coma decimal ("12,0").
    const parsed = Number(bultoRaw.trim().replace(",", "."));
    if (Number.isFinite(parsed) && parsed > 0) {
      bultoNum = parsed;
    }
  }

  // Si bulto es mayor a 1, el producto se comercializa en Bulto con su equivalencia en unidades
  if (bultoNum !== null && bultoNum > 1) {
    return {
      presentation: "Bulto",
      packageUnits: bultoNum,
      displayText: `Bulto (${bultoNum} u.)`,
      badgeText: `Bulto x${bultoNum}`,
    };
  }

  const uMed = (input.unitMeasure ?? "").trim().toUpperCase();

  // Si bulto es exactamente 1, es una Unidad individual — salvo que la unidad de
  // medida sea continua, en cuyo caso conserva su propia presentación.
  if (bultoNum === 1) {
    const continuous = continuousPresentation(uMed);
    if (continuous) {
      return {
        presentation: continuous,
        packageUnits: null,
        displayText: continuous,
        badgeText: continuous,
      };
    }
    return {
      presentation: "Unidad",
      packageUnits: 1,
      displayText: "Unidad",
      badgeText: "Unidad",
    };
  }

  // 2. Si no hay bulto numérico válido, inspeccionar unidad de medida
  if (uMed) {
    if (uMed === "1 UN" || uMed === "UN" || uMed === "UNIDAD" || uMed === "UNIDADES") {
      return {
        presentation: "Unidad",
        packageUnits: 1,
        displayText: "Unidad",
        badgeText: "Unidad",
      };
    }

    const continuous = continuousPresentation(uMed);
    if (continuous) {
      return {
        presentation: continuous,
        packageUnits: null,
        displayText: continuous,
        badgeText: continuous,
      };
    }

    // Si tiene un formato como "20 UN", "12 UN", etc.
    const matchUnits = uMed.match(/^(\d+)\s*UN/);
    if (matchUnits) {
      const units = Number(matchUnits[1]);
      if (units > 1) {
        return {
          presentation: "Bulto",
          packageUnits: units,
          displayText: `Bulto (${units} u.)`,
          badgeText: `Bulto x${units}`,
        };
      }
      return {
        presentation: "Unidad",
        packageUnits: 1,
        displayText: "Unidad",
        badgeText: "Unidad",
      };
    }

    // Cualquier otra unidad de medida real registrada
    return {
      presentation: input.unitMeasure!.trim(),
      packageUnits: null,
      displayText: input.unitMeasure!.trim(),
      badgeText: input.unitMeasure!.trim(),
    };
  }

  // 3. Sin datos de presentación registrados
  return {
    presentation: "No especificada",
    packageUnits: null,
    displayText: "-",
    badgeText: "-",
  };
}
