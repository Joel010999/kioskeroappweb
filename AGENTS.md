<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Notas operativas del proyecto

### Dependencias
- `xlsx` está vendorado en `vendor/xlsx-0.20.3.tgz` (SheetJS ya no publica en npm; la 0.18.5 de npm tenía CVEs sin fix). Para actualizarla: bajar el tarball nuevo de https://cdn.sheetjs.com a `vendor/` y ajustar la ruta en package.json.
- Las migraciones SQL en `migrations/` se aplican manualmente. Antes de cada deploy verificar cuáles faltan en producción (en particular `021_replenishment_by_supplier.sql` y `022_session_revocation.sql` — esta última es obligatoria porque `getCurrentUser` lee `session_invalidated_at` en cada request).

### Autenticación y autorización
- `getAuthorizedContext` es SOLO para páginas: redirige a `/login` si la sesión es inválida. Las APIs deben usar `getCurrentUser` directamente (devuelve null → 401).
- Logout invalida TODAS las sesiones del usuario (timestamp `session_invalidated_at`, comparado contra el `iat` del token).
- `canAdministerPlatform` hoy delega en `canManageDepotStock` (operario de depósito = rol de máxima confianza). Es un stopgap documentado: no existe rol ADMIN en el schema.
- El rate limiting del login es en memoria por proceso — suficiente para una sola instancia; si se escala horizontalmente hace falta un store compartido.

### Verificación
- `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test` — usar npm.cmd (no npm) en PowerShell.

## Decisiones de negocio confirmadas por Mónica (implementar)

### QA-049 — Pedidos pendientes SÍ descuentan de la sugerencia
Los pedidos internos en estado CONFIRMED, IN_PREPARATION o DISPATCHED (todavía no recibidos por la sucursal) deben descontarse de la cantidad sugerida de reposición — "si ya pedí 50 y vienen en camino, no me las sugieras de nuevo".

### QA-050 — Stock base es piso mínimo que SIEMPRE manda
base_stock actúa como piso: la sugerencia es MAX(demanda_calculada, base_stock). Mónica lo pidió expresamente así — un producto con stock base 10 y demanda 3 sugiere mantener 10.

### QA-051 — Se permiten MÚLTIPLES pedidos al mismo proveedor en la misma semana
Cambiar la implementación actual (hoy: uno por proveedor por semana, UNIQUE parcial). Justificación del negocio: el sistema recomienda para ~20 días así que no debería ser frecuente, pero ante un pico inesperado de demanda el sistema debe estar preparado. Implica: quitar/aflojar la restricción 409 ORDER_ALREADY_EXISTS para mismo proveedor+semana, y revisar la UI que deshabilita la confirmación.

### QA-052 — Excluir no-mercadería (VIRTUAL, ENVÍOS, CARGA) CON excepciones
Exclusión global de esos rubros de sugerencias/pedidos/reposición, PERO con mecanismo de excepción caso por caso para artículos que sí necesiten control de stock. Implementación sugerida: tabla o flag por artículo (ej. include_in_replenishment override) — definir diseño al implementar.

### Pendiente adicional de la reunión con Lorenzo
Demanda con dos años completos de historial: NO implementar sin backtesting previo (QA-044 relacionado).
