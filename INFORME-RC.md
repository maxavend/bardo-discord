# Bardo · Candidata local del 14 de diciembre de 2026

> Histórico de RC1. Consulta el [resultado de RC2](./INFORME-RC2.md) para el estado actualizado de Firefox, Electron y las pruebas bajo carga.

**Candidata local con publicación bloqueada.** Se cumplieron las metas del laboratorio sin otras pruebas en paralelo. Faltan Firefox, la verificación física y resolver la incidencia gráfica de Electron. La publicación y las migraciones remotas quedan fuera de esta pasada. El cliente y el Worker deben entregarse juntos una vez aprobados. El ZIP de prueba contiene solo el cliente web.

## Identidad y alcance

Punto de partida local sobre `6430261` con trabajo en curso, incluido Espacios privados y la migración 0024. La referencia es el build de ese árbol antes de esta intervención. Un checkout de ese commit por sí solo no reproduce la referencia. Se conservó la salida versionada de `activity/` y se compiló con Vite en directorios aislados. Sin cambios de tema, bibliotecas ni esquema remoto.

**Archivo** `Bardo-2026-12-14-RC-web.zip` · SHA-256 `a82a758656a483033bf9e3a2fc8d8615df6d452d91b71500db10674bb48999e0`. Se verificó la integridad del ZIP y se usó su mismo directorio de origen en la matriz final.

El ZIP de pruebas contiene la referencia compilada en `activity/`, el inventario inicial de Git en `previous.txt`, los resultados de laboratorio en `perf.log`, la serie con carga concurrente en `comparison2.log` y los conteos en `resource.log`. Para repetir estos últimos, ejecutar `probe.mjs` por entrada estándar con Node en modo módulo desde `activity-app/tests`, ajustando primero las dos rutas locales de los builds. Extraer los archivos en una carpeta independiente para conservar intacta la salida del repositorio.

## Resultado de laboratorio

| Control | Resultado | Alcance y límites |
| --- | --- | --- |
| ESLint, TypeScript, Vite, sintaxis y espacios en el diff | Aprobado | Sin advertencias de ESLint. Los estilos ensamblados coincidían con su fuente. El detector de Impeccable no informó hallazgos en los ocho JSX modificados. |
| Node 24.15.0 y SQLite local | 704 de 704 | La base inicial pasó 699 de 700. Se corrigieron las consultas de Espacios privados manteniendo el control de esquema. Una ejecución concurrente con Playwright superó 3 s en exportación. Dos ejecuciones separadas pasaron sin cambiar el umbral. |
| Chromium 151, Chrome 158 y WebKit | 464 aprobados, 31 omitidos, 0 fallidos | Playwright 1.62.1. Chromium a 320 × 700, 390 × 844 y 1280 × 800. Las omisiones corresponden a recorridos limitados por proyecto o ancho. Chrome instalado en macOS y WebKit táctil simulado ejecutaron 12 casos críticos cada uno. |
| Navegación WebKit adicional | 3 de 3 | Geometría de las cinco áreas, navegación y gesto con movimiento reducido. Se repite un recorrido de la matriz principal. |
| Firefox de Playwright, revisión 1538 | Bloqueado en el arranque | En macOS falló el permiso de `plugin-container.app` y el compositor SWGL. El lanzamiento agotó 30 s antes de abrir Bardo. Un intento fallido y 11 casos sin ejecutar. Repetir en CI Linux y en Firefox de escritorio. |
| Electron 45.2.3 en macOS | Prueba funcional aprobada con incidencia gráfica | Perfil temporal sin sesión. Cliente de producción hasta el botón de Discord, barra nativa de 1192 × 46 disponibles, foco, tema y pantalla de recuperación. Composición de GPU habilitada. Chromium emitió errores de `SharedImageManager` e `Invalid mailbox` al pasar a la página local y cerrar. Se repitieron con cierre normal. Verificar transiciones, artefactos visuales y suspensión en el paquete instalado. |
| Windows, iPhone, Android, Safari, Discord real y CI remota | Pendientes | Los escenarios locales de cuentas, permisos, desconexión y conflicto usan datos de prueba. Los escenarios de audio usan archivos y fuentes sintéticos. |

## Recursos y rendimiento

Mac con Apple M5, 10 núcleos lógicos y 16 GiB, macOS 27.3. Se alternaron los dos builds en tres repeticiones por perfil con contextos nuevos en Chromium 151.0.7922.34, servidor local sin limitar la red y CPU 4× ralentizada en el móvil simulado. El cliente de escritorio se midió a 1280 × 800 y el táctil a 390 × 844. El conjunto incluye 215 documentos de contenido diferenciado, uno de 378 párrafos, 324 tarjetas en 4 columnas con 48 montadas y un PDF sintético de texto de 80 páginas.

- **Reuniones** bajó de 30 a 6 peticiones periódicas por minuto (−80 %) en las tres repeticiones. Se midió un minuto de reloj controlado por versión después de la carga, sumando los GET de agenda y estado. Al abrir la agenda hubo dos GET a los 4 s. Con la ventana oculta hubo cero en un minuto y dos al volver.
- **Voz** pasó de una decodificación adicional al regresar a Inicio a cero en las tres repeticiones. Se comprobó que una nota fuera de pantalla no dispara el cálculo inicial y que sin decodificador de ondas se conserva el control de reproducción con su URL local.
- **Inicio** solicitó 358.021 → 349.836 bytes de JavaScript según gzip local (−8.185 bytes, −2,3 %) y 102.404 bytes de fuentes en ambos casos. Es una estimación por archivos solicitados, sin cabeceras ni compresión del servidor de producción.

Se informa la mediana y, entre paréntesis, el mínimo y máximo. Tiempos en ms hasta dos cuadros de animación tras la acción, incluida la automatización. La prueba de escritura usa el máximo de seis pulsaciones por recorrido. El indicador de CPU es la variación de `TaskDuration` del hilo principal al escribir. El intervalo p95 comprende 60 cuadros de desplazamiento. El heap de JavaScript se midió tras recolección forzada al recorrer Tareas, Reuniones e Inicio. SwiftShader renderizó por software. Estas mediciones no cuantifican el consumo real de GPU, la memoria nativa de audio y vídeo, la batería ni la latencia de usuarios en producción.

| Indicador | Escritorio inicial | Escritorio RC | Móvil inicial | Móvil RC |
| --- | ---: | ---: | ---: | ---: |
| Inicio sin notas | 131 (111–153) | 121 (119–124) | 361 (360–377) | 368 (351–369) |
| Pulsación más lenta | 48 (45–49) | 49 (44–55) | 132 (131–133) | 115 (114–132) |
| Trabajo del hilo principal al escribir | 49 (46–51) | 47 (46–49) | 184 (182–186) | 174 (173–176) |
| Búsqueda sin resultados | 47 (47–47) | 47 (47–47) | 90 (89–103) | 89 (88–90) |
| Abrir Nueva tarea | 71 (70–73) | 76 (69–87) | 119 (117–121) | 116 (114–117) |
| Importar PDF | 109 (109–124) | 110 (107–122) | 384 (383–398) | 386 (367–394) |
| Mayor tarea larga hasta el PDF | 94 (93–95) | 92 (91–94) | 171 (171–183) | 171 (168–177) |
| Intervalo entre cuadros p95 | 17 (17–17) | 17 (17–18) | 18 (18–18) | 18 (18–18) |
| Heap tras un ciclo, MiB | 18,04 (18,01–18,07) | 18,09 (18,04–18,1) | 18,35 (18,35–18,4) | 18,37 (18,33–18,39) |
| Heap tras tres ciclos, MiB | 18,73 (18,69–18,76) | 18,79 (18,73–18,81) | 19,01 (19,01–19,07) | 19,03 (18,99–19,05) |

**Metas del móvil simulado.** La pulsación más lenta mejoró 17 ms (−13 %) y quedó 35 ms bajo el límite de 150 ms. La búsqueda quedó 111 ms bajo la meta de 200 ms y la apertura de tarea, 134 ms bajo la de 250 ms. No se necesitó una excepción en esta serie. En búsqueda, tareas, apertura de Inicio, PDF y desplazamiento, los rangos se solapan. No se atribuye una mejora consistente a las diferencias pequeñas. El heap creció alrededor de 0,7 MiB entre el primer ciclo y el tercero en ambas versiones. Tres ciclos no descartan una fuga de larga duración.

**Sensibilidad a la carga.** Se repitió la comparación porque el Mac estaba ejecutando otros procesos intensivos durante una serie anterior. En aquella serie, con el mismo artefacto, las medianas móviles inicial → candidata fueron 446 → 336 ms al escribir, 299 → 323 ms al buscar y 359 → 371 ms al abrir una tarea. La candidata excedió los límites en 186, 123 y 121 ms respectivamente. La mediana de Inicio pasó de 1.166 a 1.431 ms. La prueba de referencia también se ralentizó, con pulsaciones entre 418 y 875 ms. Se conservan los dos conjuntos de datos por separado. La serie bajo carga no justifica una excepción. Falta medir contención sostenida en dispositivos de entrada, con carga de fondo controlada, y comprobar si las demoras de búsqueda, arranque y tareas se repiten. Si se confirman, aislar primero la carga de Inicio, la indexación y la apertura del formulario antes de publicar.

## Cambios y reversión por módulo

Revertir únicamente los cambios indicados sobre una copia de la candidata y repetir las pruebas del módulo. Conservar las ediciones locales previas. Si falla una garantía de datos o permisos, detener la publicación y mantener la última combinación compatible de cliente y Worker.

| Área | Cambio y comprobación | Reversión acotada |
| --- | --- | --- |
| Espacios privados | `src/db.js` concentra las consultas de lectura y escritura. El servidor valida el rol dentro de la sentencia y la versión base al actualizar. `schema.test.js` compila ambas variantes. `private-spaces.test.js` comprueba conflicto 409, acceso revocado y conservación de la versión vigente. | Retirar conjuntamente los cambios de las rutas y sus funciones SQL solo con una versión que conserve esos controles. Si no la hay, dejar fuera el módulo. Mantener tablas y datos. |
| Reuniones | En el listado estable se consultan agenda y estado cada 20 s. En agenda o sesión activa, incluso pausada, cada 4 s. Se detiene el temporizador al ocultar y se actualiza al volver. `channel-history.spec.js` cuenta peticiones con reloj controlado y servidor local. | Restablecer el intervalo único de 4 s en `PlannerModule.jsx` conservando la pausa en segundo plano. |
| Audio | IndexedDB intenta primero el audio y conserva metadatos y recuperación en la misma transacción. Ante rechazo de Blob reintenta con bytes en la misma cuenta. Un error de cuota cancela el conjunto. `release.spec.js` comprueba el número de entradas almacenadas. | Mantener la lectura de ambos formatos en `recording-storage.js` aunque se cambie la escritura. No eliminar IndexedDB ni las capturas parciales. |
| Ondas | Controles disponibles a 100 px del área visible. Cálculo al entrar en pantalla, una decodificación simultánea y hasta 64 juegos de picos por caché, separados por cuenta, espacio, nota y revisión. La reproducción no espera a la onda. Pruebas en `waveform-cache.test.js` y `release.spec.js`. | Omitir la caché en `DocumentVoicePlayer.jsx` y mantener el reproductor nativo y la comprobación de identidad. |
| Inicio y búsqueda | Carga diferida del reproductor en Inicio y lectura, metadatos independientes, filas de documentos memoizadas e invalidación al cambiar el contenido. `docs-client-ux.test.js` cubre cambios sobre el mismo objeto. `route-modules.js` revisa la conexión, ahorro de datos y memoria antes de anticipar un destino. | Restituir importación directa, filas o precarga por separado en `App.jsx`, `Home.jsx` y `route-modules.js`. Conservar la invalidación del índice. |
| Editor | Grupos de 32 bloques sin alterar la estructura del documento. Indicador de guardado con suscripción propia. Se conservan los plazos de copia local y autoguardado. Se inserta en el límite entre grupos, se recarga y se busca el texto nuevo. | Quitar la configuración de grupos de `bardo-editor-kit.js` o devolver el indicador a `BardoEditor.jsx` con su estado local. Repetir edición, salida, pegado y recuperación. |
| Tareas y navegación | Se evitan copias de tarjetas sin filtros y del resto de una columna. Se lee la geometría de la pestaña antes de escribir estilos. `kanban.spec.js` y `hub.spec.js` cubren teclado, movimiento reducido y navegación. | Restaurar por separado los cálculos de `KanbanModule.jsx`, `KanbanColumn.jsx` y `ModuleHub.jsx`. |
| PDF | `production-import-normalizer.js` extrae en grupos de 4 páginas o de 8 si hay al menos 8 procesadores lógicos y 4 GiB informados. Libera cada página y cede el hilo entre grupos. La prueba verifica las 80 páginas en orden. | Restaurar la extracción de `unpdf` en bloque manteniendo límites, manejo de errores y destrucción del documento. |

## Protocolo físico obligatorio antes de publicar

Usar cuentas de prueba y datos sin información personal. Registrar para cada fila equipo, memoria, sistema, versión de navegador o aplicación, versión del cliente y del Worker, red, pasos, resultado esperado y observado, evidencia y responsable. Repetir con alimentación normal y ahorro de energía cuando exista. Registrar los casos sin ejecutar como pendientes.

| Entorno pendiente | Recorrido y resultado esperado |
| --- | --- |
| iPhone · Safari y Discord | Abrir 378 párrafos, editar con el teclado visible, rotar, ampliar, desplazar, insertar una nota y volver desde segundo plano. Denegar y conceder micrófono, interrumpir con una llamada. El texto debe persistir y la grabación debe quedar reproducible o recuperable con aviso. |
| Android · Chrome y Discord | Repetir en gama de entrada y media, con red lenta, memoria limitada y regreso desde pantalla bloqueada. Verificar teclado, foco, permisos, audio, restauración del borrador y edición sin conexión seguida de reconexión. |
| macOS · Safari, Chrome y Firefox | Entrar y salir, editar, recargar, importar PDF, navegar solo con teclado, probar zoom 200 %, reducir movimiento, reproducir y grabar. Verificar foco restaurado y ausencia de datos de otra cuenta. |
| Windows · Chrome, Edge y Firefox | Repetir lo anterior con teclado, ratón y escalado de pantalla. Comprobar permisos, archivos de audio y exportación. |
| Bardo Desktop · macOS y Windows | Instalar el paquete de prueba, iniciar sesión, comprobar barra, foco y atajos, guardar, cerrar y reabrir. Suspender y reanudar durante una captura. Comprobar recuperación del documento y del audio. |
| Discord · dos cuentas | Probar canal compartido, canal restringido e hilo privado. Revocar acceso durante una edición, desconectar, reconectar y abrir un enlace antiguo. Solo la cuenta autorizada debe ver o guardar información. Verificar conflicto sin sobrescritura y sincronización de reuniones. |

Bloquean la salida los fallos de guardado, permisos, recuperación o navegación crítica, una comprobación obligatoria pendiente o una regresión reproducible fuera de la variación medida. Para una excepción de rendimiento deben constar mejora repetible, distancia a la meta, impacto y siguiente acción. Repetir con equipo en reposo si la dispersión impide decidir.

## Cómo reproducir la verificación

Ejecutar desde la raíz del repositorio con las dependencias y los navegadores de prueba instalados. Usar una ruta absoluta para la referencia capturada antes de los cambios. El script de medición acepta también un único directorio.

```sh
RC=$(mktemp -d)
export BARDO_RC_DIR="$RC/web"
cmp activity-app/src/styles.source.css activity-app/src/styles.css
(
  cd activity-app &&
  ./node_modules/.bin/eslint src --max-warnings=0 &&
  ./node_modules/.bin/tsc -p tsconfig.json &&
  ./node_modules/.bin/vite build --outDir "$BARDO_RC_DIR"
)
node --test --test-timeout=30000
npm --prefix apps/desktop run check
node apps/desktop/scripts/smoke-title-bar.cjs
cd activity-app
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only --workers=4 \
  --project=mobile-narrow --project=mobile-standard --project=laptop --project=webkit-mobile
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only \
  --project=iphone-webkit --grep 'cinco áreas|el Hub lleva|gesto de cambiar'
BARDO_TEST_CHROME=1 ./node_modules/.bin/playwright test --config playwright.release.config.js --project=chrome-desktop
./node_modules/.bin/playwright test --config playwright.release.config.js --project=firefox-desktop
node scripts/measure-release.mjs "${REFERENCIA:?Indica la ruta al build inicial}" "$BARDO_RC_DIR"
```

Definir `REFERENCIA` antes de la última línea. Ejecutar las mediciones y las pruebas con umbrales de tiempo por separado. El índice 0 identifica la referencia y el 1 identifica la candidata. El control de CI incorpora los recorridos críticos en Firefox y WebKit en Ubuntu. Requiere una ejecución nueva del flujo tras integrar los cambios.
