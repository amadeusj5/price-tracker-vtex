# Admin

Panel privado en `admin/`: un Worker aparte (`admin`) que sirve la página y su API. Es otro Worker, y no una ruta de `api`, porque Cloudflare Access protege un hostname `workers.dev` entero.

- URL: `https://admin.<subdominio>.workers.dev/`.
- Toda petición pasa primero por el Worker (`run_worker_first`), incluidos los archivos de `public/`. Sin `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD` responde 503; sin un JWT de Access válido, 403.
- `src/access.ts` valida `Cf-Access-Jwt-Assertion`: firma RS256 con las claves de `https://<equipo>.cloudflareaccess.com/cdn-cgi/access/certs` (en caché 1 h, se vuelven a pedir ante un `kid` desconocido), `aud`, `iss`, `exp`, `nbf` y `email`.
- Respuestas con `Cache-Control: private, no-store` y CSP `'self'`.

## API

| Ruta | Respuesta |
|---|---|
| `GET /api/me` | `{ "email": "…" }` de quien inició sesión |

## Puesta en marcha

1. Deploy (`deploy-admin.yml` con cada push a `main` que toque `admin/`, o `npm run deploy -w admin`). Sin secrets responde 503.
2. Zero Trust → crear la organización; el dominio queda en `<equipo>.cloudflareaccess.com`.
3. Workers & Pages → `admin` → Settings → Domains & Routes → `workers.dev` → activar Cloudflare Access. Crea una aplicación de Access para el hostname.
4. Zero Trust → Access → Applications → esa aplicación: política *Allow* solo con el correo propio; copiar el **Application Audience (AUD) Tag**.
5. Secrets:

```sh
cd admin
npx wrangler secret put ACCESS_TEAM_DOMAIN   # <equipo>.cloudflareaccess.com
npx wrangler secret put ACCESS_AUD
```

## Desarrollo

```sh
npm test -w admin
npm run typecheck -w admin
```
