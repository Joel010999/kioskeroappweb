# Actualizaciones — regla de cancelación de pedidos (QA-051)

Cambio implementado en la rama `desarrollo`. **No está desplegado** en ningún ambiente todavía.

- **QA-051 — cancelación solo en borrador o confirmado (regla confirmada por Mónica/Lorenzo)**: un pedido puede cancelarse únicamente mientras está en `DRAFT` o `CONFIRMED`. Una vez que depósito comienza la preparación (`IN_PREPARATION`) — y en cualquier estado posterior (`PREPARED`, `PARTIALLY_PREPARED`, `DISPATCHED`, `PARTIALLY_RECEIVED`, `COMPLETED`) — la cancelación está prohibida porque el trabajo de armado ya empezó y no se tira. La máquina de estados ya rechazaba esas transiciones, pero el operario recibía un error técnico en inglés ("Transition from IN_PREPARATION to CANCELLED is not allowed."); ahora el rechazo llega como 400 con un mensaje claro según el estado: "El pedido ya está en preparación en el depósito y no puede cancelarse.", "El pedido ya fue despachado por el depósito y no puede cancelarse.", etc. La UI ya era consistente con la regla (el botón Cancelar del detalle solo aparece en `DRAFT`/`CONFIRMED` para el PV origen, y depósito no ve cancelación desde QA-034) y queda verificada con tests de ruta, de transiciones y del flujo operativo end-to-end.

# Actualizaciones — eliminación de la carga manual de stock de depósito

Cambio implementado en la rama `desarrollo`. **No está desplegado** en ningún ambiente todavía.

- **Decisión de Lorenzo — el pipeline automático es la única fuente de stock de depósito**: se eliminaron la pantalla `/deposit/upload`, el API `/api/snapshots` y el parser Excel exclusivo de esa carga. La manual nunca se usó como fuente operativa vigente; desde este cambio, el stock se alimenta solo de la sincronización diaria automática (`stock_levels_raw`). El indicador de frescura del bot/auditoría ya no consulta cargas manuales: usa `MAX(stock_levels_raw.source_seen_at)` por sucursal (con los fallbacks automáticos existentes de `sources.last_seen_at` y `stock_movements_raw.received_at`). Las tablas `stock_snapshots`/`stock_snapshot_items` permanecen en la base como archivo histórico de las 21 cargas; no se creó ninguna migración destructiva.

# Actualizaciones — cierre de auditoría (legacy y rate limiting persistente)

Cambios implementados en la rama `desarrollo`. **No están desplegados** en ningún ambiente todavía.

- **QA-013/QA-027 — retiro de flujos legacy divergentes**: se eliminaron `/orders/suggestions`, `/api/orders/suggestions`, `/workspaces`, `/api/workspaces` y el repositorio legacy de workspaces. La reposición vigente es `/replenishment` + `/orders` con el motor semanal. El parser del Excel de stock de depósito se conserva en `src/server/deposit/excel.ts` porque lo usa la carga vigente `/api/snapshots`; la generación Excel exclusiva de workspaces se eliminó. Para reasignar códigos manualmente al importar pedidos, el modal ahora usa el endpoint mínimo `GET /api/catalog/article`, que valida el artículo contra `products_raw` de la sucursal autorizada sin exponer sugerencias legacy.
- **QA-015 — rate limiting de login persistente**: los intentos fallidos por IP se guardan en PostgreSQL (`auth_rate_limits`, migración `028_auth_rate_limits.sql`) en vez de memoria de proceso. El contador sobrevive deploys y es compartido si hay más de una instancia; la ventana sigue siendo 10 minutos y máximo 10 intentos. Cada registro limpia timestamps fuera de ventana en la misma transacción, sin job de mantenimiento. La migración 028 es obligatoria antes del deploy.

# Actualizaciones — cierre QA (segunda tanda)

Correcciones de la matriz de hallazgos implementadas en la rama `desarrollo`. **No están desplegadas** en ningún ambiente todavía.

- **QA-031 — stock base valida catálogo**: `upsertBranchBaseStock` verifica que el artículo exista en `products_raw` de la sucursal (`is_present`) antes de guardar; si no existe responde "El artículo no existe en el catálogo de la sucursal."
- **QA-032 — exportación y migraciones robustas**: la descarga completa de reposición trae las páginas en lotes de máximo 2 requests simultáneos; `migrate.mjs` toma un advisory lock de transacción para corridas concurrentes y el pool tiene `statement_timeout` de 30s; migración `027` agrega índice único de un solo source activo por sucursal; las reglas de abastecimiento listan todo el catálogo presente con LEFT JOIN (producto sin regla = UNDEFINED, y los conteos lo incluyen).
- **QA-035 — comodines literales en búsquedas**: `%`, `_` y `!` del texto buscado se escapan (`escapeLikePattern` + `ILIKE ... ESCAPE '!'`) en dashboard, demanda, reposición semanal, stock base y reglas de abastecimiento — buscar "50%" ya no actúa como comodín.
- **QA-036 — JSON, PII, Excel y timing de login**: todos los handlers parsean el body con `parseJsonObject` (JSON roto/array/null responde 400, no 500); los eventos de pedido ya no exponen el email del actor; las planillas exportadas sanitizan celdas que empiezan con `=`, `+`, `-`, `@` (anti formula-injection) y los nombres de archivo se sanea contra caracteres inválidos de Windows; el login siempre ejecuta una verificación scrypt (hash dummy para emails inexistentes) para no filtrar usuarios por tiempo de respuesta.
- **QA-041/048 — dashboard y fechas**: se quita texto interno de "ampliación de API"; los botones de atención filtran el stock por el primer artículo de la señal (o quedan deshabilitados si no hay); el selector de depósito lista los depósitos reales (`available_depos`) en vez de hardcodear "2"; los meses por nombre calculan su último día por año (febrero 2028 → 29); vaciar un input de fecha conserva la fecha previa en vez de disparar un período vacío; la explicación de reposición usa el día de semana real de la fecha de planificación (no siempre "sábado"); y los controles táctiles auditados de stock base, reglas y navegación suben a 44px.

# Actualizaciones — cierre QA (primera tanda)

Correcciones de la matriz de hallazgos implementadas en la rama `desarrollo`. **Desplegadas y validadas en staging** (commit `e55fae0`); todavía **no están en producción**.

- **QA-021 — preparación sin prellenar**: al iniciar la preparación, `prepared_quantity` arranca en 0 (antes se copiaba lo pedido) — el depósito declara lo que realmente preparó; `approved_quantity` sí arranca en lo pedido como punto de partida.
- **QA-022 — permisos granulares por local**: solo el punto de venta origen puede editar notas/ítems, confirmar y cancelar sus pedidos (`canEditOriginOrder`/`canConfirmOrder`/`canCancelOrder`). El depósito puede verlos, prepararlos y despacharlos, pero ya no puede modificarlos ni cancelarlos (antes `canModifyOrder` delegaba en `canViewOrder`).
- **QA-033 — login robusto**: un error de red muestra mensaje en vez de quedar colgado en silencio, el estado "Ingresando..." siempre se libera (finally), y tras el éxito se respeta `returnTo` solo si es un path local (`/...`, nunca `//externo`) con default `/dashboard`.
- **QA-026/038 — unidades continuas y presentación**: la clasificación continua cubre todos los alias (`KG/KILO/KILOS/L/LT/LTS/LITRO/LITROS/ML/MILILITRO/MILILITROS`) tras `UPPER(btrim)` y nunca aplica CEIL. El bulto con coma decimal ("12,0") se parsea; bulto > 1 sigue siendo Bulto, y bulto = 1 en un continuo conserva Kg/Litro/Mililitro en vez de forzar "Unidad".
- **QA-042 — rango máximo de período**: `parsePeriod` rechaza rangos de más de 366 días (`period cannot exceed 366 days.`).

# Actualizaciones — tanda de seguridad (CSRF, organización del bot, rol ADMIN)

Cambios de seguridad implementados en la rama `desarrollo`. **No están desplegados** en ningún ambiente todavía.

- **CSRF centralizado**: el proxy de Next valida el `Origin` en todo request mutante a `/api/*`; origen externo, ausente o malformado responde `403 CSRF_VALIDATION_FAILED`. Sin excepciones — login y logout incluidos.
- **Organización explícita del bot**: `DASHBOARD_ORGANIZATION_ID` es obligatorio en web y worker (entero positivo, sin fallback a `1`); el daemon aborta el arranque si falta o es inválido. Además, `resolveScope` ya no tolera un source ausente: una configuración rota falla en vez de quedar escondida.
- **Modelo de permisos por local, sin rol ADMIN**: cada cuenta maneja únicamente su local (Centro/Jardín/Depósito); confirmado por el usuario — no existe ni debe existir rol global. La migración `025` (ADMIN transitoria) queda como historia ya aplicada, y `026_remove_platform_admin_role.sql` elimina las membresías `ADMIN` y restaura el CHECK a solo `PV_OPERATOR`/`WAREHOUSE_OPERATOR`. Resultado final: el endpoint `/api/admin/whatsapp/pairing` se eliminó (responde 404) — ningún usuario de la app ve código ni estado de vinculación; vincular/recuperar el bot queda solo en infraestructura (Railway).

# Actualizaciones — tanda de enero de 2027 (reglas de reposición de Mónica)

Cambios confirmados por Mónica y Lorenzo en la revisión de la lógica de reposición, ya implementados en la rama `desarrollo`. **Nada de esto está en producción todavía.** Estado de calidad: typecheck y lint sin errores; suite en verde (781 tests, 88 archivos).

## Lo que cambió en criollo

### 1. Lo que ya pediste no se vuelve a sugerir
Si la semana ya tiene un pedido en camino (confirmado, en preparación o despachado), esas unidades **descuentan** de la sugerencia. Ejemplo: el sistema quiere llegar a 128, tenés 3 en góndola y ya pediste 50 que están en preparación — la sugerencia es 75, no 125. Antes los pedidos en camino no contaban y el sistema sugería de nuevo lo mismo. Si el pedido despachado ya se recibió parcialmente, solo descuenta el remanente que falta recibir.

### 2. El stock base manda siempre
El stock base funciona como **piso**: la sugerencia apunta a MAX(demanda calculada, stock base). Si un producto tiene stock base 10 y la demanda dice 3, el sistema sugiere mantener 10. Esto ya funcionaba así y quedó verificado con tests de regresión.

### 3. Se puede pedir al mismo proveedor más de una vez por semana
Antes el sistema bloqueaba el segundo pedido al mismo proveedor en la misma semana. Ahora se permite: ante un pico inesperado de demanda no hay que esperar a la semana siguiente. Protecciones contra duplicados accidentales: reintentar la misma confirmación no duplica el pedido, y la pantalla se recarga después de confirmar — lo recién pedido descuenta de la sugerencia (punto 1), así que re-confirmar sin cambios produce cantidades en cero.

### 4. VIRTUAL, ENVIOS, CARGA y RECARGA quedan fuera de la reposición
Los pseudo-artículos de servicio (VIRTUAL, ENVIO, ENVIOS, RECARGA 30 — verificados uno por uno contra los datos reales) ya no aparecen en sugerencias ni se pueden pedir por reposición. La regla mira el **primer token** de la descripción, así que mercadería real como CARGADOR P/AUTO o ENERGIZER RECARGABLE sigue entrando normal. Si algún día un artículo de estos necesita control de stock, o aparece un pseudo-artículo nuevo que hay que excluir, se resuelve caso por caso con una tabla de excepciones administrada por SQL (sin necesidad de tocar código).

### 5. Los productos estacionales miran dos años completos cuando corresponde
La transcripción de la reunión confirmó el pedido de Lorenzo: considerar dos años completos sin perder la comparación de las últimas 6 semanas, las mismas 6 del año anterior y la temporada. Se probaron las variantes contra 210.320 casos históricos usando los 20 días reales de cobertura. Mezclar los dos años en todos los productos **empeoró** el error (31,70% a 34,56%), porque mantiene demanda artificial en productos discontinuados o fuera de temporada. La regla implementada es más precisa: cuando un producto no vendió en las últimas 6 semanas pero el año pasado sí vendía en la temporada que empieza, usa su promedio semanal neto de las últimas 104 semanas. Esa variante mejoró el error total a 31,48% y ganó tanto en enero-junio como en julio-noviembre. El bot explica explícitamente cuándo aplica esta regla.

## Migraciones pendientes para producción

Antes del deploy hay que aplicar en producción, en orden: `021`, `022` (obligatoria para login), `023` (permite múltiples pedidos por semana) y `024` (excepciones de no-mercadería). El sistema funciona aunque 024 todavía no esté aplicada: la exclusión automática sigue activa, solo sin excepciones manuales.

---

# Actualizaciones — semana del 14 al 19 de diciembre de 2026

Resumen de todo lo que cambió en el sistema esta semana, con foco en los **cambios de lógica** (los que modifican números o comportamiento) para que se puedan revisar y probar.

- **Rama:** `desarrollo`. **Nada de esto está en `main` ni en producción todavía.**
- **Commits:** 13, del martes 15/12 al sábado 19/12. El primer commit de la semana es del martes 15.
- **Estado de calidad al cierre:** typecheck y lint sin errores; suite de tests en verde (588 tests, 69 archivos).
- **Cómo leer este archivo:** la sección 2 explica cada cambio de lógica en detalle, la 3 los cambios de interfaz, y la **sección 7 es el registro completo de todos los errores que se encontraron y cómo se corrigieron** (de datos, de lógica y de front).

---

## 1. Línea de tiempo

| Fecha | Área | Qué cambió | Commit |
|---|---|---|---|
| Mar 15/12 | Dashboard | Las unidades netas cuentan solo ventas minoristas | `8e69b20` |
| Mar 15/12 | Pedidos | La importación de pedidos desde Excel funciona de verdad | `c313337` |
| Mar 15/12 | Reposición | Confirmar por proveedor ya no pierde cantidades | `3392862` |
| Mar 15/12 | Bot WhatsApp | "hoy" y "ayer" usan la fecha real de Argentina | `109748e` |
| Mar 15/12 | Reposición | Consulta semanal reescrita: de ~14 s a ~0,4 s | `49f7183` |
| Mar 15/12 | Reposición | Simulador de pruebas contra 3 años de ventas | `992c291` |
| Mar 15/12 | Reposición | Demanda estacional (M3): **cambia las sugerencias** | `fc0b810` |
| Mar 15/12 | Reposición | Explicación en criollo de cada sugerencia + arreglo de campos vacíos | `63404f2` |
| Mar 15/12 | Bot WhatsApp | Capa de IA opcional, audios y "explicame esta sugerencia" | `9edb9b7` |
| Jue 17/12 | Bot WhatsApp | Explicaciones con cantidades reales y aviso de datos desactualizados | `20b7b9f` |
| Jue 17/12 | Bot WhatsApp | El aviso de datos desactualizados ahora se muestra en métricas | `d4d63cd` |
| Sáb 19/12 | Bot WhatsApp | Continuidad de métricas, fechas legibles, "1 bulto" | `d52efd0` |
| Sáb 19/12 | Front | Rebranding, listas ordenadas por lo que pide Mónica, buscador, tablas | `46e351f` |

---

## 2. Cambios de lógica

### 2.1 Dashboard: unidades netas solo de ventas minoristas (`8e69b20`)
- **Antes:** las unidades netas sumaban todas las filas de salida (incluidas las transferencias a sucursales, tipo `HOJC`) y restaban todas las entradas (incluida la mercadería recibida del depósito, tipo `HOJD`). Centro mostraba unas 8 veces menos ventas que las reales.
- **Ahora:** cuentan solo las ventas `TICK`, `PRES` y `FACV`, menos las notas de crédito `NC_V` y `NC_F`. La cantidad de movimientos sigue el mismo criterio.
- **Alcance:** lo usan el dashboard web y las métricas del bot de WhatsApp, así que los dos muestran el mismo número.
- **Para probar:** comparar "Unidades netas" de Centro contra lo que se espera de ventas reales del período.

### 2.2 Importación de pedidos desde Excel (`c313337`, migración `020`)
Había cuatro defectos que hacían la importación inutilizable o engañosa:
1. La restricción de base de datos `confidence_at_creation` rechazaba el valor `'EXCEL'`, así que la operación siempre se deshacía. Lo corrige la **migración 020**.
2. El selector de hoja elegía la hoja con más filas. Al reimportar la plantilla del propio sistema leía "Instrucciones" en vez de "Pedido". Ahora elige la hoja por los encabezados reconocibles de un pedido.
3. Si el Excel traía el mismo artículo repetido, chocaba contra la regla única (pedido, artículo) y tiraba abajo todo el pedido. Ahora **suma las cantidades**.
4. Reimportar el mismo archivo mostraba una pantalla falsa de "pedido creado". Ahora avisa que el pedido ya existía y enlaza a él.
- **Para probar:** exportar un pedido a Excel y volver a importarlo; probar también un Excel con un artículo repetido.

### 2.3 Reposición: confirmar por proveedor ya no pierde cantidades (`3392862`)
- **Antes:** si la semana ya tenía un pedido, confirmar el siguiente proveedor devolvía "creado = falso" con HTTP 200 y la pantalla quitaba esos productos del borrador como si ya se hubieran pedido.
- **Ahora:** el servidor responde **409 `ORDER_ALREADY_EXISTS`**. La pantalla conserva las cantidades cargadas, explica que no se agregó nada y enlaza al pedido existente.
- **También:** el enlace "solicitud existente" iba por el número visible del pedido, pero la pantalla de detalle busca primero por id interno. Cuando número e id divergen abría otro pedido. Corregido.

### 2.4 Bot: "hoy" y "ayer" con la fecha real (`109748e`)
- **Antes:** la fecha de referencia estaba fija en `2026-10-18`, así que todo período relativo apuntaba al día equivocado.
- **Ahora:** usa la fecha actual de `America/Argentina/Buenos_Aires`. Las fechas de referencia explícitas siguen funcionando para los tests.

### 2.5 Reposición: consulta semanal reescrita (`49f7183`)
- **Resultado:** de ~14 s a ~0,4 s (≈29 veces más rápida) **sin cambiar los resultados**. En producción tardaba ~35 s medido por API.
- **Qué se arregló:** la métrica del año anterior se recalculaba 1.809 veces (una por producto); se escaneaba toda la historia de movimientos sin acotar fecha; y `fedepo` se convertía a fecha fila por fila, lo que impedía usar el índice.
- **Verificación hecha en su momento:** mismo conjunto de 2.008 filas, sin diferencias numéricas reales (solo 332 diferencias de formato del cero en `weekly_average`, invisibles en la API).

### 2.6 Reposición: demanda estacional (M3) (`992c291`, `fc0b810`) — cambia las sugerencias
- **Antes:** la demanda semanal era la mediana retrospectiva (ventana ganadora actual contra año pasado).
- **Ahora:** es el **promedio de dos cosas**:
  1. la mediana retrospectiva de siempre, y
  2. la previsión estacional: ventas del año pasado en las mismas semanas que se van a cubrir (52 semanas atrás), ponderadas por días de cobertura y ajustadas por la tendencia del año (últimas 6 semanas contra esas mismas semanas del año pasado, acotada entre 0,5 y 2,0).
- Si no hay datos del año pasado en esas semanas, se usa solo la retrospectiva.
- La detección de demanda irregular **no cambia**: sigue usando la mediana de la ventana ganadora sin mezclar.
- **Por qué:** se probó con un simulador contra 3 años de ventas reales (92 sábados de planificación × productos × sucursales):

| Fórmula | Error absoluto | Sesgo |
|---|---|---|
| Anterior | 0,37 | 1,18 (sobrepredice 18 %) |
| M3 (la nueva) | 0,30 | 1,06 |

  En chocolates, agosto dejó de sobrepredecir el pico de julio (1,04 contra 1,16).
- **Para probar:** abrir Reposición semanal y revisar si las cantidades sugeridas de productos estacionales (por ejemplo chocolates) tienen sentido para la época del año.
- El simulador está en `scripts/backtest/` (los datos extraídos están en `.gitignore`).

### 2.7 Reposición: explicación de cada sugerencia (`63404f2`)
- Nuevo `explain-replenishment.ts`: explica en criollo por qué se sugiere una cantidad, usando solo los números reales del cálculo (demanda mezclada, referencia del año pasado, tendencia, objetivo de 10 días, stock y depósito).
- **Arreglo de un error:** `seasonal_weekly`, `trend_factor` y `weekly_demand_window` no estaban en el `SELECT` final y llegaban vacíos a la API. Ahora se devuelven.

### 2.8 Bot de WhatsApp (`9edb9b7`, `20b7b9f`, `d4d63cd`, `d52efd0`)
- **Intención nueva `EXPLAIN_SUGGESTION`:** "¿por qué me sugiere pedir tantos de X?". Se detecta por reglas y se responde con el motor de explicación. Los números siempre los calcula el sistema, nunca la IA.
- **Capa de IA con OpenAI, opcional:** solo se activa si existe la variable `OPENAI_API_KEY`. Sin la variable el bot funciona como antes.
  - Si las reglas no entienden un mensaje (criollo, errores de tipeo), `gpt-4o-mini` lo traduce a una intención estructurada que se ejecuta por las consultas de siempre.
  - Los **audios** se transcriben con Whisper antes de entrar al flujo normal.
- **Datos desactualizados:** si la sincronización no cubre el período consultado, el bot avisa en la respuesta, también en las métricas.
- **Productos mal interpretados:** hay un nuevo buscador de coincidencias para evitar errores con nombres sucios o dichos en un audio.
- **Equivalencia unidades y bultos:** queda explícita en las explicaciones.
- **Continuidad de conversación:** una respuesta corta (hasta 5 palabras) después de una consulta de métricas, que nombra otra sucursal o un período, conserva el contexto anterior en lugar de empezar de cero.
- **Frases de "no hubo ventas":** "no vendimos nada", "no hubo ventas" o "sin ventas" se interpretan como un pedido de resumen de métricas. Si llegan justo después de otra consulta de métricas, mantienen su período y su sucursal.
- **Detalles:** el período se muestra como `dd/mm/aaaa` y se dice "1 bulto" en singular.

### 2.9 Front: listas ordenadas por lo que pide Mónica (`46e351f`)
Los productos que ya se pidieron aparecen **primero**, en tres pantallas.

- **Qué cuenta como "pedido":** cualquier pedido que no sea borrador ni esté cancelado, de **ambas sucursales juntas** (frecuencia general, no por sucursal).
- **Orden dentro de los pedidos:** primero por cantidad de pedidos en que aparece, y después por unidades pedidas.

| Pantalla | Orden ahora |
|---|---|
| Resumen, "Estado de stock" | Productos pedidos primero. El resto por saldo más bajo primero. Llevan la leyenda "Se pide habitualmente". |
| Resumen, "Atención operativa" | Los paneles de saldo negativo y sin stock priorizan los artículos pedidos. |
| Stock base | Activos primero. Dentro, los pedidos, y después alfabético. |
| Abastecimiento | Los pedidos primero. Con filtro de revisión sugerida, luego por entradas históricas, y después alfabético. |

- **Cosas a saber:** hoy hay solo 4 pedidos en el historial (2 confirmados y 2 despachados, todos de Centro), así que casi todo empata en 1 a 3 pedidos. El orden se afina solo a medida que se hagan más pedidos. La leyenda "Se pide habitualmente" aparece con un único pedido histórico.
- **Los artículos que no son mercadería** (VIRTUAL, ENVÍOS) siguen existiendo en las listas, pero ya no aparecen arriba de todo: quedan después de los productos que se piden.

### 2.10 Front: buscador de pedidos (`46e351f`)
- **Solo números** (`5` o `#5`): busca número de pedido exacto o código de artículo exacto. Antes `5` coincidía con casi todo, porque comparaba contra los nombres de cientos de productos.
- **Texto** (`misky`): busca dentro del nombre de los productos. Los caracteres `%` y `_` se toman como texto normal y no como comodines.
- Espera 350 ms después de tipear antes de buscar.
- Si llega una respuesta vieja después de una más nueva, se descarta (también en Abastecimiento).
- Aplica a Mis pedidos, la bandeja de depósito y los pedidos de reposición.

### 2.11 Front: otras aclaraciones de lógica
- **Stock base:** la fórmula **no cambió**. Solo se reescribió el texto de la tarjeta, que ahora explica el cálculo en 3 pasos simples. Los botones "Guardar" se ven apagados hasta que se edita la fila.
- **Abastecimiento:** se eliminó el desplegable "Abastecimiento", que hacía lo mismo que las píldoras. Ahora los filtros están agrupados en dos bloques: Abastecimiento y Revisión sugerida. La sucursal se muestra como "Centro" o "Jardín" en vez de "PV2". Se reemplazó "Marcar revisado" por "Ya lo revisé" y se quitó el texto "Confianza media".

---

## 3. Cambios de interfaz

- **Marca:** logo en el login y en todas las pantallas internas (`BrandLogo`), ícono de pestaña nuevo (`icon.png` reemplaza `icon.svg`). Paleta: rojo `#e30613` (predomina), azul `#0b4fa8` para títulos y amarillo `#f5d000` como secundario. Los estados con significado siguen igual: verde correcto, ámbar aviso, azul despachado.
- **Tablas:** sin ancho fijo, ya no obligan a mover la pantalla de izquierda a derecha. En ventanas angostas se ocultan columnas menos importantes y en celular se convierten en tarjetas.
- **Paginación:** botones tipo píldora y un indicador de página claro. Aplica a todas las pantallas.
- **Barras de acciones y filtros:** en tarjeta blanca, ordenadas. En Reposición quedan Restaurar, Exportar, Importar y Revisar y confirmar en una sola barra.
- **Mis pedidos:** encabezado compacto, tarjetas de resumen redondeadas, buscador corto con lupa y filtros alineados.
- **Accesibilidad:** el texto secundario sobre los paneles rojos ahora es blanco (antes tenía poco contraste), los filtros desplegables muestran el foco del teclado y el campo de fecha de Planificación quedó alineado.

---

## 4. Qué conviene probar

1. **Resumen:** "Unidades netas" de Centro, el orden de "Estado de stock" (arrancar con Red Point, Misky, Vocación Vai) y que el texto sobre el panel rojo se lea bien.
2. **Mis pedidos:** buscar `5`, `#5`, `misky` y `100%`. Achicar la ventana y confirmar que no hay scroll horizontal. Probar en celular.
3. **Importar Excel:** exportar un pedido, reimportarlo, y probar con un artículo repetido.
4. **Reposición semanal:** velocidad de carga, cantidades sugeridas de productos estacionales y confirmar dos proveedores seguidos en la misma semana (debe conservar las cantidades del segundo).
5. **Stock base y Abastecimiento:** orden de los productos, que los filtros se entiendan y que "Guardar" solo se active al editar.
6. **Bot de WhatsApp:** "hoy" y "ayer", un audio, "¿por qué me sugiere pedir X?" y una consulta de períodos viejos (debe avisar si faltan datos).

---

## 5. Para el despliegue

- **Migración:** `migrations/020_excel_import_confidence.sql`. `railway.toml` ya corre `npm run db:migrate` antes de cada deploy.
- **Dependencia nueva:** `openai` (en `package.json`), hace falta `npm install`.
- **Variable opcional:** `OPENAI_API_KEY`. Sin ella, el bot sigue funcionando por reglas, sin IA ni audios.

---

## 6. Pendientes menores conocidos

- Algunos botones chicos quedan por debajo de los 40 px recomendados para tocar en celular.
- En Abastecimiento, la fila sigue visible un momento después de tocar "Ya lo revisé", aunque el filtro activo ya no la incluiría.
- En Stock base, los filtros de rubro y proveedor no se limpian al cambiar de sucursal.
- Entre 781 y 950 px de ancho, el listado de pedidos no muestra ninguna columna de fecha.
- En Stock base, Abastecimiento y el dashboard, `%` y `_` siguen actuando como comodines en la búsqueda (ya pasaba antes; solo se corrigió en pedidos).
- La leyenda "Se pide habitualmente" podría exigir un mínimo de pedidos en lugar de uno solo.
- El orden por productos pedidos es general entre sucursales. Si se prefiere por sucursal, hay que filtrar por sucursal la consulta de pedidos en las tres pantallas.
- Los artículos que no son mercadería (VIRTUAL, ENVÍOS) todavía se muestran en las listas de stock. Falta decidir si se excluyen por completo del dashboard (ver la nota de datos al final de la sección 7).

---

## 7. Registro completo de errores encontrados y corregidos

Cada fila es un problema real que existía en el sistema. Los números de commit permiten ver el cambio exacto con `git show <commit>`.

### 7.1 Datos y cálculos

| # | Dónde | Qué pasaba | Cómo se corrigió | Commit |
|---|---|---|---|---|
| 1 | Dashboard y bot | Las unidades netas de Centro salían unas 8 veces menores a las reales: sumaban las transferencias a sucursales y restaban la mercadería recibida del depósito | Solo cuentan ventas `TICK`, `PRES`, `FACV` menos notas de crédito `NC_V`, `NC_F` | `8e69b20` |
| 2 | Reposición semanal | La pantalla tardaba ~35 s en producción (14 a 20 s en la base) | Consulta reescrita: ~0,4 s con los mismos resultados | `49f7183` |
| 3 | Reposición semanal | `seasonal_weekly`, `trend_factor` y `weekly_demand_window` llegaban vacíos a la API porque no estaban en el `SELECT` final | Se agregaron al `SELECT` y se exponen | `63404f2` |
| 4 | Reposición semanal | La fórmula sobrepredecía: sesgo 1,18 y error 0,37. En chocolates, agosto repetía el pico de julio | Demanda mezclada con la previsión estacional (error 0,30 y sesgo 1,06) | `fc0b810` |
| 5 | Reposición semanal | Confirmar el segundo proveedor de la semana devolvía "creado = falso" con éxito y la pantalla borraba esas cantidades del borrador como si se hubieran pedido | El servidor responde 409 y la pantalla conserva las cantidades | `3392862` |
| 6 | Reposición semanal | El enlace "solicitud existente" abría otro pedido cuando el número visible y el id interno no coincidían | El enlace usa el id interno | `3392862` |

### 7.2 Importación de pedidos desde Excel

| # | Qué pasaba | Cómo se corrigió | Commit |
|---|---|---|---|
| 7 | La base rechazaba el valor `'EXCEL'` en `confidence_at_creation`, así que cada importación se deshacía | Migración `020` | `c313337` |
| 8 | Elegía la hoja con más filas, y al reimportar la plantilla del sistema leía "Instrucciones" en vez de "Pedido" | Elige la hoja por encabezados de pedido reconocibles | `c313337` |
| 9 | Un artículo repetido en el Excel chocaba con la regla única y tiraba abajo todo el pedido | Suma las cantidades repetidas | `c313337` |
| 10 | Reimportar el mismo archivo mostraba un "pedido creado" falso | Avisa que el pedido ya existía y enlaza a él | `c313337` |

### 7.3 Bot de WhatsApp

| # | Qué pasaba | Cómo se corrigió | Commit |
|---|---|---|---|
| 11 | "hoy" y "ayer" apuntaban a una fecha fija (`2026-10-18`) | Usa la fecha actual de Argentina | `109748e` |
| 12 | Podía dar números incompletos sin avisar cuando la sincronización no cubría el período | Avisa en la respuesta | `20b7b9f`, `d4d63cd` |
| 13 | Los avisos de datos desactualizados se calculaban pero no se mostraban en las métricas | Se muestran | `d4d63cd` |
| 14 | Podía interpretar mal los productos nombrados en audios o textos sucios, y no dejaba clara la equivalencia entre unidades y bultos | Nuevo buscador de coincidencias y equivalencia explícita en las explicaciones | `20b7b9f` |
| 15 | Una respuesta corta después de una consulta de métricas no conservaba el contexto, y "no vendimos nada", "no hubo ventas" y "sin ventas" no se trataban como pedido de resumen | Se conserva el contexto y se reconocen esas frases | `d52efd0` |
| 16 | "1 bultos" en plural y períodos con formato `aaaa-mm-dd` | "1 bulto" y fechas `dd/mm/aaaa` | `d52efd0` |

### 7.4 Lógica del front

| # | Dónde | Qué pasaba | Cómo se corrigió | Commit |
|---|---|---|---|---|
| 17 | Resumen, "Estado de stock" | La lista iba por saldo de menor a mayor: VIRTUAL (-308.324) y ENVÍOS aparecían arriba, aunque no figuran en ningún pedido | Primero los productos pedidos, después el resto | `46e351f` |
| 18 | Stock base y Abastecimiento | El orden no tenía relación con lo que se usa | Primero los productos pedidos | `46e351f` |
| 19 | Mis pedidos, buscador | Buscar `5` devolvía todos los pedidos: comparaba contra los nombres de los 50 a 154 productos de cada pedido | Solo números: número de pedido o artículo exacto | `46e351f` |
| 20 | Mis pedidos, buscador | Filtraba en cada tecla, dejando resultados viejos en pantalla | Espera 350 ms después de tipear | `46e351f` |
| 21 | Mis pedidos y Abastecimiento | Una respuesta lenta podía pisar a una más nueva | Se descartan las respuestas viejas | `46e351f` |
| 22 | Búsqueda de pedidos | `%` y `_` se tomaban como comodines (un `_` solo coincidía con todo) | Se tratan como texto normal | `46e351f` |
| 23 | Stock base | Los botones "Guardar" se veían activos (rojos) en todas las filas aunque no hubiera cambios | Apagados hasta editar la fila | `46e351f` |

### 7.5 Interfaz y accesibilidad

| # | Dónde | Qué pasaba | Cómo se corrigió | Commit |
|---|---|---|---|---|
| 24 | Mis pedidos y Stock base | La tabla tenía un ancho mínimo forzado (1170 px y 1120 px), obligaba a mover la pantalla de izquierda a derecha | Tablas fluidas con columnas que se ocultan según el ancho | `46e351f` |
| 25 | Todas las pantallas con paginación | El "1 / 81" quedaba aplastado entre botones sin estilo | Paginación nueva con botones tipo píldora | `46e351f` |
| 26 | Reposición | Los botones de acciones flotaban en el medio, en dos filas y todos en verde fuerte | Una sola barra ordenada, con el botón principal en rojo | `46e351f` |
| 27 | Stock base | La fórmula `Objetivo = máx(Demanda 10 días, Stock base)` era ilegible para el usuario final | Tres pasos en español simple (el cálculo no cambió) | `46e351f` |
| 28 | Abastecimiento | Título pegado al texto, dos filas de filtros que hacían lo mismo, sucursal como "PV2" y textos crípticos ("Sin fila", "Historial", "Marcar revisado") | Filtros agrupados, "Centro" y "Jardín", textos claros | `46e351f` |
| 29 | Todo el sistema | Hovers, pestañas y botones en azul o violeta en vez del rojo de marca | Rojo de marca; azul solo en títulos | `46e351f` |
| 30 | Resumen | El texto secundario sobre los paneles rojos tenía contraste 2,9 a 1 (mínimo recomendado 4,5 a 1) | Texto blanco | `46e351f` |
| 31 | Mis pedidos | Los filtros desplegables no mostraban el foco del teclado | Anillo de foco visible | `46e351f` |
| 32 | Mis pedidos | El campo de fecha de Planificación se veía desalineado, con borde de navegador | Estilo igual al de los filtros vecinos | `46e351f` |
| 33 | Mis pedidos, en celular | La primera columna quedaba cortada a 170 px, el buscador de 430 px no se achicaba y el texto de ayuda de Abastecimiento tenía una sangría rara | Ancho libre en móvil | `46e351f` |
| 34 | Login y cabecera | El PNG del logo tenía las esquinas negras opacas y pesaba 932 KB | Esquinas redondeadas y 69 KB | `46e351f` |
| 35 | Mis pedidos | Cada fila repetía el texto "Reposición a depósito" y los botones llevaban emojis | Se quitaron | `46e351f` |

### 7.6 Nota de datos: stock negativo (no es un error de la app)
- En la tabla de saldos hay 535 filas negativas de unas 10.400. La app muestra el saldo tal cual llega del sistema de gestión, no lo calcula.
- Causas probables: se vendió sin cargar la compra, artículos que no son mercadería (VIRTUAL, ENVÍOS), diferencias entre unidad y bulto y falta de ajustes de inventario. No se confirmó la causa de cada artículo.
- Los artículos negativos no aparecen en los pedidos de Mónica ni contaminan las sugerencias de reposición, que dejan la sugerencia vacía cuando el stock es negativo.
- Pendiente de decisión: excluir del dashboard los artículos que no son mercadería y hacer el ajuste de inventario en el sistema de gestión.

---

## 8. Actualizaciones del 20 de diciembre

### 8.1 Bot: reconoce mejor los productos (ya en producción, `0d7877f`, PR #2)
- Tolera errores de tipeo en "por qué sugiere" (por ejemplo "sufiere").
- La lista de opciones se puede elegir con cualquier número del 1 al 7 y también con ordinales ("sexto"). Antes solo funcionaban 1 a 4, y responder "5", "6" o "7" se tomaba como el artículo #5, #6 o #7.
- Se puede responder con la cantidad que sugiere ("23 unidades", "la de 23") o con parte del nombre del producto.

### 8.2 Reposición: la cobertura pasa de 10 a 20 días
- **Qué cambió:** el stock objetivo ahora cubre 20 días: objetivo = ventas semanales estimadas × 20 ÷ 7. Es una sola constante (`REPLENISHMENT_COVERAGE_DAYS`) que usan la consulta SQL, la ventana estacional del año pasado, la pantalla de Reposición, el motor de explicación y el bot.
- **Impacto medido** (Reposición para el sábado 26/12, mismos datos de producción antes y después):

| Sucursal | Productos con sugerencia | Unidades sugeridas |
|---|---|---|
| Centro, con 10 días | 408 | 54.652 |
| Centro, con 20 días | 594 | 132.238 |
| Jardín, con 10 días | 280 | 24.018 |
| Jardín, con 20 días | 484 | 82.114 |

  Las unidades sugeridas suben más del doble (2,4 veces en Centro y 3,4 en Jardín), porque al duplicarse el objetivo la diferencia contra el stock actual crece más que proporcionalmente.
- **Ejemplo (Baggio 125cc Multifruta, Centro):** objetivo 309 y stock 222, sugiere 87. Con 10 días sugería 0.
- **Textos de pantalla:** "Objetivo (20d)" y las explicaciones de stock base ya dicen 20 días. Los tests con cálculos de 10 días se actualizaron a la semántica de 20.
- **Pendiente:** el simulador de pruebas (`scripts/backtest/`) y la validación de la demanda estacional (M3, sección 2.6) se hicieron con 10 días. Conviene repetirlas con 20 antes de confiar en la precisión.

### 8.3 Bot: aclara para qué sábado calcula
- Cada explicación termina con una línea tipo "Cálculo para el pedido del sábado 26/12, que cubre del 26/12 al 14/01 (20 días)".
- Si la consulta no es en sábado (hora de Argentina), agrega un aviso: se compara el stock de hoy contra esos días y no se descuenta lo que se venda hasta el sábado, así que la sugerencia puede quedar corta.
- Motivo: el bot siempre planifica para el próximo sábado. Ayer (sábado) daba 23 unidades para un producto y hoy (domingo) daba 0, porque la fecha de planificación saltó del 19/12 al 26/12 y la referencia del año pasado cambió. Los dos resultados eran correctos, pero no se explicaba.

### 8.4 Modelos de OpenAI: migración antes de la baja
- **Problema:** el bot usaba `gpt-4o-mini` (se da de baja el **14/01/2027**) y `whisper-1` (el **26/02/2027**). Pasadas esas fechas, la interpretación de mensajes y la transcripción de audios dejarían de funcionar.
- **Cambio:** ahora usa `gpt-6-luna` para interpretar mensajes y `gpt-transcribe` para los audios. Ambos son más baratos (`gpt-6-luna`: 0,10 USD de entrada y 0,50 de salida por millón de tokens; `gpt-transcribe`: 0,0045 USD por minuto, contra 0,006 de `whisper-1`).
- **Ajuste técnico:** los modelos nuevos no aceptan `max_tokens` ni `temperature: 0`, por eso se usa `max_completion_tokens`.
- **Prueba con clave real:** 13 de 13 mensajes sucios bien interpretados con `gpt-6-luna` (con "sufiere", "xq me pide 5 baggios naranja", "q hay q pedir pa jardin"), y 4 audios de prueba transcriptos con `gpt-transcribe` (uno escribió "Jardán" en vez de "Jardín"). Los audios reales de WhatsApp son OGG, formato que la documentación de OpenAI indica como soportado, pero no se pudo probar con un audio real.
- **Para que funcione en producción** hace falta la variable `OPENAI_API_KEY` en el servicio `whatsapp-worker` de Railway. Sin ella el bot sigue funcionando solo por reglas.
