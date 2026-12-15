# Bardo · RC3 local del 14 de diciembre de 2026

**La escritura cumple el objetivo por mediana en los tres perfiles medidos.** La recuperación de audio superó 27 pruebas con cuatro procesos de Chromium y seis compresiones simultáneas. Antes de publicar, quedan la validación física y las comprobaciones de integración con Discord y los instaladores.

Esta candidata incluye el trabajo local sobre `6430261` y los cambios de [RC2](./INFORME-RC2.md). Se compiló en una carpeta aislada. El archivo `Bardo-2026-12-14-RC3-web.zip` contiene únicamente el cliente web. Su SHA-256 es `a02a6c2ec5d99cf6ec8ccf600227758f6f3f6871b61f0c0156802e27684d3bc4`. No hubo despliegue ni migración remota.

## Recuperación de audio

La prueba con dos pestañas reproduce una condición que podía dejar vacía la biblioteca. Antes, la recuperación solo solicitaba el bloqueo de audio si estaba libre. Cuando la pestaña anterior todavía lo retenía, la solicitud se descartaba y la biblioteca ya abierta no volvía a intentar recuperar los fragmentos. En la prueba de RC2 no quedó ninguna solicitud pendiente (`race-before.log`). No hay información suficiente para atribuir a esta causa todos los fallos históricos.

- Las notas personales y las reuniones esperan el bloqueo de su cuenta o canal. Salir del módulo cancela la espera. Al volver, la recuperación se solicita de nuevo. Iniciar una captura sigue exigiendo que el bloqueo esté disponible de inmediato. Se conserva la ruta de compatibilidad si no hay Web Locks, sin exclusión entre pestañas en ese entorno.
- Las notas personales solicitan fragmentos cada 500 ms, frente a 1000 ms antes. Se registra el intervalo en los metadatos para leer también grabaciones anteriores. Las reuniones conservan un segundo. La frecuencia nominal de escrituras de una nota personal se duplica. El navegador controla la entrega real. Un cierre anterior al primer fragmento persistido aún puede dejar la grabación sin audio recuperable.
- La prueba con dos pestañas verifica que los datos permanezcan pendientes con el bloqueo ocupado, que la espera se cancele al salir y que los fragmentos insertados en orden inverso se reconstruyan en orden y sin duplicar la nota al recargar. Las pruebas de captura interrumpen a los dos segundos una grabación de micrófono y audio de pestaña sintéticos, sin consultar la base antes de recargar.
- En un diagnóstico aparte, el cálculo de amplitud de todo el primer segundo dio 0,10 para un tono que rondaba 0,25 en casi todos los tramos de 50 ms. Sumar fases de fuentes con relojes independientes puede cancelar parte de la señal. Se conserva el umbral de 0,1 y se exige que cada tono supere ese nivel tanto en promedio como en al menos 18 de las 20 ventanas. La prueba es sensible a silencios prolongados y a la pérdida de una fuente. Se conservan los resultados previos en `tone.log` (amplitudes redondeadas en centésimas) y la ejecución exploratoria con el criterio anterior en `race-final.log`.

## Escritura en documentos largos

Al insertar o borrar caracteres, Slate incluía la raíz en la lista de elementos que debía normalizar. Revisar la raíz implica recorrer todos los bloques. Bardo mantiene ahora la revisión de la hoja y sus contenedores, dejando fuera solo la raíz en esas dos operaciones. Las modificaciones estructurales mantienen la revisión completa. Una prueba con 378 párrafos comprueba inserción, borrado, división y deshacer. Los intervalos de guardado, la copia local y la composición de texto se conservan.

En Chromium 151.0.7922.34 se alternaron RC2 y RC3 con tres contextos nuevos por versión para cada combinación de carga y pantalla. Se usó un Mac Apple M5 de diez núcleos lógicos y 16 GiB. El móvil simulado mide 390 × 844 y el escritorio 1280 × 800. La ralentización se aplica solo al móvil. Cada hilo adicional comprime datos sintéticos en memoria. El conjunto incluye 215 documentos, uno de 378 párrafos, 324 tarjetas y un PDF de 80 páginas.

El indicador de escritura es la mediana de la tecla más lenta de seis por recorrido. Incluye la automatización y dos cuadros tras la pulsación. El guion de medición falla si la última compilación supera el presupuesto de 150 ms por mediana. Comprueba también que el texto escrito está presente.

| Perfil móvil | RC2 | RC3 | Tres máximos de RC3 | Margen bajo 150 ms |
| --- | ---: | ---: | --- | ---: |
| CPU 4× y seis compresiones | 82 ms | 97 ms | 65, 97, 99 ms | 53 ms |
| CPU 4× y nueve compresiones | 117 ms | 115 ms | 115, 98, 115 ms | 35 ms |
| CPU 8× y seis compresiones | 180 ms | 146 ms | 183, 146, 129 ms | 4 ms |

Los dos perfiles a 4× cumplen también las metas de búsqueda y apertura de tareas de 200 y 250 ms. En el perfil adicional de 8×, la mediana de búsqueda fue 260 ms, 60 ms por encima de la meta, y la de apertura de tarea fue 216 ms. Una pulsación superó 150 ms. La mediana de trabajo del hilo principal durante la escritura bajó de 429 a 360 ms en este perfil. Al usar seis compresiones a 4×, la mediana de la tecla más lenta subió 15 ms, con solapamiento de los rangos. La muestra es pequeña y no demuestra una mejora uniforme.

El trabajo ajeno a las pruebas varió. La serie de RC2 que había dado 175–176 ms tenía otras cargas simultáneas que no se pueden reproducir exactamente. Se usa como referencia la misma RC2 ejecutada en esta sesión. Estos resultados no garantizan una latencia máxima en todos los equipos.

## Validación de la compilación

| Comprobación | Resultado | Registro |
| --- | --- | --- |
| ESLint, TypeScript, sintaxis, estilos ensamblados, detector y compilación de producción | Aprobados. Vite avisa de fragmentos mayores de 500 kB y de una directiva de React en una dependencia. | `check.log`, `build.log` |
| Node con SQLite local | 708 de 708 | `unit.log` |
| Audio bajo carga con seis compresiones y cuatro procesos | 27 de 27. Tres pruebas, tres anchos y tres repeticiones. | `stress.log` |
| Chromium a 320, 390 y 1280 px, Chrome de escritorio y WebKit móvil | 472 aprobadas, 31 omitidas por configuración y dos fallos en la primera matriz | `matrix.log` |
| Firefox de Playwright y navegación WebKit en dimensiones de iPhone | 14 de 14 y 3 de 3 | `fx.log`, `iphone.log` |
| Permisos y recuperación con bloqueo en WebKit | 12 de 12 de permisos y 2 de 2 de WebKit al repetir por separado | `channels.log`, `webkitcheck.log` |
| Repetición conjunta de los recorridos afectados | 15 de 15 en los seis perfiles de navegador | `recheck.log` |
| Electron en macOS | Cinco ciclos en paralelo con la matriz y cinco en solitario, con GPU activa y sin pérdida de imágenes notificada | `electron.log`, `electron-alone.log` |

Las dos correcciones posteriores a la primera matriz afectaron a la preparación de las pruebas. La compilación del cliente no cambió. La prueba de permisos revocaba el acceso antes de terminar la carga de la biblioteca. El servidor devolvía 403 antes de la búsqueda que se pretendía verificar. Ahora se comprueba primero el 200 de la biblioteca y luego el 403 de la búsqueda y de la escritura. En WebKit, la preparación de la captura sintética se detuvo al inicializar IndexedDB con objetos Blob. Se usó la representación de bytes compatible con el lector de Bardo. Se comprueba la reconstrucción byte por byte de los dos fragmentos. Las repeticiones dirigidas no se suman a la matriz inicial.

Electron registró mensajes de `blink.mojom.Widget` y `task_policy_set` en la primera serie. No reaparecieron al repetir en solitario. Las respuestas vacías del servidor son intencionadas para activar la recuperación. La comprobación llega a la pantalla de acceso con un perfil temporal, sin credenciales reales.

## Antes de publicar

Completar el [protocolo de dispositivos y cuentas de RC1](./INFORME-RC.md#protocolo-físico-obligatorio-antes-de-publicar) y la CI remota. Verificar especialmente el primer fragmento de audio, dos pestañas y la vuelta desde segundo plano en Safari, iPhone y Android. Repetir la prueba de escritura con teclado en pantalla y presión de memoria en hardware de entrada. Confirmar búsqueda y escritura en esos equipos antes de aceptar la desviación del escenario 8×. Verificar el paquete instalado de Electron en macOS y Windows y los permisos de dos cuentas reales en Discord. Publicar cliente y Worker compatibles juntos solo después de estas comprobaciones.

Si se detecta una regresión del editor, retirar la llamada a `withLocalTextNormalization` y repetir las pruebas de escritura y estructura. Para aislar el coste de audio, restituir el intervalo personal de 1000 ms conservando el lector del intervalo registrado y la cola de recuperación. No borrar IndexedDB ni los datos parciales.

## Mediciones completas

Se informa la mediana y el rango en milisegundos, salvo la memoria en MiB. El heap es el de JavaScript tras recolección forzada. El navegador de prueba usó SwiftShader. No se midieron batería, GPU física ni memoria nativa.
**CPU 4× y seis compresiones** · `six.log`

| Indicador | Escritorio RC2 | Escritorio RC3 | Móvil RC2 | Móvil RC3 |
| --- | ---: | ---: | ---: | ---: |
| Inicio | 181 (171–231) | 163 (143–201) | 527 (421–589) | 457 (401–570) |
| Biblioteca | 94 (84–106) | 90 (82–108) | 316 (268–354) | 303 (277–343) |
| Pulsación | 35 (33–40) | 38 (32–38) | 82 (81–97) | 97 (65–99) |
| Hilo principal durante la escritura | 32 (30–36) | 31 (28–36) | 167 (135–181) | 156 (128–179) |
| Primera búsqueda | 46 (46–46) | 46 (45–47) | 103 (88–118) | 101 (89–104) |
| Tablero | 801 (798–807) | 800 (798–807) | 480 (444–482) | 464 (446–477) |
| Nueva tarea | 49 (45–49) | 48 (46–71) | 105 (93–122) | 108 (93–111) |
| PDF de 80 páginas | 247 (246–341) | 232 (220–245) | 515 (439–570) | 482 (431–519) |
| Mayor tarea larga | 54 (0–58) | 53 (0–66) | 230 (197–258) | 225 (201–259) |
| Cuadros p95 | 18 (17–18) | 18 (17–18) | 18 (18–33) | 18 (18–18) |
| Heap al tercer ciclo, MiB | 18.73 (18.73–18.73) | 18.77 (18.73–18.77) | 19.03 (19.02–19.04) | 19.0 (19.0–19.04) |

**CPU 4× y nueve compresiones** · `nine.log`

| Indicador | Escritorio RC2 | Escritorio RC3 | Móvil RC2 | Móvil RC3 |
| --- | ---: | ---: | ---: | ---: |
| Inicio | 201 (198–232) | 201 (171–209) | 685 (551–693) | 608 (603–671) |
| Biblioteca | 123 (105–128) | 104 (101–136) | 429 (343–481) | 397 (375–459) |
| Pulsación | 33 (33–35) | 33 (33–39) | 117 (96–129) | 115 (98–115) |
| Hilo principal durante la escritura | 39 (36–48) | 37 (37–45) | 212 (187–226) | 203 (192–216) |
| Primera búsqueda | 45 (44–53) | 45 (45–46) | 121 (103–151) | 133 (122–146) |
| Tablero | 805 (804–820) | 807 (804–817) | 538 (507–546) | 522 (505–533) |
| Nueva tarea | 71 (40–73) | 56 (51–74) | 121 (119–145) | 125 (125–151) |
| PDF de 80 páginas | 209 (209–378) | 275 (222–304) | 672 (617–690) | 653 (634–678) |
| Mayor tarea larga | 68 (59–85) | 65 (62–82) | 328 (256–367) | 302 (288–344) |
| Cuadros p95 | 18 (18–19) | 18 (17–18) | 32 (18–33) | 33 (18–35) |
| Heap al tercer ciclo, MiB | 18.74 (18.73–18.75) | 18.77 (18.73–18.8) | 19.06 (19.01–19.17) | 19.02 (18.97–19.07) |

**CPU 8× y seis compresiones** · `eight.log`

| Indicador | Escritorio RC2 | Escritorio RC3 | Móvil RC2 | Móvil RC3 |
| --- | ---: | ---: | ---: | ---: |
| Inicio | 222 (207–305) | 317 (213–360) | 1379 (1053–1565) | 1245 (1025–1809) |
| Biblioteca | 121 (103–178) | 128 (114–134) | 1067 (760–1087) | 817 (763–1051) |
| Pulsación | 40 (34–47) | 40 (38–40) | 180 (179–227) | 146 (129–183) |
| Hilo principal durante la escritura | 45 (42–46) | 47 (45–47) | 429 (393–518) | 360 (280–418) |
| Primera búsqueda | 46 (45–63) | 45 (42–61) | 271 (212–308) | 260 (226–290) |
| Tablero | 808 (368–813) | 818 (812–824) | 811 (809–1119) | 864 (666–927) |
| Nueva tarea | 52 (43–115) | 68 (61–74) | 215 (206–321) | 216 (175–239) |
| PDF de 80 páginas | 344 (224–881) | 350 (274–379) | 1124 (959–1330) | 1031 (974–1222) |
| Mayor tarea larga | 81 (71–85) | 84 (74–85) | 797 (579–827) | 619 (572–777) |
| Cuadros p95 | 19 (18–19) | 18 (18–19) | 50 (35–50) | 49 (34–50) |
| Heap al tercer ciclo, MiB | 18.73 (18.73–18.75) | 18.75 (18.73–18.79) | 18.97 (18.93–18.97) | 18.96 (18.95–18.98) |


## Reproducción

Desde la raíz con dependencias y navegadores instalados, definir `RC2` como la ruta absoluta al ZIP web anterior ya descomprimido. Para las pruebas bajo presión definir `PRUEBAS` con la ruta absoluta al directorio de evidencias descomprimido. El escenario de nueve compresiones requiere al menos diez procesadores lógicos disponibles. Ejecutar las series por separado, sin otras pruebas simultáneas.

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
BARDO_SMOKE_CYCLES=5 node apps/desktop/scripts/smoke-title-bar.cjs
cd activity-app
export BARDO_TEST_CHROME=1
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only --workers=4 \
  --project=mobile-narrow --project=mobile-standard --project=laptop --project=chrome-desktop --project=webkit-mobile
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only --workers=1 --project=firefox-desktop
./node_modules/.bin/playwright test --config playwright.release.config.js --forbid-only \
  --project=iphone-webkit --grep 'cinco áreas|el Hub lleva|gesto de cambiar'
BARDO_RC_PORT=4188 node "${PRUEBAS:?Definir PRUEBAS}/audio-stress.cjs"
export BARDO_KEY_BUDGET_MS=150
BARDO_LOAD_WORKERS=6 node scripts/measure-release.mjs "${RC2:?Definir RC2}" "$BARDO_RC_DIR"
BARDO_LOAD_WORKERS=9 node scripts/measure-release.mjs "$RC2" "$BARDO_RC_DIR"
BARDO_LOAD_WORKERS=6 BARDO_MOBILE_CPU_RATE=8 node scripts/measure-release.mjs "$RC2" "$BARDO_RC_DIR"
```
