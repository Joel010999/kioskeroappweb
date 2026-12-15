/**
 * Canonical net-sales rule used by dashboard analytics.
 *
 * Net sales units only count retail sales documents (VT: TICK/PRES/FACV)
 * minus sales credit notes (IN: NC_V/NC_F).
 *
 * Internal transfer comprobantes are excluded entirely:
 * - HOJD (IN): merchandise received from the depot must NOT subtract from sales.
 * - HOJC (VT): merchandise shipped to branches is not a retail sale.
 * - DEVM (IN): merchandise returned to the depot is not a sales reversal.
 */
const salesComprobantes = ["TICK", "PRES", "FACV"];
const creditNoteComprobantes = ["NC_V", "NC_F"];

export function signedQuantity(tipomov: string, cantidad: number, codcom: string): number {
  const movement = tipomov.trim();
  const comprobante = codcom.trim();
  if (movement === "VT" && salesComprobantes.includes(comprobante)) return cantidad;
  if (movement === "IN" && creditNoteComprobantes.includes(comprobante)) return -cantidad;
  return 0;
}

/** SQL fragment: contribution of each movement row to net sales units. */
export const signedQuantitySql = `
  CASE
    WHEN TRIM(m.tipomov) = 'VT' AND TRIM(m.codcom) IN ('TICK', 'PRES', 'FACV') THEN m.cantidad
    WHEN TRIM(m.tipomov) = 'IN' AND TRIM(m.codcom) IN ('NC_V', 'NC_F') THEN -m.cantidad
    ELSE 0
  END
`;

/** SQL fragment: whether a movement row contributes to net sales at all. */
export const netSalesRowSql = `
  (
    (TRIM(m.tipomov) = 'VT' AND TRIM(m.codcom) IN ('TICK', 'PRES', 'FACV'))
    OR (TRIM(m.tipomov) = 'IN' AND TRIM(m.codcom) IN ('NC_V', 'NC_F'))
  )
`;
