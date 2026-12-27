/**
 * QA-016: rate limiting en memoria para endpoints sensibles (login).
 * Sin límite, el login era vulnerable a fuerza bruta online contra las contraseñas
 * de los operarios — confirmado en la auditoría como ausencia total de protección.
 *
 * Implementación deliberadamente simple: ventana deslizante en memoria por clave.
 * Alcance honesto: suficiente para desplegar en una instancia única (Railway corre
 * un proceso). En multi-instancia el límite sería por instancia — se documenta como
 * limitación conocida; la alternativa correcta sería una store compartida (Redis/DB).
 */

type Bucket = { attempts: number[] };

const buckets = new Map<string, Bucket>();
const WINDOW_MS = 10 * 60 * 1000; // 10 minutos
const MAX_ATTEMPTS = 10; // 10 intentos por ventana por clave

// Limpieza periódica para no acumular claves muertas en procesos longevos.
const SWEEP_INTERVAL_MS = 30 * 60 * 1000;
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < SWEEP_INTERVAL_MS) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    bucket.attempts = bucket.attempts.filter((t) => now - t < WINDOW_MS);
    if (bucket.attempts.length === 0) buckets.delete(key);
  }
}

/** Registra un intento y devuelve true si la clave EXCEDE el límite (debe rechazarse). */
export function recordLoginAttempt(key: string, now = Date.now()): boolean {
  sweep(now);
  const bucket = buckets.get(key) ?? { attempts: [] };
  bucket.attempts = bucket.attempts.filter((t) => now - t < WINDOW_MS);
  const exceeded = bucket.attempts.length >= MAX_ATTEMPTS;
  if (!exceeded) bucket.attempts.push(now);
  buckets.set(key, bucket);
  return exceeded;
}

/** Solo verifica sin registrar — para decidir antes de procesar credenciales. */
export function isRateLimited(key: string, now = Date.now()): boolean {
  sweep(now);
  const bucket = buckets.get(key);
  if (!bucket) return false;
  bucket.attempts = bucket.attempts.filter((t) => now - t < WINDOW_MS);
  return bucket.attempts.length >= MAX_ATTEMPTS;
}

/** Solo para tests. */
export function resetRateLimits() {
  buckets.clear();
}

export const LOGIN_RATE_LIMIT = { windowMs: WINDOW_MS, maxAttempts: MAX_ATTEMPTS };
