<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Notas operativas del proyecto

### Dependencias
- `xlsx` está vendorado en `vendor/xlsx-0.20.3.tgz` (SheetJS ya no publica en npm; la 0.18.5 de npm tenía CVEs sin fix). Para actualizarla: bajar el tarball nuevo de https://cdn.sheetjs.com a `vendor/` y ajustar la ruta en package.json.
- Las migraciones SQL en `migrations/` se aplican manualmente. Antes de cada deploy verificar cuáles faltan en producción: `021_replenishment_by_supplier.sql`, `022_session_revocation.sql` (obligatoria: `getCurrentUser` lee `session_invalidated_at` en cada request), `023_multiple_orders_per_supplier_week.sql` (QA-051: elimina el índice único por semana/proveedor), `024_article_replenishment_overrides.sql` (QA-052: excepciones de exclusión), `025_platform_admin_role.sql` (transitoria, ya aplicada), `026_remove_platform_admin_role.sql` (correctiva: elimina las membresías `ADMIN` y restaura el CHECK a solo `PV_OPERATOR`/`WAREHOUSE_OPERATOR` — el modelo de autorización es exclusivamente por local, no existe rol global), `027_sources_active_uniqueness.sql` (índice único parcial: un solo source activo por organización+sucursal) y `028_auth_rate_limits.sql` (QA-015: rate limiting de login persistido; obligatoria porque `recordLoginAttempt`/`isRateLimited` leen y escriben `auth_rate_limits` en cada login).

### Stock de depósito
- La fuente única del stock de depósito es el pipeline automático diario (`stock_levels_raw`). La carga manual de Excel fue eliminada por decisión de Lorenzo; `stock_snapshots`/`stock_snapshot_items` permanecen solo como archivo histórico y no deben consultarse para stock ni frescura. No crear migraciones destructivas contra esas tablas.

### Reposición (reglas de negocio implementadas)
- **QA-049**: los pedidos internos en tránsito (CONFIRMED, RECEIVED_BY_WAREHOUSE, IN_PREPARATION, PARTIALLY_PREPARED, PREPARED siempre; DISPATCHED/PARTIALLY_RECEIVED dentro de una ventana de 14 días como salvavidas ante recepciones nunca marcadas) descuentan de la sugerencia: `sugerido = max(0, objetivo − stock − en_camino)`. DISPATCHED descuenta solo el remanente no recibido.
- **QA-050**: `base_stock` es piso del objetivo: `objetivo = MAX(demanda_calculada, base_stock)`. El piso se satisface con stock físico + lo que viene en camino, y manda con historia insuficiente, sin ventas o demanda irregular (si el stock no lo cubre). Tests de regresión en `qa050-base-stock-floor.test.ts`.
- **QA-051**: se permiten múltiples pedidos al mismo proveedor en la misma semana. Protección anti-duplicados: la idempotency_key se genera al abrir el modal de confirmación (un reintento dentro del mismo modal no duplica; reabrir el modal es un intento nuevo legítimo) y la pantalla recarga la proyección tras confirmar (lo recién pedido descuenta vía QA-049).
- **QA-051 (cancelación)**: un pedido solo puede cancelarse en `DRAFT` o `CONFIRMED`. Desde `IN_PREPARATION` en adelante la cancelación está prohibida — el trabajo de armado ya empezó y no se tira. El rechazo sale con mensaje claro en español según el estado (`cancellationRejectionMessage` en `src/server/orders/rules.ts`, mapeado a 400 vía `RequestValidationError`); el botón Cancelar de la UI solo aparece en `DRAFT`/`CONFIRMED` para el PV origen (depósito no cancela desde QA-034).
- **QA-052**: no-mercadería excluida de sugerencias/pedidos/reposición. Regla: el PRIMER token de la descripción normalizada ∈ {VIRTUAL, ENVIO, ENVÍO, ENVIOS, ENVÍOS, CARGA, RECARGA} (verificado contra producción: excluye exactamente ENVIOS 1202, ENVIO 2450, VIRTUAL 60028, RECARGA 30 60025 sin atrapar CARGADOR/RECARGABLE reales). Lógica en `src/server/catalog/non-merchandise.ts`. Alcance: motor de reposición (la confirmación rechaza artículos fuera de la proyección automáticamente). La importación de Excel de proveedores NO filtra — no es necesario (los archivos de proveedores no traen pseudo-artículos) pero queda como límite conocido.
- **Historial de 2 años (reunión con Lorenzo, 22/12/2026)**: la transcripción confirma que pidió combinar 2 años completos, últimas 6 semanas, mismas 6 semanas del año anterior y estacionalidad. Backtest con cobertura real de 20 días: aplicar 104 semanas globalmente empeora WAPE (31,70% → 34,56%). La variante validada usa el promedio neto de 104 semanas solo cuando no hubo ventas en las últimas 6 pero existe señal estacional positiva del año anterior; mejora WAPE total a 31,48% y el segmento estacional puro de 102,71% a 94,58%. Evidencia y método en `scripts/backtest/LORENZO_TWO_YEARS.md`.
- **Excepciones QA-052** (tabla `article_replenishment_overrides`, migración 024, se administra por SQL):
  - Forzar inclusión de un excluido: `INSERT INTO article_replenishment_overrides (organization_id, article_id, include_in_replenishment, note) VALUES (1, 60028, true, 'motivo') ON CONFLICT (organization_id, article_id) DO UPDATE SET include_in_replenishment = true, updated_at = now();`
  - Forzar exclusión de uno no detectado: mismo insert con `false`.
  - Quitar la excepción (vuelve a la regla automática): `DELETE FROM article_replenishment_overrides WHERE organization_id = 1 AND article_id = 60028;`

### Migraciones y scripts operativos
- Las migraciones históricas ya aplicadas quedan congeladas aunque contengan operaciones destructivas o correctivas (`013`, `015`, `026` incluyen `DELETE`; varias reemplazan CHECK constraints). No se editan para adaptarlas: toda migración nueva debe ser aditiva y retrocompatible (crear con `IF NOT EXISTS`, agregar columnas nullable/con default seguro, backfill idempotente y constraints nuevos sin romper datos existentes).
- `scripts/provision-user.mjs` no contiene credenciales hardcodeadas: pide la password por prompt oculto y exige `DATABASE_URL`. Uso correcto: `node scripts/provision-user.mjs <email> <organization_id>` (o `PROVISION_ORGANIZATION_ID`). Solo actualiza un usuario existente; si el email no matchea exactamente una fila, hace rollback y falla. No usarlo para crear membresías ni para cambiar organizaciones sin validar antes el usuario objetivo.

### Performance SQL (QA-042)
- Auditoría de endpoints calientes (`/api/replenishment/weekly`, `/api/dashboard`, `/api/base-stock`, `/api/orders`): las lecturas principales ya usan agregaciones, JOINs o CTEs; no se encontró un N+1 barato y seguro en un GET que justifique reescritura. Quedan como mejora futura los loops de escritura transaccional por ítem en creación/confirmación/despacho/recepción de pedidos: pueden batcharse con `unnest`/CTE, pero exigen tests de orden de eventos e idempotencia y no son un hot-path de lectura.

### Autenticación y autorización
- `getAuthorizedContext` es SOLO para páginas: redirige a `/login` si la sesión es inválida. Las APIs deben usar `getCurrentUser` directamente (devuelve null → 401).
- Logout invalida TODAS las sesiones del usuario (timestamp `session_invalidated_at`, comparado contra el `iat` del token).
- La autorización es exclusivamente por local: cada cuenta opera solo su sucursal (`PV_OPERATOR` en Centro/Jardín, `WAREHOUSE_OPERATOR` en Depósito). No existe rol `ADMIN` ni política de administración de plataforma — la vinculación del bot de WhatsApp es solo de infraestructura (Railway); el endpoint `/api/admin/whatsapp/pairing` fue eliminado y responde 404.
- CSRF: `src/proxy.ts` valida el `Origin` en TODOS los requests no seguros (POST/PUT/DELETE/…) a `/api/*` contra el origen esperado (respeta `x-forwarded-host`/`x-forwarded-proto`); rechaza con `403 CSRF_VALIDATION_FAILED`. No hay excepciones — login/logout incluidos. Los métodos GET/HEAD/OPTIONS pasan sin Origin.
- El bot de WhatsApp (`whatsapp-daemon.mjs` y `src/server/whatsapp/queries.ts`) exige `DASHBOARD_ORGANIZATION_ID` configurado como entero positivo: sin fallback a `1` ni a `DASHBOARD_SOURCE_ID`; un source ausente en la tabla `sources` falla en vez de esconder configuración rota.
- El rate limiting del login persiste en PostgreSQL (`auth_rate_limits`, migración 028), compartido entre instancias/deploys. Cada registro de intento filtra timestamps fuera de la ventana de 10 minutos en el mismo upsert transaccional; no requiere job de limpieza para este volumen.

### Verificación
- `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test` — usar npm.cmd (no npm) en PowerShell.

## Decisiones de negocio confirmadas por Mónica

QA-049, QA-050, QA-051 y QA-052 están **implementadas** — ver "Reposición (reglas de negocio implementadas)" más arriba.

### Calibración pendiente
QA-044 (backtest original con 10 días vs. producción con 20) queda resuelto para la variante de Lorenzo por `scripts/backtest/lorenzo-two-years.mjs`, que evalúa 20 días. No confundir QA-044 con el pedido de los dos años: son observaciones distintas.
