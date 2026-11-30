# 04 · Landing page (móvil)

> **Requisito previo:** leer `00-contexto-y-contratos.md`, sobre todo §10 (API) y §11 (widget). Este agente es dueño de `landing/` y `.github/workflows/deploy-landing.yml`. Usa el widget de `packages/widget` (lo construye el agente 03; mientras tanto, trabaja con sus fixtures).

---

## 1. Propósito

La mayoría de la gente consultará desde el celular, y Chrome para Android no admite extensiones. La landing permite **pegar la URL de un producto de SINSA o Simán y ver el mismo widget de historial** que inyecta la extensión.

Solo tracking: **sin cuentas, sin alertas, sin notificaciones, sin promociones bancarias.**

---

## 2. Stack

- Sitio estático con **Vite + TypeScript**, sin framework (o Preact si hace falta, con un máximo de ~10 KB extra).
- Hosting en **Cloudflare Pages**, en `https://<nombre>.pages.dev`.
- Variable de build `API_BASE_URL`, con la URL del Worker que entrega el agente 02.
- Sin cookies, sin analítica de terceros, sin fuentes externas: usar fuentes del sistema.

```
landing/
├── index.html
├── src/
│   ├── main.ts
│   ├── parse-url.ts     # validación en el cliente (la misma regla que el Worker)
│   └── styles.css
└── public/
    ├── favicon.svg
    └── og-image.png
```

---

## 3. Flujo (en el Whiteboard: "Flujo móvil")

1. El usuario copia el enlace del producto desde la app o el navegador del celular.
2. Lo pega en la landing y toca **"Ver historial"**. También puede llegar con `?url=` en el enlace (ver §5).
3. La landing valida la URL (§4) y llama a `GET {API_BASE_URL}/v1/history?url=<url codificada>`. El Worker traduce la URL a SKU usando el slug y el `?skuId=`.
4. Se muestra el widget con `mountWidget`, con selector de variante si `variants.length > 1`. Al cambiar de variante → `GET /v1/history?store=&sku=` y `update()` del widget.

> La landing **no puede leer el HTML de la tienda**: el navegador no permite leer páginas de otro dominio. Por eso no usa `livePrice`. Toda la resolución la hace el Worker.

---

## 4. Validación de la URL (en el cliente)

La misma regla que en 02 §3.1, para dar feedback inmediato:
- Recortar los espacios del texto pegado. Si el texto incluye más que la URL (por ejemplo "Mira esto https://…"), extraer la primera URL `https://`.
- El host debe estar en la lista de tiendas (generada desde `config/stores.yaml`).
- La ruta debe terminar en `/p`.

Mensajes:
| Caso | Mensaje |
|---|---|
| Vacío | "Pega el enlace de un producto de SINSA o Simán" |
| No es una URL | "Eso no parece un enlace" |
| Tienda no soportada | "Por ahora solo funciona con sinsa.com.ni y ni.siman.com" |
| No es página de producto | "Abre la página del producto y copia ese enlace" |
| 404 `not_tracked_yet` | "Todavía no tenemos historial de este producto" |
| Error de red o 5xx | "No pudimos cargar el historial. Intenta de nuevo" |

---

## 5. Enlaces directos y compartir

- `https://<nombre>.pages.dev/?url=<url codificada>` carga el historial directamente. Al buscar, actualizar la URL con `history.replaceState`, para que el enlace se pueda copiar y compartir.
- Botón **"Compartir"**: usa `navigator.share()` si existe y, si no, copia el enlace al portapapeles.
- Metadatos Open Graph genéricos (título, descripción, `og-image.png`). En el MVP no se generan por producto.

---

## 6. Diseño

- **Móvil primero** (360–430 px de ancho); en escritorio, una columna centrada de hasta 720 px.
- Estructura: título "¿Es buena oferta?", subtítulo "Pega el enlace de un producto de SINSA o Simán Nicaragua y mira su historial de precio", campo de texto con botón **Pegar** (`navigator.clipboard.readText()` si está disponible), botón **Ver historial**, y debajo el widget.
- Debajo del widget: nombre del producto, tienda y un enlace "Abrir en la tienda" (`product.url`, con `rel="noopener"`).
- Pie: "Proyecto personal · Datos públicos de las tiendas · Solo precios públicos" y un enlace al repo.
- Campo de texto con `inputmode="url"`, `autocomplete="off"` y `enterkeyhint="go"`.
- Lighthouse móvil: Performance ≥ 90 y Accessibility ≥ 95.

---

## 7. Despliegue

- `.github/workflows/deploy-landing.yml`: al hacer push a `main` con cambios en `landing/**`, `packages/widget/**` o `config/**`: build y despliegue con `wrangler pages deploy landing/dist --project-name=<nombre>`.
- Secrets compartidos con el Worker: `CLOUDFLARE_API_TOKEN` (con permiso de Pages) y `CLOUDFLARE_ACCOUNT_ID`.

---

## 8. Criterios de aceptación

- [ ] Pegar `https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p` muestra el widget del SKU `100397771`.
- [ ] Pegar `https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926` muestra la variante de 50 ml; el selector lista también la de 100 ml, y al cambiarla se actualiza el widget.
- [ ] Pegar un texto con la URL en medio ("Mira esto https://… está barato") funciona.
- [ ] `?url=` en el enlace de la landing carga el historial directamente.
- [ ] Todos los mensajes de error de §4 se muestran en su caso.
- [ ] Funciona en Chrome Android y Safari iOS (probar en dispositivo real o en emulación).
- [ ] Lighthouse móvil cumple los umbrales de §6.
- [ ] Sin cookies, ni requests a terceros, ni rastreadores.

## 9. Después del MVP (no construir ahora)
- **Web Share Target (PWA):** que la landing aparezca en el menú "Compartir" del celular y reciba la URL directo, sin copiar y pegar.
- Open Graph por producto (imagen con la gráfica).
