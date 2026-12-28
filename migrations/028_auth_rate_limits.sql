-- QA-015: rate limiting de login compartido entre instancias.
-- La implementación anterior vivía en memoria de proceso: un deploy o una segunda
-- instancia reiniciaba/dividía el contador de fuerza bruta. Esta tabla guarda los
-- timestamps de intentos fallidos por clave (IP) en PostgreSQL.
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key text PRIMARY KEY,
  attempts timestamptz[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
