-- Rol ADMIN real para administración de plataforma.
--
-- Hasta aquí `canAdministerPlatform` delegaba en `canManageDepotStock` (operario de
-- depósito = rol de máxima confianza) porque el CHECK de memberships solo admitía
-- PV_OPERATOR y WAREHOUSE_OPERATOR. Esta migración incorpora el rol ADMIN y
-- convierte el acceso administrativo existente en membresías ADMIN separadas y
-- revocables sin quitar el rol operativo de depósito.
ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_role_check
  CHECK (role IN ('PV_OPERATOR','WAREHOUSE_OPERATOR','ADMIN'));

-- transición sin lockout: quienes administraban por ser depósito conservan acceso,
-- ahora mediante membresía ADMIN separada y revocable.
INSERT INTO memberships (user_id, organization_id, branch_id, role, active)
SELECT DISTINCT user_id, organization_id, branch_id, 'ADMIN', true
FROM memberships
WHERE role='WAREHOUSE_OPERATOR' AND active=true
ON CONFLICT (user_id, organization_id, branch_id, role) DO UPDATE
SET active=true, updated_at=now();
