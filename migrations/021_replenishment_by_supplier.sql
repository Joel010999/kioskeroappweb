ALTER TABLE orders ADD COLUMN IF NOT EXISTS target_supplier text;

UPDATE orders
SET target_supplier = NULLIF(
  btrim(substring(notes FROM 'Proveedor[[:space:]]+(.+)$')),
  ''
)
WHERE order_type = 'INTERNAL_REPLENISHMENT'
  AND target_supplier IS NULL
  AND notes ~ 'Proveedor[[:space:]]+.+$';

DROP INDEX IF EXISTS orders_internal_replenishment_period_unique;
CREATE UNIQUE INDEX orders_internal_replenishment_period_unique
ON orders (
  COALESCE(organization_id, -1),
  origin_branch_id,
  destination_branch_id,
  planning_date,
  COALESCE(target_supplier, '__GENERAL__')
)
WHERE order_type = 'INTERNAL_REPLENISHMENT'
  AND status <> 'CANCELLED'
  AND status <> 'COMPLETED';

CREATE INDEX IF NOT EXISTS orders_internal_replenishment_supplier_idx
ON orders (
  COALESCE(organization_id, -1),
  origin_branch_id,
  destination_branch_id,
  planning_date,
  target_supplier
)
WHERE order_type = 'INTERNAL_REPLENISHMENT';
