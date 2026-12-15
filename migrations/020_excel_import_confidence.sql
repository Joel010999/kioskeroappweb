-- Migration 020: allow 'EXCEL' as confidence_at_creation for Excel-imported orders.
-- The import flow inserts 'EXCEL' because imported items carry no demand estimation,
-- but the CHECK constraint only allowed demand-derived confidences, so every
-- Excel order insert failed inside the transaction and no order was ever created.

ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_confidence_at_creation_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_confidence_at_creation_check CHECK (confidence_at_creation IN ('ALTA','MEDIA','BAJA','INSUFICIENTE','SEMANAL','EXCEL'));
