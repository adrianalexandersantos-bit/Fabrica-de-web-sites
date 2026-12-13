# Planificación

Estado: ✅ implementado y probado · 🟡 implementado, requiere credenciales o verificación en producción · ⬜ pendiente

## Ampliación del prompt maestro

| # | Requisito | Estado | Dónde |
|---|---|---|---|
| 1 | Fábrica universal con arquitectura modular por tipo de página (plantillas, pruebas, criterios de calidad, costo de APIs) | ✅ | `src/pagetypes/*`, Páginas → Tipos de página |
| 2 | Estilo visual SaaS oscuro, paleta indicada, sidebar, Kanban, gráficos, responsive | ✅ | `public/app.css`, `docs/DESIGN.md` |
| 3 | Menú con 11 secciones y submenús | ✅ | `public/app.js` (MENU) |
| 4 | Fábrica: KPIs, flujo, Kanban de 11 columnas (selector en móvil), tarjetas completas, detalle con logs y acciones, registro en directo por SSE | ✅ | `public/views/factory.js`, `/api/factory/*`, `/api/events` |
| 5 | Visitas: KPIs, gráfico de crecimiento, gráfico orgánico (GSC ≠ GA4), filtros de período, última sincronización, mapa, rankings y desgloses, detalle por país | ✅ / 🟡 datos tras conectar Google | `public/views/visits.js`, `src/analytics/queries.js` |
| 6 | Expansión por categorías con 13 criterios y cuota de exploración configurable | ✅ | `src/engine/scoring.js`, `cycle.js` |
| 7 | Descubrimiento diario de nichos con fuentes, justificación, potencial, riesgos y costos | ✅ / 🟡 requiere API key de Anthropic | `engine.discover` |
| 8 | Escalabilidad: workers, colas persistentes, prioridades, reintentos, límites, recuperación, dedupe, presupuesto; sin cuotas mínimas | ✅ | `src/queue/*` |
| 9 | AdSense: ingresos, RPM, impresiones, CTR, CPC, por dominio y país, pagos y estados; estimaciones marcadas; sin anuncios en el panel; nunca monetizar dominios no aprobados | ✅ / 🟡 OAuth de Google | `src/integrations/adsense.js`, Ingresos |
| 10 | Publicación automática: archivos, configuración, versión, URL, despliegue, verificación pública, GA, AdSense, enlaces internos, sitemap, registro | ✅ (localfs) / 🟡 (ssh) | `src/publish/*` |
| 11 | Control de calidad previo a publicar (10 controles); consolidar, mejorar o retirar páginas de bajo valor | ✅ | `src/quality/gate.js`, `engine.optimize` |
| 12 | Transparencia de métricas: fuente, fecha y tipo (real, estimado, proyección, pendiente, no disponible, demo); sin % desde base cero | ✅ | `src/lib/metrics.js`, `docs/DATA-PROVENANCE.md` |
| 13 | Backend, automatizaciones, integraciones, base de datos y publicación reales, verificados con pruebas | ✅ | `test/*` (56 pruebas) |

## Próximos pasos

1. ⬜ Incorporar los requisitos del prompt maestro original que no estén cubiertos (el prompt no estaba disponible en esta sesión).
2. ✅ Instalador de un comando para VPS de Hostinger (`deploy/install.sh`: Node 22, Caddy con HTTPS automático por dominio, servicio, claves) y asistente de configuración en el panel (`/asistente`). 🟡 Pendiente de ejecutarlo en su VPS.
3. 🟡 Conectar Anthropic, Google OAuth (AdSense) o la cuenta de servicio (GA4/GSC), y dar de alta los dominios y sus propiedades.
4. ⬜ Solicitar la aprobación de AdSense para cada dominio. Es un proceso manual en Google: el sistema solo detecta el estado.
5. ⬜ Ampliar motores: `webapp` con plantillas por subtipo (editor de imagen, convertidor de archivos), un minijuego base y más idiomas en `LABELS`.
6. ⬜ Consolidación automática de páginas similares (fusionar y aplicar 301). Hoy la página se optimiza o se despublica.
7. ⬜ Alertas (correo o push) cuando el presupuesto se agote, haya tareas muertas o cambie el estado de AdSense.
8. ⬜ Copias de seguridad programadas de `data/` y de los sitios.
