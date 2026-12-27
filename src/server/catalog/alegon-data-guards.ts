/**
 * Guardas SQL contra datos sucios de Alegón (QA-012).
 *
 * Un solo registro malformado en stock_movements_raw tumbaba Dashboard y Reposición
 * con HTTP 500 para toda la sucursal:
 * - idarti numérico de 13 dígitos (EAN-13) pasa el regex '^[0-9]+$' pero desborda
 *   integer al castear (int4 máx. 2147483647).
 * - fedepo con formato inválido rompe el cast ::timestamp en medio de la consulta.
 *
 * Las filas que no pasan estas guardas se excluyen del cálculo: un movimiento sin
 * artículo o fecha parseables no puede asignarse a ningún producto ni semana.
 */

/**
 * Guarda para cast de idarti a integer: solo numéricos de hasta 9 dígitos
 * (999999999 < int4 máx.). Los ids de 10+ dígitos nunca pueden corresponder a un
 * products_raw.article_id (integer), así que excluirlos no pierde ventas reales.
 */
export function sqlInt4ArticleIdGuard(columnExpr: string): string {
  return `btrim(${columnExpr}) ~ '^[0-9]{1,9}$'`;
}

/**
 * Expresión de cast segura de idarti a integer: NULL cuando no es un int4 válido.
 */
export function sqlSafeArticleIdCast(columnExpr: string): string {
  return `(CASE WHEN ${sqlInt4ArticleIdGuard(columnExpr)} THEN btrim(${columnExpr})::integer ELSE NULL END)`;
}

/**
 * Guarda de formato ISO 8601 estricto para fedepo antes de castear a timestamp/date.
 * Valida fecha con rangos de calendario (mes 01-12, día 01-31) y hora opcional
 * (HH:MM[:SS[.fff]] con separador T o espacio, y zona opcional Z/±HH:MM).
 * Los registros que no cumplen el formato se excluyen del cálculo en vez de tumbar
 * la consulta completa.
 */
export function sqlValidFedepoGuard(columnExpr: string): string {
  return (
    `${columnExpr} ~ '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])` +
    `([T ](0\\d|1\\d|2[0-3]):[0-5]\\d(:[0-5]\\d(\\.\\d+)?)?(Z|[+-](0\\d|1\\d|2[0-3]):?[0-5]\\d)?)?$'`
  );
}

/**
 * Cast de fedepo a timestamp protegido por CASE: la guarda se evalúa antes que el
 * cast con independencia del orden de evaluación del planificador. Devuelve NULL
 * para registros malformados; las comparaciones con NULL no son verdaderas, así que
 * la fila queda excluida en vez de tumbar la consulta con un error de cast.
 */
export function sqlSafeFedepoTimestampCast(columnExpr: string): string {
  return `(CASE WHEN ${sqlValidFedepoGuard(columnExpr)} THEN ${columnExpr}::timestamp END)`;
}

/** Variante ::date del cast protegido (para filtros de corte de historia). */
export function sqlSafeFedepoDateCast(columnExpr: string): string {
  return `(CASE WHEN ${sqlValidFedepoGuard(columnExpr)} THEN ${columnExpr}::date END)`;
}
