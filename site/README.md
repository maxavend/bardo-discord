# Bardo · sitio público

Landing de Bardo. Es un proyecto aparte del Worker de Discord (`../wrangler.jsonc`): no comparte base de datos, secretos ni rutas, y se sirve desde https://bardo.maxavend.com/. La lista de espera está retirada: su antigua API devuelve 410 sin leer el cuerpo ni acceder a almacenamiento. El sitio no tiene binding de base de datos; la migración histórica se conserva sin ejecutarse ni eliminar datos existentes.

## Local

```bash
cd site
npm install
npm run dev
```

Abre <http://localhost:8790>. `npm run dev` compila la landing con Astro y levanta el Worker local, sin migraciones ni conexión a D1.

Para iterar en la interfaz con recarga en caliente, deja `npm run dev` corriendo y abre otra terminal con `npm run dev:ui` (Astro en el 4321). La CSP y las cabeceras se comprueban con el build servido por Wrangler en 8790.

Después de `npm run build`, ejecuta `node scripts/verify-motion.mjs` para comprobar la carga lenta, los reintentos, el selector de espacios y la navegación por teclado. La prueba usa el navegador de `../portfolio/lib.mjs` y un servidor local temporal.

## Archivos

- `src/pages/` (`index`, `privacidad`, `terminos`) y `src/layouts/`: la landing en Astro. El HTML es estático. Las demos y la firma del pie se preparan al acercarse a la pantalla (`client:visible`). La comparación de espacios usa controles nativos y CSS. Las preguntas frecuentes funcionan con `details` y `summary`.
- Estilos: Tailwind 4 + componentes shadcn (`base-luma`, Base UI), con los mismos tokens que la Activity. Comfortaa se sirve localmente para títulos; Inter para lectura y controles. Las variantes CSS de shadcn 4.23.0 están en `src/styles/shadcn-variants.css`, con licencia MIT en `vendor/`: no hace falta instalar la CLI para ejecutar o compilar el sitio.
- `src/components/ui/`: componentes shadcn copiados de `activity-app/src/components/ui/`. Si cambian en la app, se copian de nuevo.
- `src/components/demo/`: demos interactivas hechas con piezas de la app (dock de reunión en vivo, onda de la agenda, tarjetas de Tareas) y datos ficticios.
- `public/capturas/<commit>/`: capturas reales de la app con datos ficticios del equipo de Lumen (`scripts/lumen-fixture.mjs`), derivados de la estructura de `../portfolio`, en WebP sin pérdida. `src/lib/captures.json` fija el commit y el árbol de `activity/`, con variantes escritorio/móvil y claro/oscuro. `Shot` consume este manifiesto: no usa nombres antiguos ni capturas de otra versión.
- `Shot` mantiene la proporción completa de la imagen y cambia a la captura del teléfono por debajo de 640 px. Inicio tiene prioridad de carga. El resto se carga bajo demanda.
- `SpacesShowcase` compara Personal, el espacio con permisos por invitación y un documento del canal. Para los dos primeros se reproduce la entrada web con respuestas locales de sesión y permisos. No se usan cuentas reales.
- `ChannelStory` reúne la vista semanal del calendario, las demos de reunión y acuerdos y el tablero filtrado por proyecto. La portada, los espacios, el recorrido y las preguntas se organizan en `src/styles/landing.css`.
- `src/lib/shot-loading.ts`: muestra un indicador de carga hasta que termina `decode()`. Solo pulsa dentro de la pantalla. Mantiene el espacio reservado y permite reintentar si falla la descarga. Las imágenes también se ven sin JavaScript.
- `worker/index.js`: sirve `dist/`, rechaza métodos de escritura y devuelve 410 en la API retirada. `public/_headers` protege los assets y `worker/security.js` las respuestas del Worker.
- `migrations/`: esquema histórico de la lista de espera, sin uso por el sitio actual.

## Actualizar las capturas

```bash
git fetch origin
npm ci --prefix ../activity-app
npm run refresh:captures -- --ref=origin/main
npm run build
```

El generador extrae el artefacto `activity/` del commit indicado y lo captura con el escenario ficticio del portafolio, sin acceder a datos de producción. Requiere Chrome/Chromium, las dependencias de `activity-app` y `cwebp`. El manifiesto se publica solo cuando terminan las 24 capturas. El build comprueba que estén todas y falla si el árbol de la referencia local cambió; hay que regenerarlas después de actualizar esa referencia. En una exportación sin Git se comprueba la integridad de rutas y archivos.

Para recompilar únicamente una actualización de seguridad o dependencias sin cambiar las capturas históricas, se puede seleccionar explícitamente el commit ya registrado en el manifiesto:

```bash
BARDO_CAPTURE_SOURCE=pinned npm run build
```

Este modo conserva el manifiesto y las imágenes. Exige que el SHA registrado exista como commit, que su árbol `activity/` coincida exactamente con el registrado y que los hashes Git de las 24 imágenes locales sean idénticos a los archivos comprometidos en `HEAD`. Falla si falta Git, el commit o una imagen, o si cambian sus bytes. El log identifica las capturas como históricas y declara que no se actualizaron. La compilación normal sigue verificando la referencia mutable del manifiesto; el modo `pinned` no sirve para afirmar que las capturas reflejan la interfaz actual.

La verificación de ambos modos y de capturas alteradas se ejecuta con `node --test scripts/verify-captures.test.mjs`.

## Tema

La landing usa los tokens claro y Noche de la Activity. Sigue el sistema hasta que se usa el botón de tema; la elección se guarda en `bardo-site-theme`, se conserva al recargar y se comparte con las páginas legales. Las capturas y el logo cambian con el tema. La preferencia se aplica antes del primer render para evitar un destello claro.

## Antes de desplegar

1. Verificar HTTPS, redirecciones y cabeceras en el dominio definitivo después del despliegue. La landing no necesita D1.
2. Confirmar que la app de Discord permite instalarse en otros servidores (Developer Portal → Installation). El botón «Agregar a Discord» usa `client_id=1539704001535156254`.
3. Revisar `/privacidad` y `/terminos` y definir un canal para solicitudes sobre datos antes de recoger correos reales. Los textos públicos usan una redacción neutral, sin campos de identidad o contacto pendientes.

El equipo, los temas y los acuerdos de las demos se comparten desde `src/lib/demo-data.json`. Las capturas conservan la UI exacta del commit registrado en `src/lib/captures.json`; solo cambian los datos locales de ejemplo.

## Seguridad

- Astro genera una CSP con hashes para los scripts inline y restringe cargas al propio origen. No se permite `unsafe-inline` ni `unsafe-eval` para scripts. Los estilos inline se permiten porque las demos React y el movimiento usan atributos de estilo.
- Las cabeceras HTTP bloquean iframes y detección de MIME, omiten el referrer, restringen permisos del navegador y anuncian HSTS para HTTPS.
- No quedan rutas que guarden correos ni acceso a D1. La migración antigua y cualquier base existente no se borran.
- Ejecutar `npm run test:security`, `npm run typecheck`, `npm run build` y `npm audit` antes de publicar. La CSP requiere verificar el build, no el servidor de desarrollo de Astro.
- Esta configuración reduce riesgos conocidos; la seguridad también depende del dominio, la cuenta de Cloudflare y las actualizaciones.
