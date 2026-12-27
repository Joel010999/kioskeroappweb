/**
 * QA-052 — Exclusión de no-mercadería de sugerencias/pedidos/reposición.
 *
 * El ERP Alegón convive con pseudo-artículos que no son mercadería física y no tienen
 * sentido en control de stock ni reposición: cargos de envío, cargas virtuales de
 * teléfono y ajustes. En los datos reales aparecen como artículos cuya descripción
 * empieza con un token de servicio:
 *
 *   - 1202  "ENVIOS"        (clasificación 0414343)
 *   - 2450  "ENVIO"         (clasificación 0243222)
 *   - 60028 "VIRTUAL"       (clasificación 0243223)
 *   - 60025 "RECARGA 30"    (clasificación 0243223)
 *
 * Regla: el PRIMER token (palabra) de la descripción normalizada está en el set.
 * Es deliberadamente estricta para no atrapar mercadería real:
 *   - "CARGADOR P/AUTO", "SONY CARGADOR C/PILAS" → primer token "CARGADOR" ≠ "CARGA"
 *   - "ENERGIZER RECARGABLE …", "RAYOVAC RECARGABLE …" → primer token no es "RECARGA"
 *
 * Excepciones caso por caso (Mónica): la tabla article_replenishment_overrides
 * (migración 024) permite forzar la inclusión de un artículo excluido por la regla
 * (include_in_replenishment = true) o forzar la exclusión de uno que la regla no atrapa
 * (false). Se administra por SQL — ver AGENTS.md.
 */

export const NON_MERCHANDISE_FIRST_TOKENS = [
  "VIRTUAL",
  "ENVIO",
  "ENVÍO",
  "ENVIOS",
  "ENVÍOS",
  "CARGA",
  "RECARGA",
] as const;

const TOKEN_SET = new Set<string>(NON_MERCHANDISE_FIRST_TOKENS);

/** Normaliza una descripción de Alegón: trim, colapso de espacios y mayúsculas. */
export function normalizeDescription(description: string): string {
  return description.trim().replace(/\s+/g, " ").toUpperCase();
}

/** ¿La descripción corresponde a un pseudo-artículo de no-mercadería? */
export function isNonMerchandiseDescription(description: string | null | undefined): boolean {
  if (!description) return false;
  const normalized = normalizeDescription(description);
  if (!normalized) return false;
  const firstToken = normalized.split(" ")[0];
  return TOKEN_SET.has(firstToken);
}

/**
 * Fragmento SQL: primer token de la descripción normalizada, en mayúsculas.
 * `descriptionExpression` es cualquier expresión SQL de texto (columna o payload).
 */
export function sqlFirstTokenExpression(descriptionExpression: string): string {
  return `upper(split_part(regexp_replace(btrim(coalesce(${descriptionExpression}, '')), '\\s+', ' ', 'g'), ' ', 1))`;
}

/**
 * Fragmento SQL booleano: verdadero cuando el artículo es no-mercadería por regla
 * (sin considerar overrides).
 */
export function sqlNonMerchandiseMatch(descriptionExpression: string): string {
  const tokens = NON_MERCHANDISE_FIRST_TOKENS.map((token) => `'${token}'`).join(", ");
  return `${sqlFirstTokenExpression(descriptionExpression)} IN (${tokens})`;
}
