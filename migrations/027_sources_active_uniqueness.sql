-- Cada sucursal puede tener una sola fuente activa por organización.
-- La aplicación ya falla si encuentra duplicados; este índice evita crearlos.
CREATE UNIQUE INDEX IF NOT EXISTS sources_one_active_per_branch_idx
  ON sources (organization_id, branch_id)
  WHERE is_active = true;
