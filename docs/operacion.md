# Operación

## Workflows

| Workflow | Cuándo corre | Qué hace |
|---|---|---|
| `collect.yml` | Cada 6 h (00:07, 06:07, 12:07 y 18:07 UTC), lanzado por los Cron Triggers del Worker (`worker/src/schedule.ts`); y a mano. El workflow no tiene `schedule`: en el plan gratis GitHub dispara los cron con horas de atraso o se los salta, mientras que un `workflow_dispatch` arranca en segundos | El job `gate` arma la matriz con `list-stores` (las tiendas activas de `stores.yaml`); `collect` por tienda en paralelo, sube el NDJSON como artifact (90 días); `sync-stores` y `analyze` |
| `collect.yml` (extra) | Cada 2 h en las horas intermedias, lanzado por el Worker con `event_only=true` | `gate` corre `list-stores --in-event-window`: solo las tiendas dentro de un evento de su país o sus 7 días previos |
| `migrate.yml` | A mano | `python -m collector migrate` contra Neon |
| `deploy-worker.yml` | Push a `main` que toca `worker/`, `config/`, `db/migrations/`, `packages/widget/src/api-types.ts`, `scripts/gen-config.mjs`, `package-lock.json` o el workflow; y a mano | Tests contra un Postgres de servicio y `wrangler deploy` |

`collect` y `migrate` comparten el grupo de concurrencia `collect`, así que nunca corren a la vez.

**Corrida de muestra:** *Actions → collect → Run workflow* con `max_leaves` = N recolecta solo N subcategorías por tienda. Queda como `partial` y no cuenta para la regla de inactividad.

Si una corrida falla, GitHub manda su correo de falla de workflow.

## Secrets y variables

En *Settings → Secrets and variables → Actions*:

| Nombre | Tipo | Uso |
|---|---|---|
| `NEON_DATABASE_URL` | Secret | Conexión de dueño a Neon (`sslmode=require`) para `collect`, `analyze` y `migrate` |
| `CLOUDFLARE_API_TOKEN` | Secret | Token con la plantilla "Edit Cloudflare Workers", para `wrangler deploy` |
| `CLOUDFLARE_ACCOUNT_ID` | Secret | Cuenta de Cloudflare |
| `HYPERDRIVE_ID` | Secret | ID del Hyperdrive. `worker/wrangler.toml` trae `HYPERDRIVE_ID_PLACEHOLDER` y el workflow lo reemplaza al desplegar |

## Montar el sistema desde cero

1. **GitHub.** Repo público (Actions es gratis en repos públicos).
2. **Neon.** Proyecto con Postgres 17. Copiar la cadena de conexión **sin pooling** (el host sin `-pooler`) y guardarla como `NEON_DATABASE_URL`.
3. **Migraciones.** *Actions → migrate → Run workflow*. Crea las tablas y el rol `worker_ro`.
4. **Contraseña de `worker_ro`.** Generarla (`openssl rand -hex 24`) y aplicarla en el SQL Editor de Neon:
   ```sql
   ALTER ROLE worker_ro WITH PASSWORD '<contraseña>';
   ```
5. **Cloudflare.**
   - En *Workers & Pages*, elegir el subdominio `*.workers.dev`. El Worker se llama `api`, así que su URL es `https://api.<subdominio>.workers.dev`.
   - Guardar el *Account ID* como `CLOUDFLARE_ACCOUNT_ID` y crear el API token (`CLOUDFLARE_API_TOKEN`).
   - En *Storage & Databases → Hyperdrive*, crear una configuración para una base pública: host de Neon sin `-pooler`, puerto `5432`, base `neondb`, usuario `worker_ro` y su contraseña. Guardar su ID como `HYPERDRIVE_ID`.
6. **Netlify.** *Add new site → Import an existing project*, elegir el repo y la rama `main`. La configuración sale de `netlify.toml` (build, carpeta publicada, Node 22, `API_BASE_URL` y `REPO_URL`); si la URL del Worker es otra, cambiarla ahí.
7. **Push a `main`.** Publica el Worker; Netlify corre los tests de la landing, la compila y la publica.
8. **Token para lanzar el recolector.** En GitHub, *Settings → Developer settings → Fine-grained tokens*: solo este repo, permiso *Actions: Read and write*, vencimiento de 1 año. Guardarlo en el Worker con `cd worker && npx wrangler secret put GITHUB_DISPATCH_TOKEN`.
9. **Primera recolección.** *Actions → collect → Run workflow* sin `max_leaves`. Después la lanzan los Cron Triggers del Worker.

Comprobar: `GET https://api.<subdominio>.workers.dev/v1/health` y la landing en la URL `*.netlify.app` del sitio.

## Agregar una tienda

1. `python -m collector probe https://www.tienda.com` (unas 3 peticiones). Comprueba que sea VTEX, cuenta subcategorías y productos, prueba `sc`, mira si hay varios vendedores y variantes, y lee moneda, idioma y país de una página de producto. Imprime un borrador de la entrada con `active: false`.
2. Revisar `key` y `name`, y pegar la entrada en `config/stores.yaml`. Si el país tiene varias zonas horarias, `probe` lo avisa.
3. Opcional: en el navegador, buscar el contenedor de la galería en una página de producto y ponerlo en `extension.gallery`. `probe` lista los candidatos que encuentra en el CSS del tema; sin ese campo, la extensión usa el selector genérico de VTEX.
4. Probar en local: `collect --store <key> --max-leaves 3` contra un Postgres desechable y `/v1/history` con `wrangler dev`.
5. Poner `active: true`, agregar sus eventos (`countries` en `events.yaml`) y, si hace falta, ajustar los textos de `config/site.yaml`.
6. Push a `main`: el Worker y la landing se despliegan con la tienda nueva y el cron la recolecta desde la siguiente corrida.
7. Recompilar la extensión y recargarla en `chrome://extensions`: Chrome fija los sitios permitidos al instalarla.

Cada tienda suma filas en Neon (la primera corrida de SINSA y Simán escribió ~105 mil eventos). Revisar el espacio antes de agregar varias.

## Mantenimiento

- **Token del recolector.** `GITHUB_DISPATCH_TOKEN` vence al año: sin él el Worker no puede lanzar `collect.yml` y el registro del Worker muestra `collect dispatch failed: 401`. Crear uno nuevo con los mismos permisos y volver a correr `wrangler secret put GITHUB_DISPATCH_TOKEN`.
- **Espacio en Neon.** El plan gratuito tiene 1 GB. La primera corrida completa escribe un evento por cada SKU (~105 mil); las siguientes solo escriben los cambios. Revisar el uso en el panel de Neon.
- **Cómputo en Neon.** 100 CU-horas al mes. Cada corrida completa dura ~7 min, y Neon se suspende tras 5 min sin uso.
- **Artifacts.** Cada corrida completa sube ~85 MB de NDJSON, que se borran a los 90 días.
- **Logs del Worker.** `npx wrangler tail api` (Node 22.12+) muestra los errores en vivo. Los 500 nunca exponen el detalle al cliente.
- **Caché.** La clave del caché de la API incluye la última corrida terminada de la tienda, así que los datos de una corrida se ven en cuanto termina (más hasta 1 minuto en el navegador, y lo que tarde Hyperdrive en refrescar sus consultas).
- **Eventos comerciales.** Agregar fechas en `config/events.yaml` (por ejemplo Día de las Madres o Navidad). Un push a `main` vuelve a desplegar el Worker con ellas.
