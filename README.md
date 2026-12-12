# WebFactory AI

Plataforma privada que investiga oportunidades, construye páginas web gratuitas y útiles de muchos tipos, las publica en Hostinger, mide su tráfico (GA4 y Search Console), las monetiza con AdSense, controla costos y presupuesto, y aprende del rendimiento.

- Arquitectura: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Planificación y estado: [docs/ROADMAP.md](docs/ROADMAP.md)
- Diseño del panel: [docs/DESIGN.md](docs/DESIGN.md)
- Procedencia de datos: [docs/DATA-PROVENANCE.md](docs/DATA-PROVENANCE.md)
- Despliegue: [docs/DEPLOY.md](docs/DEPLOY.md)

```bash
npm install
cp .env.example .env   # complete MASTER_KEY, SETUP_TOKEN, PANEL_PUBLIC_URL
npm run dev            # http://127.0.0.1:3070
npm test
```
