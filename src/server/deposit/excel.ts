import * as xlsx from "xlsx";

export type DepotStockRow = {
  articleId: number;
  description: string;
  stock: number;
};

/**
 * Parser del Excel operativo de stock de depósito cargado en /deposit/upload.
 * Formato esperado de cada fila de datos: [id de artículo, descripción, stock].
 * Las filas de encabezado/categorías quedan descartadas porque no tienen id y
 * stock numéricos simultáneamente.
 */
export function parseDepotStockExcel(buffer: Buffer): DepotStockRow[] {
  const wb = xlsx.read(buffer, { type: "buffer" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = xlsx.utils.sheet_to_json<any[]>(ws, { header: 1 });

  const results: DepotStockRow[] = [];

  for (const row of rows) {
    if (!row || row.length === 0) continue;

    const id = parseInt(row[0], 10);
    const desc = row[1];
    const stock = parseFloat(row[2]);

    if (!isNaN(id) && typeof stock === "number" && !isNaN(stock)) {
      results.push({
        articleId: id,
        description: desc ? String(desc).trim() : "",
        stock,
      });
    }
  }

  return results;
}
