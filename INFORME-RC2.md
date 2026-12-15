# Bardo · Segunda candidata local del 14 de diciembre de 2026

> Histórico de RC2. Consulta la [RC3](./INFORME-RC3.md) para los resultados de recuperación de audio y escritura bajo carga.

**Todavía no se recomienda publicar.** Firefox completó los 13 recorridos y Electron superó diez desconexiones con la GPU habilitada. La escritura en móvil simulado bajó de 214 a 99 ms con carga concurrente. Al añadir seis hilos de compresión, quedó en 176 y 175 ms en dos series, por encima del objetivo de 150 ms. Quedan pendientes la validación física, la CI remota y confirmar la recuperación de audio bajo contención.

Se comparó la [primera candidata (RC1)](./INFORME-RC.md) con esta segunda compilación en directorios aislados, sobre el árbol local de trabajo de `6430261` con cambios previos sin confirmar. Ese commit por sí solo no reproduce las candidatas.

**Cliente web** `Bardo-2026-12-14-RC2-web.zip` · SHA-256 `b0860ab4c3df4a672d355bc99e306b5132b5300c1f3672bb15e10f6f08aa777d`. El ZIP incluye HTML y recursos del cliente. Los cambios del proceso principal de Electron están en el repositorio y requieren reconstruir los instaladores. Se mantuvieron las dependencias actuales y la identidad visual de Bardo.

## Resultado local

| Control | Resultado | Evidencia |
| --- | --- | --- |
| ESLint, TypeScript, sintaxis, ensamblado de CSS, detector y compilación de producción | Aprobados | `check.log`, `build.log`. Vite advierte de fragmentos de más de 500 kB y de la directiva de una dependencia de React. |
| Node y SQLite local | 705 de 705 | `unit.log`, incluida la reproducción del esquema local y las pruebas de escritorio. |
| Firefox de Playwright en macOS | 13 de 13 | `firefox-fixed.log`. Sesión y perfil de pruebas temporales. |
| Electron 45.2.3 en macOS | 10 de 10 ciclos | `electron-final.log`. Composición GPU habilitada, barra nativa y recuperación sin pérdidas de imagen notificadas. |
| Chromium a 320, 390 y 1280 px, Chrome y WebKit móvil | 466 aprobados, 31 omitidos por configuración, 3 fallidos en paralelo | `matrix.log`. Chrome de escritorio y WebKit móvil completaron 13 casos críticos cada uno. |
| Repetición en serie a 320, 390 y 1280 px | 24 de 24 | `retest.log`. Dos rondas de cuatro casos por tamaño, incluidos los tres fallos anteriores y la variante de movimiento reducido. |
| Repeticiones con cuatro procesos simultáneos | 11 de 12 y 12 de 12 | `parallel.log` y `parallel-repeat.log`. Se conservan los resultados de ambas rondas. |
| Navegación adicional con WebKit táctil | 3 de 3 | `iphone.log`. Se simularon dimensiones y eventos táctiles. Un recorrido coincide con la matriz anterior. |

### Fallos de la primera ejecución en paralelo

1. En Chromium a 320 px, al detener la grabación tras un segundo, el navegador aún no había entregado audio. La aplicación avisó de la falta de audio. La prueba agotó su tiempo esperando el formulario para nombrarlo. Ahora se exige también que el grabador real del navegador emita al menos un fragmento no vacío antes de detenerlo. Esta comprobación cubre la inserción y recuperación de audio válido. Sigue siendo necesario comprobar clips breves con un micrófono físico bajo carga.
2. También a 320 px, la cabecera de Notas de voz dio una diferencia de 16 px. La traza mostró el reemplazo del nodo de carga durante la medición. La prueba ahora espera una caja de diseño presente y compara ambas cajas una sola vez con el mismo margen de 2 px.
3. En escritorio, tras recargar una grabación de dos fuentes, la amplitud del tono de 440 Hz fue 0,0912 frente al mínimo de 0,1. Se repitió la prueba original con su umbral y duración intactos. No se atribuye una causa al fallo sin evidencia adicional.

**Riesgo pendiente de audio.** En la primera repetición paralela a 320 px no apareció la grabación recuperada tras recargar al segundo dos. La biblioteca quedó vacía. En tres recorridos de diagnóstico posteriores a ese ancho se registraron dos eventos de audio y dos fragmentos en IndexedDB antes de cada recarga. Las tres grabaciones se recuperaron con ambos tonos por encima de 0,24. Consultar la base antes de recargar puede cambiar el tiempo disponible para persistir. Ese diagnóstico no permite reconstruir el fallo anterior. La segunda repetición paralela sin instrumentación pasó completa. Antes de publicar, verificar en hardware físico la entrega de fragmentos, la escritura en IndexedDB y el bloqueo entre pestañas al interrumpir una grabación breve bajo carga. El paquete de pruebas incluye `audio-probe.log` y el diagnóstico `audio-probe.sh` para esta revisión de `web-gate.spec.js`.

## Qué se corrigió

### Firefox

Firefox 153 de Playwright 1.62.1 agotaba 30 s al arrancar en macOS 27.3 incluso tras reinstalar el navegador en otro directorio. El problema coincide con la [incidencia 42768 de Playwright](https://github.com/microsoft/playwright/issues/42768). El proceso de Firefox ahora usa un directorio de datos temporal, separado del perfil habitual. Se crea por ejecución, se limita al proyecto de Firefox en macOS y se elimina al terminar. No se requieren nuevos permisos ni cambios en las protecciones del navegador.

Una vez abierto Firefox, se detectó una pérdida real de contenido en el modelo de edición. Al comenzar la composición inmediatamente después de recibir el foco, la selección aún podía estar vacía en Slate. La pantalla mostraba texto y el borrador contenía `<p><br></p>`. Bardo ahora sincroniza la selección de la superficie de edición antes de componer cuando falta el rango. Las pruebas verifican la escritura con acentos y caracteres japoneses, recarga inmediata, edición entre grupos, fallo de cuota, reintento y contenido tras recargar. Se mantuvieron las comprobaciones originales y los plazos de autoguardado.

### Electron

La transición de red a la página de recuperación podía coincidir con el final de la navegación anterior. Se separó la recuperación de la notificación de fallo, se espera a que termine la carga principal y se descarta la recuperación si otra navegación la sustituye. Se gestionan las promesas rechazadas de navegación al abrir, reanudar y cerrar sesión. Los errores del archivo de recuperación no provocan recargas recursivas.

La prueba anterior abría el HTML sin conexión directamente. Ahora se interrumpe la respuesta del servidor de prueba, se verifica el contenido renderizado y se pulsa «Reintentar» antes de comprobar el regreso al servidor. Los mensajes `ERR_EMPTY_RESPONSE` proceden de esa interrupción deliberada. Se comprueban también fallos de proceso, capturas en blanco y mensajes de pérdida de imagen del compositor, incluso si el proceso termina con código cero. No se desactivó la GPU ni se filtró la salida de errores.

En pruebas exploratorias con navegaciones rápidas, Electron 45.7.0 también emitió `Invalid mailbox`. Se mantuvo 45.2.3. Los recorridos sin errores son evidencia sobre el escenario verificado, sin atribuir una causa interna al controlador de GPU ni garantizar todos los equipos.

### Rendimiento

Una traza dirigida de la primera tecla de un documento de 378 párrafos localizó el mayor coste en el recálculo global de estilos al cambiar el icono de guardado. El selector genérico `:has()` se sustituyó por los tres tipos de grupos que realmente usan ese indicador. La duración de `UpdateLayoutTree` bajó de 67 a 2,6 ms en dos trazas puntuales. Se mantiene el formato y el orden de los bloques. La búsqueda usa dos sustituciones nativas para separar párrafos y conservar palabras con formato interno. Se conserva el parser para HTML complejo.

La comparación alterna RC1 y RC2 en Chromium 151.0.7922.34, con 215 documentos, 324 tareas distribuidas en cuatro columnas y un PDF sintético de 80 páginas. Las resoluciones son 1280 × 800 y 390 × 844. Cada serie usa tres contextos nuevos por versión y por perfil. Se mantuvieron los datos, resolución, ralentización móvil 4× y método de medición de la primera pasada. La carga adicional consiste en seis hilos de Node que comprimen copias de documentos sintéticos en memoria. Los hilos se detienen al terminar. La carga de otros procesos varió mientras se ejecutaban las series, por lo que solo son comparables las dos candidatas dentro de cada serie. Los intervalos incluyen la interacción del controlador de pruebas con el navegador.

### Comparación de latencias

Medianas en ms salvo la memoria, con mínimo y máximo entre paréntesis. Se usa la pulsación más lenta de cada secuencia de seis teclas. Las metas móviles son 150 ms para escritura, 200 ms para búsqueda y 250 ms para abrir una tarea. Los registros completos incluyen la carga de Inicio, la entrada a la biblioteca, el tablero, la mayor tarea larga, el desplazamiento y el heap.

**Carga concurrente del Mac** · `concurrent.log`

| Indicador | Escritorio RC1 | Escritorio RC2 | Móvil RC1 | Móvil RC2 |
| --- | ---: | ---: | ---: | ---: |
| Inicio | 230 (195–964) | 238 (189–260) | 597 (595–911) | 585 (583–705) |
| Biblioteca | 157 (120–208) | 127 (108–132) | 451 (434–654) | 422 (371–492) |
| Pulsación | 63 (58–68) | 34 (33–43) | 214 (198–232) | 99 (94–118) |
| Hilo principal durante la escritura | 77 (62–82) | 50 (41–52) | 333 (275–342) | 195 (191–200) |
| Primera búsqueda | 59 (45–60) | 46 (45–61) | 136 (125–240) | 135 (117–146) |
| Tablero | 846 (831–847) | 826 (812–844) | 610 (588–682) | 514 (498–545) |
| Nueva tarea | 64 (63–109) | 66 (63–81) | 157 (148–181) | 136 (103–140) |
| PDF de 80 páginas | 355 (269–385) | 289 (275–859) | 629 (560–684) | 623 (575–1912) |
| Mayor tarea larga | 137 (107–165) | 85 (67–87) | 303 (284–412) | 308 (277–371) |
| Cuadros p95 | 17 (17–19) | 17 (17–18) | 32 (19–33) | 33 (19–33) |
| Heap al tercer ciclo, MiB | 18.74 (18.72–18.74) | 18.75 (18.73–18.75) | 19.05 (19.04–19.1) | 19.01 (18.93–19.04) |

**Carga concurrente y seis compresiones** · `pressure.log`

| Indicador | Escritorio RC1 | Escritorio RC2 | Móvil RC1 | Móvil RC2 |
| --- | ---: | ---: | ---: | ---: |
| Inicio | 477 (363–837) | 369 (309–401) | 1215 (1018–1485) | 972 (819–1556) |
| Biblioteca | 169 (147–268) | 136 (124–205) | 526 (510–637) | 496 (463–557) |
| Pulsación | 84 (57–91) | 45 (35–45) | 304 (289–337) | 176 (161–228) |
| Hilo principal durante la escritura | 68 (65–91) | 44 (43–44) | 428 (396–431) | 275 (258–292) |
| Primera búsqueda | 62 (57–108) | 58 (56–73) | 171 (168–216) | 183 (134–187) |
| Tablero | 413 (379–852) | 362 (356–386) | 693 (684–770) | 550 (513–560) |
| Nueva tarea | 101 (88–124) | 88 (83–124) | 217 (200–242) | 186 (123–200) |
| PDF de 80 páginas | 906 (897–964) | 870 (415–926) | 1035 (812–1345) | 1315 (718–1658) |
| Mayor tarea larga | 114 (107–152) | 86 (79–93) | 336 (322–404) | 350 (341–366) |
| Cuadros p95 | 18 (17–18) | 17 (17–18) | 33 (33–33) | 33 (18–33) |
| Heap al tercer ciclo, MiB | 18.73 (18.71–18.75) | 18.75 (18.74–18.75) | 18.97 (18.94–19.05) | 19.0 (18.94–19.07) |

**Repetición de las seis compresiones** · `controlled.log`

| Indicador | Escritorio RC1 | Escritorio RC2 | Móvil RC1 | Móvil RC2 |
| --- | ---: | ---: | ---: | ---: |
| Inicio | 433 (338–692) | 479 (298–1109) | 1140 (834–1678) | 1111 (955–1206) |
| Biblioteca | 176 (157–223) | 169 (156–213) | 637 (584–691) | 541 (539–555) |
| Pulsación | 73 (73–79) | 78 (46–81) | 281 (262–333) | 175 (154–178) |
| Hilo principal durante la escritura | 90 (80–97) | 52 (49–59) | 408 (407–451) | 290 (275–326) |
| Primera búsqueda | 59 (55–66) | 63 (62–111) | 207 (182–225) | 172 (163–201) |
| Tablero | 431 (424–859) | 398 (382–828) | 729 (720–790) | 587 (576–614) |
| Nueva tarea | 115 (91–197) | 129 (99–255) | 243 (210–340) | 250 (180–252) |
| PDF de 80 páginas | 894 (385–988) | 438 (394–1670) | 1344 (1163–1376) | 1290 (806–1345) |
| Mayor tarea larga | 134 (132–177) | 98 (90–428) | 405 (379–409) | 393 (388–413) |
| Cuadros p95 | 18 (18–19) | 18 (17–18) | 33 (33–33) | 34 (33–34) |
| Heap al tercer ciclo, MiB | 18.74 (18.73–18.76) | 18.74 (18.74–18.77) | 18.98 (18.96–19.11) | 19.01 (18.96–19.06) |

### Cómo interpretar las mediciones

La serie con trabajo concurrente del Mac y sin compresiones adicionales cumple las tres metas. En las dos series con seis compresiones adicionales, la mediana de la peor pulsación en móvil bajó de 304 a 176 ms (42 %) y de 281 a 175 ms (38 %). Los seis recorridos quedaron por encima de 150 ms. La mediana excede el objetivo por 26 y 25 ms, respectivamente. La búsqueda y la apertura de tareas cumplieron sus metas por mediana, aunque en la última serie una búsqueda tardó 201 ms y una apertura llegó a 252 ms. El nombre `controlled.log` se refiere al número fijo de compresiones. El resto de la carga del sistema aumentó durante la medición. El usuario puede percibir retraso al empezar a escribir en documentos extensos. El intervalo de búsqueda se solapa entre versiones y el PDF tuvo una dispersión alta. No se acredita una mejora en esas dos operaciones.

Son pruebas de laboratorio en un Mac Apple M5 con 10 núcleos lógicos y 16 GiB. La simulación usa Chromium con SwiftShader y dos cuadros después de cada acción. No mide batería, presión térmica, respuesta de un teclado físico ni tiempo de red real. El JS inicial estimado en gzip pasó de 349.836 a 349.808 bytes. Las fuentes mantuvieron 102.404 bytes. El cambio relevante para escritura está en el coste de renderizado.

## Comprobaciones antes de distribuir

- Ejecutar la CI remota. Se agregó una prueba de Electron para macOS y Windows que incluye tres ciclos por sistema y utiliza el cliente compilado en el trabajo. Confirmar los recorridos de Firefox y WebKit en Linux.
- Completar el [protocolo físico de RC1](./INFORME-RC.md#protocolo-físico-obligatorio-antes-de-publicar) con esta versión. Incluye Safari real, iPhone, Android de entrada y gama media, navegadores de escritorio, aplicaciones instaladas y dos cuentas de Discord. En escritorio, incluir suspensión, reanudación y recuperación durante una grabación. El recorrido local de Electron llega al botón de Discord y usa un servidor efímero sin iniciar sesión.
- Repetir las mediciones con y sin carga de fondo en los dispositivos de entrada. Registrar las seis pulsaciones, el trabajo del hilo principal y los tiempos de búsqueda, tarea e importación. Si persiste la demora al escribir, capturar el primer evento de edición y el recálculo de estilos con el teclado visible. Mantener la tolerancia de rendimiento pendiente hasta confirmar que no hay una regresión reproducible ni fallos de guardado o permisos.
- Entregar el cliente y el Worker compatibles juntos después de validar la migración 0024. En esta pasada no hubo publicación, firma de paquetes, cambios de base remota ni reemplazo de la salida versionada de `activity/`.

## Reversión

Para aislar una regresión de rendimiento, retirar por separado el cambio de selectores de `styles.source.css` y el de indexación en `docs-text.js`, volver a ensamblar los estilos y medir otra vez. Conservar la sincronización de selección en el editor para evitar perder texto al componer. Ante una regresión de escritorio, detener la distribución del paquete afectado y mantener la versión instalada compatible. Revisar en conjunto los cambios de navegación de `main.js` y `window.js`. No borrar perfiles, grabaciones ni datos de usuario.

## Reproducción local

Desde la raíz del proyecto con las dependencias y los navegadores de prueba instalados, incluido Chrome para el proyecto opcional. Definir `RC1` con la ruta absoluta a la primera candidata web descomprimida. El directorio temporal mantiene intacta la salida de producción del repositorio.

```sh
set -e
export BARDO_RC_DIR="$(mktemp -d)/web"
cmp activity-app/src/styles.source.css activity-app/src/styles.css
(
  cd activity-app
  ./node_modules/.bin/eslint src --max-warnings=0
  ./node_modules/.bin/tsc -p tsconfig.json
  ./node_modules/.bin/vite build --outDir "$BARDO_RC_DIR"
)
node --test --test-concurrency=1 --test-timeout=30000
npm --prefix apps/desktop run check
BARDO_SMOKE_CYCLES=10 node apps/desktop/scripts/smoke-title-bar.cjs
cd activity-app
export BARDO_TEST_CHROME=1
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only \
  --project=mobile-narrow --project=mobile-standard --project=laptop \
  --project=chrome-desktop --project=webkit-mobile --workers=4
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only --project=firefox-desktop
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only \
  --project=iphone-webkit --grep 'cinco áreas|el Hub lleva|gesto de cambiar'
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only \
  --project=mobile-narrow --project=mobile-standard --project=laptop --workers=1 \
  --grep 'graba mientras escribe|las descargas de módulos|recupera el micrófono' --repeat-each=2
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only \
  --project=mobile-narrow --project=mobile-standard --project=laptop --workers=4 \
  --grep 'graba mientras escribe|las descargas de módulos|recupera el micrófono'
node scripts/measure-release.mjs "${RC1:?Falta la ruta de RC1}" "$BARDO_RC_DIR"
BARDO_LOAD_WORKERS=6 node scripts/measure-release.mjs "$RC1" "$BARDO_RC_DIR"
```

Ejecutar la última línea solo si quedan procesadores disponibles. El script admite de cero a un hilo menos que el paralelismo disponible. Con cero hilos adicionales se sigue compartiendo el equipo con los procesos activos.
