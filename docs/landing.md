# Landing

Página estática en `landing/` para consultar el historial desde el celular, donde Chrome no admite extensiones. Se pega el enlace de un producto de una de las tiendas configuradas y se muestra el mismo widget que inserta la extensión.

- Producción: `https://price-tracker-vtex.netlify.app/` en Netlify. Con cada push a `main` corre los tests, el typecheck y el build definidos en `netlify.toml`; si algo falla, no publica.
- Vite + TypeScript, sin framework. Sin cookies, sin almacenamiento local, sin analítica y sin fuentes externas. Lo único que se pide a terceros son las fotos del producto, al servidor de imágenes de la tienda y sin `Referer`.

| Archivo | Qué hace |
|---|---|
| `index.html` | Estructura y metadatos |
| `src/main.ts`, `src/app.ts` | Flujo de búsqueda, variantes, compartir |
| `src/parse-url.ts` | Validación de la URL en el cliente |
| `src/api.ts` | Llamadas al Worker |
| `src/widget.ts` | Carga el widget de `packages/widget` en un chunk aparte, en la primera búsqueda (o al enfocar el campo), para que la portada no lo descargue |
| `src/images.ts` | Miniaturas de VTEX (`/arquivos/ids/<id>-240-240/`) y los hosts de imágenes permitidos |
| `src/messages.ts` | Mensajes; los de tiendas se arman con los nombres y hosts de `config/stores.yaml` |
| `src/dev/` | API simulada y widget de prueba para desarrollo |

## Flujo

1. El usuario pega el enlace y toca **Ver historial**. También puede llegar con `?url=` en el enlace de la landing.
2. La landing valida la URL y llama a `GET {API_BASE_URL}/v1/history?url=…`. El Worker resuelve el SKU por el slug y el `?skuId=`.
3. Se monta el widget. Si el producto tiene varias variantes aparece el selector; al cambiar de variante se pide `?store=&sku=` y se actualiza el mismo widget.
4. Debajo del widget aparecen el nombre del producto, la tienda, **Abrir en la tienda** y **Compartir**.

La landing no puede leer el HTML de la tienda (otro dominio), así que no hay precio en vivo: todo lo resuelve el Worker.

## Secciones

| Sección | Contenido |
|---|---|
| Portada | Tiendas, título, subtítulo y buscador. El placeholder del campo va escribiendo y borrando un enlace de ejemplo de cada tienda (sin animación con movimiento reducido, y se detiene mientras escribes). **o mira un ejemplo** carga en cada clic el siguiente producto de `example_urls` de `site.yaml` |
| Resultado | Mensajes, el widget y el producto (hasta 3 fotos del SKU, nombre, tienda, **Abrir en la tienda** y **Compartir**); aparece al buscar y la página se desplaza hasta él |
| Cómo funciona | Tres pasos: copiar, pegar, ver el historial |
| Tiendas que seguimos | Una tarjeta por tienda activa de `stores.yaml`, con su logo (`logo_url`, o la inicial) en un recuadro azul, nombre, descripción (`description`), host y país; toda la tarjeta abre la tienda en otra pestaña |
| Extensión | Botón **Agregar a Chrome** («Gratis · Chrome Web Store») debajo del texto, todo en una columna alineada a la izquierda, y sin el logo de Google, que solo se permite en su badge oficial sin modificar, hacia la Chrome Web Store (`extension.store_url` de `site.yaml`); mientras esté vacío muestra "Próximamente en Chrome Web Store" |
| Preguntas frecuentes | Precio sin descuento, cada cuánto se actualiza, "sin datos", productos sin historial, que no hay relación con las tiendas, privacidad |
| Visitas | Si la variable de build `WEB_ANALYTICS_TOKEN` tiene valor (en Netlify, en las variables de entorno del sitio, no en el repo), el build agrega el script de Cloudflare Web Analytics (sin cookies) y abre la CSP solo a `static.cloudflareinsights.com` y `cloudflareinsights.com`; vacío, no se carga nada. Las búsquedas se cuentan en la API ([api.md](api.md#conteo-de-búsquedas)) |
| Privacidad | Página aparte, `/privacidad/` (`privacidad/index.html`): qué se envía al servidor, qué hace la extensión y qué registro técnico guarda el alojamiento, sin nombrar proveedores ni servicios internos. Es la política que pide la Chrome Web Store |
| Pie | Una sola fila: el aviso de datos públicos con el enlace a **Privacidad** y, a la derecha, el botón **¿Un cafecito?** de Ko-fi (`landing.donate_url` de `site.yaml`; oculto si está vacío), copiado en HTML y CSS en lugar del widget de Ko-fi para no cargar scripts de terceros y el ícono de GitHub hacia el código (`REPO_URL`; oculto si está vacío) |

El nombre de la barra superior, el título, el encabezado, el subtítulo, la descripción para compartir los ejemplos y el `rel=canonical` (`landing.site_url`) salen de `config/site.yaml`; las tiendas, de `config/stores.yaml`. El build reemplaza los marcadores `%SITE_…%` de `index.html`.

## Diseño

Sigue las reglas de diseño y los tokens de [Astryx](https://github.com/meta/astryx), tomados como referencia (no es una dependencia): las superficies, radios por función (0.375, 0.625, 0.75 y 1.75 rem), sombras y movimiento (125 y 300 ms) del tema Neutral, con la escala azul de Astryx como color de marca. La portada ocupa todo el ancho con un degradado azul y una línea escalonada de fondo; el buscador va en una tarjeta blanca y, en escritorio, en una sola fila. Las secciones alternan blanco, azul suave y oscuro. Con movimiento reducido solo cambia la opacidad. Los tokens están al inicio de `src/styles.css`. Solo modo claro, porque el widget dibuja sobre fondo claro.

## Validación de la URL

- Se recortan los espacios. Si el texto trae más que la URL ("Mira esto https://…"), se toma la primera URL `https://`.
- El host debe estar en `config/stores.yaml` y la ruta debe terminar en `/p`.
- La URL se normaliza a `https://host/ruta/p[?skuId=N]`, sin `utm_*` ni fragmento, antes de llamar al Worker y al escribirla en `?url=`.

| Caso | Mensaje |
|---|---|
| Vacío | "Pega el enlace de un producto de SINSA, Simán Nicaragua, Walmart Nicaragua o La Unión" (los nombres salen de `stores.yaml`) |
| No es una URL | "Eso no parece un enlace" |
| Tienda no soportada | "Por ahora solo funciona con sinsa.com.ni y ni.siman.com" |
| No es página de producto | "Abre la página del producto y copia ese enlace" |
| 404 `not_tracked_yet` | "Todavía no tenemos historial de este producto" |
| Error de red o 5xx | "No pudimos cargar el historial. Intenta de nuevo", con el botón "Reintentar" |

Los errores los muestra la landing; el widget solo se monta en `loading` y `ready`.

## Enlaces y compartir

- `…/price-tracker-vtex/?url=<url codificada>` carga el historial directamente. Al buscar, la dirección se actualiza con `history.replaceState`, así que se puede copiar y compartir.
- **Compartir** usa `navigator.share()` y, si no existe, copia el enlace.
- `product.url` de la API solo se usa como enlace si pasa la misma validación que la entrada del usuario.

## Seguridad

El build genera `dist/_headers`, que Netlify aplica a todo el sitio: una política de seguridad (CSP) que solo permite el propio sitio, el origen de `API_BASE_URL` y, para las fotos, los servidores de imágenes de VTEX (`*.vteximg.com.br` y `*.vtexassets.com`), `frame-ancestors 'none'`, `Cross-Origin-Opener-Policy: same-origin`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` y `Permissions-Policy`. Los archivos de `assets/` se guardan en caché un año (llevan hash en el nombre).

## Desarrollo

```sh
npm test -w landing
npm run typecheck -w landing
npm run dev -w landing           # contra un Worker local en http://127.0.0.1:8787
API_BASE_URL=https://api.price-tracker-ni.workers.dev npm run build -w landing
```

- `API_BASE_URL` es obligatoria en `build` y debe ser `https://`.
- `BASE_PATH` permite servir el sitio en una subruta (`/` por defecto).
