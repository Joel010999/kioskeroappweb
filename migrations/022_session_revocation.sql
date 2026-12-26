-- QA-017: revocación de sesiones al cerrar sesión.
-- Las cookies de sesión son stateless (HMAC) con validez de 7 días: antes, una cookie
-- copiada seguía siendo válida aunque el usuario cerrara sesión. Esta columna registra
-- el momento de la última invalidación; los tokens emitidos antes de ella se rechazan.
-- Aditiva: NULL en usuarios existentes = ninguna invalidación, sesiones actuales siguen válidas.
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_invalidated_at timestamptz;
