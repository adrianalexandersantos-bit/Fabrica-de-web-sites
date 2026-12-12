# WebFactory AI

Plataforma privada que investiga oportunidades, construye páginas web gratuitas y útiles de muchos tipos, las publica en Hostinger, mide su tráfico (GA4 y Search Console), las monetiza con AdSense, controla costos y presupuesto, y aprende del rendimiento.

## Instalar en un VPS de Hostinger

```bash
curl -fsSL https://raw.githubusercontent.com/adrianalexandersantos-bit/Fabrica-de-web-sites/main/deploy/bootstrap.sh | bash
```

Al terminar, el instalador muestra un enlace para crear su usuario y seguir el asistente: Claude, dominio, Google Analytics, Search Console y AdSense. Detalles y repositorio privado: [docs/DEPLOY.md](docs/DEPLOY.md).

## Documentación

- Arquitectura: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Planificación y estado: [docs/ROADMAP.md](docs/ROADMAP.md)
- Diseño del panel: [docs/DESIGN.md](docs/DESIGN.md)
- Procedencia de datos: [docs/DATA-PROVENANCE.md](docs/DATA-PROVENANCE.md)
- Despliegue: [docs/DEPLOY.md](docs/DEPLOY.md)

## Desarrollo

```bash
npm install
cp .env.example .env   # complete MASTER_KEY, SETUP_TOKEN, PANEL_PUBLIC_URL
npm run dev            # http://127.0.0.1:3070
npm test
```
