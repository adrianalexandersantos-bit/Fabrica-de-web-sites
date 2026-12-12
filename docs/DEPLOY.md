# Instalación en Hostinger (paso a paso)

Resultado: un enlace privado `https://…` a su panel. Ahí un asistente le guía para conectar Claude, su dominio, Google Analytics, Search Console y AdSense.

## Qué necesita

- Un **VPS de Hostinger** (plan KVM 1 o superior) con la plantilla **Ubuntu 24.04**. El hosting web compartido no sirve: el panel necesita Node.js 22, procesos en segundo plano y un navegador para las pruebas de calidad.
- Opcional: un dominio para el panel (por ejemplo `panel.su-dominio.com`). Sin él, el panel usa el nombre del VPS (`srvXXXXXX.hstgr.cloud`) con HTTPS automático.

## 1. Instalar (un solo comando)

En hPanel, abra **VPS → Gestionar → Terminal del navegador** (o entre con `ssh root@IP_DEL_VPS`) y pegue:

```bash
curl -fsSL https://raw.githubusercontent.com/adrianalexandersantos-bit/Fabrica-de-web-sites/main/deploy/bootstrap.sh | bash
```

**Si el repositorio es privado**, cree antes un token de solo lectura:

1. Entre en GitHub → Settings → Developer settings → **Fine-grained tokens** → *Generate new token*.
2. En *Repository access* elija solo `Fabrica-de-web-sites` y en *Permissions* dé **Contents: Read-only**.

Después pegue:

```bash
export GITHUB_TOKEN=github_pat_SU_TOKEN
curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" https://raw.githubusercontent.com/adrianalexandersantos-bit/Fabrica-de-web-sites/main/deploy/bootstrap.sh | bash
```

Sin GitHub, también puede subir el paquete `webfactory-ai.tar.gz` con `scp webfactory-ai.tar.gz root@IP_DEL_VPS:/root/` y ejecutar `cd /root && tar xzf webfactory-ai.tar.gz && bash webfactory-ai/deploy/install.sh`.

Para usar su propio dominio para el panel, cree antes un registro **A** `panel` apuntando a la IP del VPS y añada `-s -- --panel panel.su-dominio.com` después de `bash` (por ejemplo `… | bash -s -- --panel panel.su-dominio.com`).

El instalador tarda unos 5 minutos:

- instala Node.js 22, Caddy (HTTPS automático) y Chromium;
- crea el servicio y genera las claves;
- al terminar muestra un enlace como este:

```
https://srv123456.hstgr.cloud/?setup=3f9a…
```

## 2. Abrir el enlace y seguir el asistente

1. **Cuenta y seguridad**: elija usuario y contraseña. Se verifican el cifrado y el HTTPS.
2. **Claude**: pegue su API key de Claude Console y pulse «Guardar y probar».
3. **Dominio**:
   - en Hostinger → Dominios → DNS, cree un registro **A** `@` apuntando a la IP que muestra el asistente;
   - añada el dominio y pulse «Comprobar».

   El certificado HTTPS de cada dominio se emite solo.
4. **Google**: cree el cliente OAuth siguiendo los enlaces (unos 10 minutos, una sola vez) y pulse «Conectar con Google».
5. **Analytics y Search Console**: pulse «Buscar en mi cuenta». El panel encuentra sus propiedades y las asigna a cada dominio.
6. **AdSense**:
   - guarde su ID de editor (`ca-pub-…`); el panel añade la metaetiqueta de verificación a todas sus páginas;
   - solicite la revisión en AdSense. Los anuncios se activan solos cuando Google aprueba el dominio.
7. **Presupuesto y arranque**:
   - fije el gasto máximo de IA;
   - elija si quiere aprobar cada página;
   - pulse «Terminar».

Puede volver al asistente en cualquier momento desde el enlace de la barra lateral.

## Operación

- Actualizar: repita el comando del paso 1. Descarga la última versión de GitHub y conserva `.env`, la base de datos y los sitios.
- Logs: `journalctl -u webfactory -f` (panel) y `journalctl -u caddy -f` (web/HTTPS).
- Copias de seguridad:
  - `/var/lib/webfactory`: base de datos (`sqlite3 webfactory.db ".backup copia.db"`);
  - `/var/www/sites`;
  - `/opt/webfactory-ai/.env`: contiene la MASTER_KEY; sin ella no se pueden descifrar las claves guardadas.
- Reinicios o caídas: las tareas en curso se recuperan solas.
