import { query, withTransaction } from "@/server/db/client";

/**
 * QA-015: rate limiting persistente para endpoints sensibles (login).
 * Sin límite compartido, el login era vulnerable a fuerza bruta online y un deploy
 * o una segunda instancia reiniciaba/dividía los contadores en memoria.
 *
 * La store es PostgreSQL (`auth_rate_limits`, migración 028), compartida por todas
 * las instancias de la aplicación. Implementación deliberadamente simple para el
 * volumen bajo de login: ventana deslizante de timestamps por clave. Cada escritura
 * filtra los intentos fuera de ventana, así que no hace falta un job de limpieza;
 * pueden quedar filas de claves que no vuelven, pero son una fila pequeña por IP.
 */

const WINDOW_MS = 10 * 60 * 1000; // 10 minutos
const MAX_ATTEMPTS = 10; // 10 intentos por ventana por clave

type RateLimitRow = { attempts: unknown };

function attemptTimestampMs(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "string") {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  // Facilita tests de comportamiento con timestamps numéricos; PostgreSQL devuelve Date[].
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function attemptsWithinWindow(attempts: unknown, now: number): number[] {
  if (!Array.isArray(attempts)) return [];
  return attempts
    .map(attemptTimestampMs)
    .filter((ms): ms is number => ms !== null && now - ms < WINDOW_MS);
}

/** Registra un intento y devuelve true si la clave EXCEDE el límite (debe rechazarse). */
export async function recordLoginAttempt(key: string, now = Date.now()): Promise<boolean> {
  return withTransaction(async (client) => {
    // La fila se crea antes del SELECT FOR UPDATE para serializar también el primer
    // intento concurrente de una misma IP. INSERT ON CONFLICT se bloquea hasta que la
    // transacción que insertó la clave confirme; después el FOR UPDATE ordena writers.
    await client.query(
      "INSERT INTO auth_rate_limits (key) VALUES ($1) ON CONFLICT (key) DO NOTHING",
      [key],
    );
    const result = await client.query<RateLimitRow>(
      "SELECT attempts FROM auth_rate_limits WHERE key = $1 FOR UPDATE",
      [key],
    );

    const recentAttempts = attemptsWithinWindow(result.rows[0]?.attempts, now);
    const exceeded = recentAttempts.length >= MAX_ATTEMPTS;
    const nextAttempts = exceeded ? recentAttempts : [...recentAttempts, now];

    await client.query(
      "UPDATE auth_rate_limits SET attempts = $2::timestamptz[], updated_at = now() WHERE key = $1",
      [key, nextAttempts.map((ms) => new Date(ms))],
    );

    return exceeded;
  });
}

/** Solo verifica sin registrar — para decidir antes de procesar credenciales. */
export async function isRateLimited(key: string, now = Date.now()): Promise<boolean> {
  const result = await query<RateLimitRow>(
    "SELECT attempts FROM auth_rate_limits WHERE key = $1",
    [key],
  );
  return attemptsWithinWindow(result.rows[0]?.attempts, now).length >= MAX_ATTEMPTS;
}

export const LOGIN_RATE_LIMIT = { windowMs: WINDOW_MS, maxAttempts: MAX_ATTEMPTS };
