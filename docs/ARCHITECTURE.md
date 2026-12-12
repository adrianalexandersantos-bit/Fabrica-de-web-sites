# WebFactory AI — Arquitectura

Plataforma privada que corre en un VPS de Hostinger. Funciona como una fábrica universal de activos digitales: investiga oportunidades, construye páginas web gratuitas y útiles, las publica, las mide, las monetiza con Google AdSense y aprende de su rendimiento.

> Origen de este documento: se redactó a partir de la «Ampliación del prompt maestro». El prompt maestro original y las imágenes de referencia no estaban en el repositorio cuando se construyó esta versión. Los requisitos de la ampliación están implementados. Cualquier requisito exclusivo del prompt original debe revisarse e incorporarse (ver `ROADMAP.md`).

## Visión general

```
               ┌─────────────── Panel (SPA, /public) ───────────────┐
               │ Dashboard · Visitas · Fábrica (Kanban SSE) · Páginas│
               │ Oportunidades · Ingresos · Finanzas · IA · Autom.   │
               │ Integraciones · Configuración                       │
               └──────────────▲──────────────────────┬──────────────┘
                       SSE /api/events          REST /api/*  (cookie + CSRF)
┌──────────────────────────────┴──────────────────────▼───────────────────────────┐
│ Fastify (src/api)                                                               │
│  ├─ Scheduler (src/scheduler): 8 automatizaciones → encola tareas               │
│  ├─ WorkerPool (src/queue): cola SQLite persistente, prioridades, lease,         │
│  │   reintentos con backoff, dead-letter, dedupe, límites por tipo, presupuesto │
│  ├─ Motor (src/engine): scoring, investigación, descubrimiento, expansión,      │
│  │   piloto automático, optimización                                            │
│  ├─ Pipeline (src/pipeline): build → test → review → aprobación → publish       │
│  ├─ Tipos de página (src/pagetypes): esquema + plantillas + pruebas + calidad   │
│  ├─ Calidad (src/quality): gate de 10 controles + navegador headless            │
│  ├─ Publicación (src/publish): render, sitio (sitemap/robots/ads.txt/legales),  │
│  │   destinos localfs (Caddy en el VPS) o ssh/rsync, verificación pública       │
│  ├─ Integraciones (src/integrations): GA4 Data API, Search Console, URL         │
│  │   Inspection, AdSense Management API v2 (OAuth o cuenta de servicio)        │
│  ├─ IA (src/ai): Anthropic (salida JSON por esquema, búsqueda web, presupuesto) │
│  └─ Analítica y finanzas (src/analytics, src/finance)                           │
└───────────────────────────────┬─────────────────────────────────────────────────┘
                                │ node:sqlite (WAL)  data/webfactory.db
```

Corre un solo proceso Node 22 (`src/server.js`), que arranca la API, los workers y el planificador. Con `DISABLE_WORKERS=1` o `DISABLE_SCHEDULER=1` se pueden separar en varios procesos sobre la misma base de datos. Las tareas se reclaman de forma atómica con `UPDATE … RETURNING`, así que varios procesos pueden trabajar en paralelo.

## Flujo de producción

`ANALIZAR → DETECTAR → INVESTIGAR → CONSTRUIR → COMPROBAR → REVISAR → PUBLICAR → MEDIR → OPTIMIZAR`

| Etapa | Implementación | Estado en BD |
|---|---|---|
| Analizar | `engine.analyze`: rendimiento por categoría y propuestas de expansión | `discovery_runs`, `activity` |
| Detectar | `engine.discover` (búsqueda web) + expansión + manual; dedupe por clave y similitud | `opportunities.status=detected` |
| Investigar | `opportunity.research`: fuentes verificadas, competencia, utilidad, riesgos, veredicto, puntuación | `researching → researched / rejected` |
| Construir | `production.build`: spec JSON validada por el tipo + render | `productions.stage=building` |
| Comprobar | `production.test`: pruebas del tipo (ejemplos verificados, robustez, enlaces) + navegador 390 px | `testing` |
| Revisar | `production.review`: revisión IA + gate de calidad (10 controles) | `reviewing → awaiting_approval` |
| Publicar | `production.publish`: archivos, versión, GA4, AdSense si está aprobado, enlaces internos, sitemap, verificación HTTP | `publishing → published` |
| Medir | `sync.ga4`, `sync.gsc`, `sync.adsense`, `sync.index` | `ga4_daily`, `gsc_daily`, `adsense_daily` |
| Optimizar | `engine.optimize`: páginas de bajo valor → producción de optimización; despublicación opcional | `kind=optimization` |

El progreso de cada tarjeta es real: `steps_done / steps_total` (6 pasos). El Kanban lee directamente `opportunities` y `productions`. Los cambios de estado emiten eventos SSE (`production`, `opportunity`, `activity`, `task`, `production.log`). El panel no simula ninguna actividad.

Si una prueba o la revisión falla, la producción vuelve a construirse con la lista de correcciones (`feedback`), hasta `factory.max_build_attempts` veces. Después pasa a `error`, y «Reintentar» la reconstruye. Un fallo bloqueante de unicidad, política o seguridad rechaza la página directamente.

## Tipos de página

`src/pagetypes/registry.js` registra motores. Cada uno define: `toolSchema` (esquema JSON que la IA debe cumplir), `promptGuidance`, `validate`, `test`, `render` y `costProfile`. `FORMAT_CATALOG` asigna los formatos pedidos (calculadoras, simuladores, convertidores, generadores, quizzes, directorios, comparadores, minijuegos, editores…) a estos motores:

- `calculator`: calculadoras, simuladores, finanzas, empresa, e-commerce. Fórmulas con evaluador seguro `wfExpr` y ejemplos verificados.
- `converter`: unidades.
- `generator`: plantillas de documentos y contenido, y herramientas «IA» sin coste por uso.
- `quiz`: educativas y quizzes.
- `planner`: productividad y planificadores.
- `guide`: páginas informativas y guías interactivas.
- `comparator`: comparadores.
- `directory`: directorios y buscadores especializados, con enlaces comprobados.
- `webapp`: apps libres (convertidores de archivos locales, minijuegos, editores de imagen, diseño, programación). Pasan un escaneo estático de APIs prohibidas, la prueba en navegador es obligatoria y el tipo viene desactivado por defecto.

Las páginas son HTML estático autónomo: no tienen coste de servidor por visita ni usan APIs de pago en tiempo de ejecución. El coste de IA se paga solo al producir la página.

## Escalabilidad y fiabilidad

- Cola persistente con prioridad, lease más heartbeat y `recoverExpired`, que recupera las tareas tras una caída.
- Reintentos con backoff exponencial y estado `dead`, con reintento manual desde el panel.
- Índice único parcial `dedupe_key`, que evita tareas duplicadas.
- Límites de concurrencia por tipo de tarea (`workers.kind_limits`) y concurrencia global (`workers.concurrency`).
- Presupuesto:
  - `assertBudget` antes de cada llamada a la IA.
  - Si se agota, la tarea se aplaza (`defer`) hasta el día o mes siguiente en lugar de fallar.
- Capacidad configurable:
  - Hay un máximo diario (`factory.max_pages_per_day`), pero ninguna cuota mínima.
  - El piloto automático no produce nada si no hay oportunidades por encima de `factory.min_opportunity_score`, y lo registra en el log.
- Plantillas reutilizables: cada tipo tiene un render compartido (`_shared/layout.js`) y la IA solo genera la especificación.

## Seguridad

- Credenciales cifradas con AES-256-GCM (`MASTER_KEY`); la API nunca las devuelve.
- Contraseñas con scrypt; cookie `httpOnly` + `SameSite=Strict` + `Secure` en producción.
- Cabecera CSRF `x-wf-csrf` en cada escritura.
- Rate-limit en el login.
- CSP estricta en el panel, `X-Robots-Tag: noindex`, y ningún anuncio en el panel.
- Las vistas previas se sirven en un iframe con `sandbox` y CSP sin red.
- Publicación con escritura atómica y rutas confinadas a la raíz del sitio.

## Mapa de archivos

Ver la estructura de `src/` y el detalle de cada módulo en su cabecera. Las pruebas están en `test/` (`npm test`).
