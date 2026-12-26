-- QA-052: exclusiones/inclusiones manuales de reposición por artículo.
--
-- Los pseudo-artículos de no-mercadería (descripciones cuyo primer token es VIRTUAL,
-- ENVIO, ENVÍO, ENVIOS, ENVÍOS, CARGA o RECARGA) se excluyen automáticamente de
-- sugerencias, pedidos y reposición. Esta tabla guarda las excepciones caso por caso
-- confirmadas por el negocio:
--
--   include_in_replenishment = true   → el artículo SÍ entra a reposición aunque la
--                                       regla automática lo excluya (ej. un artículo
--                                       de servicio que igualmente necesita control).
--   include_in_replenishment = false  → el artículo se excluye aunque la regla
--                                       automática no lo atrape (ej. una variante
--                                       nueva de pseudo-artículo no prevista).
--
-- La clave es por organización: la naturaleza de no-mercadería es del artículo en sí,
-- no de una sucursal puntual.
CREATE TABLE IF NOT EXISTS article_replenishment_overrides (
  organization_id integer NOT NULL,
  article_id integer NOT NULL,
  include_in_replenishment boolean NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, article_id)
);
