# Matriz de cierre de auditoría QA-001..QA-052

Fuente: `INFORME_FINAL_AUDITORIA.pdf` del 21/12/2026. Esta matriz compara cada ficha con el código desplegado después de las migraciones 021–026. `CERRADO` exige implementación y evidencia automatizada o live; `PARCIAL` conserva al menos una causa original; `ABIERTO` todavía reproduce el diseño defectuoso en el código actual.

| QA | Estado | Evidencia o pendiente actual |
|---|---|---|
| 001 | CERRADO | El endpoint web de pairing fue eliminado; devuelve 404. Vinculación solo por infraestructura. |
| 002 | CERRADO | Decisión de Lorenzo 2026-12-28: eliminada la carga manual — el pipeline automático diario es la fuente única de stock. Eliminados página `/deposit/upload`, API `/api/snapshots`, parser, política `canManageDepotStock` y tarjeta del dashboard. Frescura del bot ahora usa exclusivamente `MAX(stock_levels_raw.source_seen_at)`. Tablas `stock_snapshots*` permanecen como archivo histórico. Razón original (corregir stocks negativos/raros del automático) anotada por si se retoma con otro diseño. |
| 003 | CERRADO | Logout revoca todas las sesiones mediante `session_invalidated_at` e `iat`. |
| 004 | CERRADO | El remitente se autoriza antes de descargar/transcribir audio; test `qa004-audio-auth`. |
| 005 | CERRADO | Pedidos usan organización de sesión; bot exige `DASHBOARD_ORGANIZATION_ID` sin fallback. |
| 006 | CERRADO | Se permiten múltiples pedidos, incluso al mismo proveedor/semana; idempotencia por intento. |
| 007 | CERRADO | Confirmación usa dataset completo y exportación recupera todas las páginas. |
| 008 | CERRADO | Señal estacional evita `NO_DEMAND`; variante selectiva de 104 semanas validada por backtest. |
| 009 | CERRADO | Semanas previas al corte histórico no se rellenan con cero. |
| 010 | CERRADO | Round-trip conserva cantidades e ignora `TOTAL/TOTALES`. |
| 011 | CERRADO | Importación rechaza inexistentes, inactivos y proveedor directo incorrecto. |
| 012 | CERRADO | Casts protegidos para `idarti`/`fedepo` y pruebas de datos sucios. |
| 013 | CERRADO | Páginas y APIs legacy `/orders/suggestions` y `/workspaces` eliminadas del build (verificado en `next build`); `parseDepotStockExcel` reubicado a `src/server/deposit/excel.ts` para el flujo vigente de snapshots. Tablas `order_workspaces*` huérfanas permanecen en DB sin referencias de código (limpieza destructiva pendiente de decisión). |
| 014 | CERRADO | Orden, paginación, `SIN RUBRO` y período del fallback corregidos y probados. |
| 015 | CERRADO | Rate limiting persistente en PostgreSQL (`auth_rate_limits`, migración 028): ventana 10min/máx 10 intentos compartida entre instancias, transaccional con `FOR UPDATE`, decisión final ante carrera concurrente. Tests de login y QA-016 actualizados. |
| 016 | CERRADO | Idempotencia se valida con scope de organización/sucursal y locks de confirmación. |
| 017 | CERRADO | Next actualizado, SheetJS parcheado vendorado; `npm audit` informa 0 vulnerabilidades. |
| 018 | PARCIAL | Headers y CSRF same-origin están activos; PostgreSQL aún usa `rejectUnauthorized:false`. |
| 019 | CERRADO | Páginas redirigen sesión inválida; APIs responden 401. |
| 020 | CERRADO | Se resuelve el ID interno antes de mutaciones aunque la URL use `order_number`. |
| 021 | CERRADO | `IN_PREPARATION` inicializa aprobado desde solicitado y preparado en cero; regresión operacional impide despacho prematuro. |
| 022 | CERRADO | Editar/confirmar/cancelar exige PV de origen; preparar/despachar exige Depósito y recibir exige PV de origen. |
| 023 | CERRADO | Logout visible y con tamaño táctil en mobile/tablet. |
| 024 | CERRADO | CSS de tablas acotado y `/supply-rules` sin overflow confirmado en staging. |
| 025 | CERRADO | Pedido inexistente muestra error con retorno; inputs operativos ahora editan localmente y persisten solo en blur descartando valores ante error (QA-034). APIs de pedidos responden 401 sin sesión (antes 500) — verificado en staging live. |
| 026 | CERRADO | 364 días, NC y unidades continuas `KG/KILO/L/LT/LTS/ML` están cubiertas; no aplican `CEIL` y la UI limita a dos decimales. |
| 027 | PARCIAL | Endpoint y UI legacy eliminados; el modal de importación ahora valida contra `/api/catalog/article`. Resta decidir el uso interno residual de `getSuggestions` (demand.ts) en `createOrder`/`addItem` del repositorio de pedidos — decisión funcional separada documentada. |
| 028 | PARCIAL | Backend acepta sucursal autorizada y algunas pantallas listan membresías; falta recertificar UI multi-sucursal completa. No se requiere rol global. |
| 029 | CERRADO | Parsing estricto, miles/bultos, post-cancelación, autenticación y límites de archivo están cubiertos. |
| 030 | CERRADO | Paginación, stock negativo, articleId, frescura y enrutamiento del bot tienen regresiones específicas. |
| 031 | CERRADO | Política de migraciones documentada en AGENTS.md: históricas congeladas, nuevas aditivas/retrocompatibles/idempotentes. `provision-user.mjs` endurecido: organización explícita obligatoria, error+rollback si el email no matchea exactamente una fila. |
| 032 | CERRADO | Exportación limita concurrencia, PostgreSQL tiene `statement_timeout`, stock base valida catálogo, reglas incluyen artículos nuevos y Dashboard filtra activos. |
| 033 | CERRADO | Login valida `returnTo` local, maneja error de red y libera loading en `finally`. |
| 034 | CERRADO | UI de pedidos corregida: depósito ya no ve cancelar, cancelación PV pide confirmación con número/estado, stepper usa estados reales del backend (`RECEIVED_BY_WAREHOUSE`, `PARTIALLY_PREPARED`, `PREPARED`, `PARTIALLY_RECEIVED`), inputs operativos persisten solo en blur y descartan valores locales ante error, texto de stock depósito honesto. Acción confirmar pedido para borradores PV con explicación cuando no tiene ítems. |
| 035 | CERRADO | `%`, `_` y el carácter de escape se tratan como texto literal en dashboard, demanda, stock base, reglas y reposición. |
| 036 | CERRADO | JSON inválido responde 400, Excel y filenames se sanitizan, no se expone email y login ejecuta un scrypt uniforme. |
| 037 | CERRADO | `depot_committed_quantity` corregido: incluye CONFIRMED/IN_PREPARATION/PREPARED y DISPATCHED/PARTIALLY_RECEIVED por cantidad pendiente de recepción, excluye la sucursal consultada (evita duplicar QA-049). Expuesto en UI de reposición con tooltip explicativo. Assertions SQL fijan la semántica. |
| 038 | PARCIAL | `Bulto=1`, coma decimal y aliases Kg/Litro/Mililitro están corregidos; catálogo de proveedores sigue hardcodeado. |
| 039 | CERRADO | Exportación usa la misma preparación server-side para vista previa y archivo (contadores consistentes), filtrado `__SIN_PROVEEDOR__` con helper explícito, botones deshabilitados hasta tener preview, celdas numéricas con formato `0.##` (máx 2 decimales como la UI), modales de importación/confirmación limpian todo su estado al cerrar. |
| 040 | PARCIAL | Varias consultas del bot fueron corregidas; siguen pendientes cola por remitente, cache acotada y recertificación de comandos documentados. |
| 041 | CERRADO | Se quitó texto interno, acciones filtran por artículo, depósitos son dinámicos y limpiar una fecha no dispara un período inválido. |
| 042 | CERRADO | Auditados endpoints calientes: no hay N+1 de lectura barato/seguro — el motor usa CTEs y agregaciones. Loops de escritura por ítem están dentro de transacciones; conversión a unnest/CTE documentada como mejora futura en AGENTS.md. |
| 043 | CERRADO | Confirmación usa advisory lock y token estable por apertura del modal. |
| 044 | CERRADO | Backtest usa cobertura real de 20 días; dos años se aplican solo al caso estacional ganador. |
| 045 | ABIERTO | Persisten tests estructurales/mocks y falta E2E real de los controles críticos. |
| 046 | CERRADO | Template Excel requiere sesión y scope autorizado. |
| 047 | PARCIAL | Código legacy retirado (workspaces/suggestions) y `provision-user.mjs` endurecido con organización explícita. Resta limpieza editorial de documentación histórica en ACTUALIZACIONES.md — no afecta operación. |
| 048 | CERRADO | Navegación y targets táctiles corregidos; filenames seguros, meses bisiestos y día de planificación derivados del calendario. |
| 049 | CERRADO | Pedidos pendientes descuentan por estado, remanente y sucursal. |
| 050 | CERRADO | `base_stock` es piso `MAX(demanda, base_stock)`; cero significa piso cero, no “no pedir”. |
| 051 | CERRADO | Múltiples pedidos y duplicados Excel cerrados. Cancelación: solo DRAFT/CONFIRMED (regla confirmada — respuesta A); desde IN_PREPARATION o posterior el backend rechaza con mensaje claro en español vía 400 ("El pedido ya está en preparación en el depósito y no puede cancelarse."), la UI solo muestra cancelar en estados cancelables y la confirmación explícita se mantiene. Tests exhaustivos de matriz de estados, ruta y flujo e2e. |
| 052 | CERRADO | No-mercadería y overrides cerrados; módulos legacy `/orders/suggestions` y `/workspaces` eliminados del build. Excel de revisión manual existe. |

## Conteo inicial

- `CERRADO`: 34
- `PARCIAL`: 12
- `ABIERTO`: 6

El conteo es una línea base de trabajo, no una certificación final. Cada fila parcial/abierta debe pasar a cerrado con prueba automatizada y, cuando sea una interacción, evidencia de navegador en staging.

## Recertificación de navegador real (staging `d2f92d7`, 2026-12-28)

Recorrido E2E en navegador real (Orca/Chromium, headless y desktop) contra staging:

- Login con `returnTo=/base-stock` redirige correctamente tras autenticarse.
- Dashboard móvil 375px: sin overflow, filtro de atención aplica búsqueda por artículo, selector de depósito dinámico.
- Reposición: búsqueda `%` es literal en navegador real (0 resultados, request `search=%25`); menú de exportación ofrece pedido completo por todas las páginas; Excel descargado verificado: 16/16 filas, 253 unidades, encabezado `Solicitada`, estacional con sugerencia 19, piso de stock base 10.
- `/orders/999999` muestra error con enlace de retorno (no skeleton eterno); detalle de pedido real carga correctamente.
- Bandeja de depósito renderiza para usuario Depósito con navegación específica de rol.
- Defecto encontrado y corregido en la recertificación: chips de filtros de `/supply-rules` no envolvían (`flex-wrap:nowrap` heredado) y desbordaban ~150px en 375px. Fix `d2f92d7` verificado en vivo: `flex-wrap:wrap`, ancho 295/375px.
- Overflow horizontal medido en 375px sin desborde en `/dashboard`, `/replenishment`, `/base-stock`, `/orders`.

## Definiciones de negocio verificadas (2026-12-28)

- **Kilos/unidades continuas:** KG/KILO/L/LT/LTS/ML y variantes preservan decimales sin CEIL; UI muestra hasta 2 decimales con `Intl.NumberFormat` es-AR. Implementado — la duda cosmetic-restante (2 decimales fijos vs recortados) no afecta cálculo.
- **Notas de crédito:** `NC_V`/`NC_F` descuentan unidades netas por período (QA-026). La vinculación nota↔factura original no aplica al cálculo porque el sistema opera sobre netos de ERP ya consolidado — verificar con Lorenzo solo si aparece un caso de doble-descuento.
- **Sin proveedor:** pseudo-proveedor `__SIN_PROVEEDOR__`/`SIN_PROVEEDOR` tratado consistentemente en motor semanal (weekly-replenishment.ts:675), stock base (repository.ts:98), validación de importación Excel (excel-import.ts:531) y confirmación interna (internal-replenishment.ts). Artículos sin proveedor nunca matchean consultas de proveedor por nombre en el bot — comportamiento correcto.

## Hallazgo adicional de la recertificación live (2026-12-28)

- **APIs de pedidos devolvían 500 en vez de 401 sin sesión:** las 6 rutas bajo `src/app/api/orders/` usaban `getAuthorizedContext` (helper de páginas que hace `redirect("/login")`); en route handlers el `NEXT_REDIRECT` caía en el catch-all → 500. Confirmado en staging live (`/api/orders/13` sin sesión → 500). Corregido a `getCurrentUser()` que arroja `UnauthenticatedError` → 401; regresión en `src/app/api/orders/unauthenticated-401.test.ts`. Además `/api/orders/suggestions` (legacy eliminado) ahora cae en la ruta dinámica `[id]` y responde 400 por validación de id — comportamiento correcto.
