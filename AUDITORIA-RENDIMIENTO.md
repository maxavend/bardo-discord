# Bardo · Auditoría de rendimiento

11 de diciembre de 2026

**Prioridad alta en el editor, la búsqueda y el tablero con muchos datos.** El perfil de CPU localizó lecturas de geometría durante la escritura y extracción masiva de texto en la primera búsqueda. El scroll móvil muestra cuadros largos incluso con aceleración Metal activa. La comparación con y sin vidrio apunta primero a revisar el redimensionamiento de la barra y el trabajo de las listas.

## Qué se midió

- Build local de producción de Bardo y de la web pública, servido con gzip. Se abrieron Inicio, Documentos, editor, Reuniones, Tareas, Notas de voz y Espacios privados.
- Mac con Apple M5, 10 núcleos y 16 GiB de RAM. Escritorio a 1280 × 800. Móvil simulado a 390 × 844, CPU a 4× de ralentización y, para carga inicial, 5 Mbps de descarga y 100 ms de latencia.
- Tres cargas con contexto nuevo por pantalla y perfil. Para las interacciones se usó la demo y un conjunto sintético con 200 documentos y 300 tarjetas adicionales, incluido un documento de 378 párrafos. Espacios privados usó una sesión simulada y Reuniones usó respuestas remotas controladas en la comprobación del sondeo.
- Se registraron Resource Timing, Event Timing, tareas largas, perfiles de CPU y heap de JavaScript tras recolección forzada. El recorrido de scroll se hizo en Chromium con renderizado por software y en Chrome 158 con Apple Metal activo. Cada recorrido recogió 117 intervalos entre callbacks de animación.

Los umbrales de Google sirven como referencia. El objetivo de LCP es 2,5 s y el de INP es 200 ms, ambos en el percentil 75 de usuarios reales. Las cifras de este informe pertenecen al laboratorio. En la edición se midió la latencia de teclas individuales. [Web Vitals](https://web.dev/articles/vitals)

## Carga inicial

Tiempos en segundos. «UI visible» mide el título de la vista y, para el editor, el campo editable después de dos callbacks de animación. La columna de JavaScript muestra los recursos comprimidos solicitados hasta que se estabilizó la red.

| Vista | UI visible, escritorio | UI visible, móvil | LCP móvil | JavaScript gzip | Recursos móviles |
| --- | ---: | ---: | ---: | ---: | ---: |
| Inicio | 0,31 | 2,26 | 2,24 | 349 KiB | 38 |
| Editor | 0,93 | 2,76 | 2,61 | 529 KiB | 43 |
| Espacios privados | 0,90 | 1,99 | 1,89 | 254 KiB | 22 |
| Web pública | 0,19 | 0,79 | 0,79 | 89 KiB | 16 |

En las cuatro vistas, la mediana de CLS fue 0. El editor y los importadores se descargan bajo demanda. El chunk de PDF pesa 476 KiB gzip y quedó fuera de la carga de Inicio y del editor. La web pública alcanzó un LCP local inferior a un segundo en el perfil móvil.

## Hallazgos por prioridad

### P1 · La barra del editor fuerza trabajo de layout al escribir

- En móvil simulado, la primera pulsación de un documento largo llegó a **472 ms**. El navegador registró una tarea principal de **438 ms**. Dos capturas dirigidas concentraron muestras en la medición de la barra y en Slate DOM.
- El efecto de la barra lee estilos y ancho en cada render. Durante la medición cambia las propiedades flex y transition, lee offsetWidth y restaura los valores. Esto fuerza al navegador a recalcular la geometría durante la pulsación.
- Acotar la medición a cambios de ancho observado, fuentes y grupos visibles. Agrupar lecturas y escrituras. Repetir la primera pulsación y la escritura sostenida en un documento largo, con foco y selección intactos.

Código. [Efecto de medición](activity-app/src/editor/BardoToolbar.jsx#L130) · [Lecturas y escrituras de geometría](activity-app/src/editor/BardoToolbar.jsx#L88)

### P1 · La primera búsqueda construye todo el índice en el hilo principal

- Con **215 documentos visibles**, la primera búsqueda sin coincidencias tomó **863 ms** en el recorrido móvil. En dos capturas dirigidas tomó **770 ms y 1.080 ms**, frente a **143 ms y 159 ms** al consultar de nuevo el índice caliente.
- El perfil localizó la extracción de texto y el procesamiento de HTML de cada documento. El índice se guarda en un WeakMap por objeto, así que la primera consulta y los objetos que se vuelven a hidratar pagan el costo.
- Mantener metadatos e índice por identificador y revisión. Obtener texto al preparar y guardar cada documento y despachar consultas grandes fuera del hilo principal o al servidor, según el origen de los datos. Conservar coincidencias en el cuerpo y búsqueda sin tildes.

Código. [Extracción, caché y filtro](activity-app/src/docs-text.js#L23) · [Cálculo de resultados en Documentos](activity-app/src/App.jsx#L2229)

### P1 · El tablero monta demasiadas tarjetas al crecer

- En móvil simulado, el recorrido de **Nueva tarea** hasta el campo de entrada fue de **0,89 s con 24 tarjetas** y **1,92 s con 324**. Fue una corrida por tamaño, sobre el tablero recién abierto. En la demo, el cambio de ruta a Tareas pasó de **970 ms en el primer acceso** a **478 ms en el siguiente**.
- Cada columna monta también las tarjetas fuera del área visible. Cada elemento participa en el sistema de arrastre. La medición incluye el costo de interactuar mientras se asienta el tablero.
- Montar primero la porción visible o paginar por columna. Probar arrastre táctil, orden y teclado sobre la misma carga alta. Medir por separado la primera entrada y la apertura del formulario con el tablero ya asentado.

Código. [Agrupación y ordenamiento](activity-app/src/kanban/KanbanBoard.jsx#L53) · [Montaje de tarjetas por columna](activity-app/src/kanban/KanbanColumn.jsx#L197)

### P2 · El costo de arranque se concentra en JavaScript compartido y fuentes

- Inicio descargó **1,02 MiB de JavaScript descomprimido** y el editor **1,59 MiB**. El chunk propio del editor aportó **168 KiB gzip**. Inicio y Espacios privados también descargaron **100 KiB de fuentes**. En Inicio se registró una tarea larga de **498 ms** en una de las cargas móviles.
- Los mapas de fuente muestran peso repartido entre React, Motion, Base UI, Radix e iconos. La separación del editor y PDF funciona. El costo que comparten Inicio y Espacios privados ofrece margen para reducir ambos a la vez.
- Usar un presupuesto por ruta. Probar un objetivo inicial de **250 KiB gzip de JavaScript en Inicio**, manteniendo los módulos y accesos. Evaluar subconjuntos de DM Sans y Lexend con español y contenido multilingüe.

Código. [Configuración del build](activity-app/vite.config.js#L39) · [Carga diferida](activity-app/src/route-modules.js#L3) · [Importación de fuentes](activity-app/src/styles.source.css#L5)

### P2 · Reuniones consulta la agenda cuando el usuario está en el listado

- En una sesión remota simulada, Reuniones hizo **seis GET en 9,4 segundos** con el listado abierto y sin seleccionar una reunión. Llegaron en pares, uno para el estado en vivo y otro para la agenda. Con la pestaña visible y estable, el intervalo de cuatro segundos equivale a hasta **30 solicitudes por minuto**.
- El efecto exige una sesión verificada y un identificador, condiciones que también se cumplen en el listado. El código omite el trabajo cuando la pestaña queda oculta.
- Mantener la frecuencia rápida en agenda abierta o reunión en vivo. Actualizar el listado al recuperar el foco o con un intervalo más espaciado.

Código. [Intervalo](activity-app/src/planner/PlannerModule.jsx#L126) · [Efecto de sondeo](activity-app/src/planner/PlannerModule.jsx#L408)

### P2 · Inicio vuelve a decodificar el audio para dibujar ondas

- Dos notas WAV sintéticas de **90 y 180 segundos** produjeron **4,12 MiB de lecturas** y **8,24 MiB de PCM estimado** al entrar sus reproductores en el área visible. Al volver desde Documentos se repitieron las dos decodificaciones, sin iniciar la reproducción. Cada decodificación inicial tardó **51–68 ms** de pared. El PCM estimado indica el tamaño de los datos devueltos por Web Audio.
- El reproductor usa un observador de intersección y revoca la URL del audio al desmontar. La forma de onda se calcula por instancia y deja de estar disponible al salir de Inicio.
- Guardar solo los picos de cada nota en IndexedDB, asociados a su versión. Volver a dibujar desde esos valores y reservar la decodificación para una nota nueva o cambiada.

Código. [Decodificación de la onda](activity-app/src/voice/DocumentVoicePlayer.jsx#L197) · [Carga al entrar en pantalla](activity-app/src/voice/DocumentVoicePlayer.jsx#L259)

### P2 · La compactación del menú coincide con cuadros largos incluso con Metal

- En Chrome con Metal activo, el p95 entre cuadros fue **50 ms** con el menú actual, **50 ms** al quitar el filtro del menú y cabecera, y **33 ms** al anular los cambios animados de tamaño del menú. Las variantes tuvieron tres, tres y dos recorridos, respectivamente. Desactivar el filtro por sí solo no produjo una mejora repetible. La variante de tamaño bajó el p95 y aumentó parte del trabajo de layout.
- La barra anima altura y márgenes de posición mientras cambia el tamaño de la cuadrícula de botones. La prueba usó un recorrido sintético y una CPU ralentizada. La contribución exacta del compositor en teléfonos físicos queda pendiente.
- Conservar el efecto visual y prototipar una compactación que mueva una capa interna mediante transform y opacity. Comparar cuadros largos y latencia en Chrome Android y Safari iOS antes de cambiar el tratamiento del vidrio. [Rendimiento de renderizado](https://web.dev/articles/rendering-performance)

Código. [Geometría y filtros de la barra](activity-app/src/styles.source.css#L1231)

### P3 · El historial de Espacios privados crece sin límite de página

- La lista del espacio trae todos los títulos y fechas con una única consulta. Usa metadatos, así que evita descargar el cuerpo de los documentos. El tamaño del resultado y la cantidad de filas renderizadas crecen con toda la colección.
- Reutilizar paginación por cursor y búsqueda remota conforme crezca el volumen de Espacios privados. Este riesgo surge de la implementación y queda por cuantificar a escala de producción.

Código. [Consulta de documentos del espacio](src/private-spaces-api.js#L102)

## Memoria, GPU y límites de la auditoría

- Tras el primer recorrido por los cinco módulos y después de 30 cambios adicionales, el heap después de GC pasó de **7,76 a 9,53 MiB en escritorio** y de **8,02 a 9,87 MiB en móvil simulado**. El número de nodos al volver a Inicio quedó estable, con **492 en escritorio** y **498 en móvil**. Los listeners cambiaron de 488 a 490 y se mantuvieron en 517, respectivamente. La memoria nativa de audio, rasterizado y GPU requiere métricas aparte.
- Chrome 158 informó **Apple M5 con ANGLE Metal**, driver **macOS 27.3**, composición y rasterización aceleradas y decodificación de video habilitada. Chromium headless usó SwiftShader en la primera pasada. Bardo puede reducir trabajo de CPU y favorecer capas de composición con CSS. Chrome, el sistema operativo y el equipo gobiernan los controladores y la asignación de GPU. [Perfilado de Chrome](https://developer.chrome.com/docs/devtools/performance/overview)
- El detector identificó una transición de altura en Notas de voz. Está circunscrita al panel del reproductor, con ResizeObserver y movimiento reducido respetado. Requiere una caída de cuadros reproducible para subir su prioridad. [Panel de audio](activity-app/src/voice/VoicePanelSize.jsx#L8) · [Transición de altura](activity-app/src/voice/voice-library.css#L78)
- Quedan por medir equipos físicos Android/iOS, sesiones dentro de Discord y Electron, datos de campo y aperturas de PDF grandes. El build y los escenarios del laboratorio se ejecutaron sin errores de JavaScript.

## Revalidación del editor, la búsqueda y Tareas

Se repitieron tres corridas por versión y perfil de Chromium con los mismos datos sintéticos. La comparación usa 215 documentos, uno de ellos de 378 párrafos, y 324 tarjetas. Los tiempos corresponden a la mediana de las corridas. El móvil simulado mide 390 × 844 con CPU ralentizada 4×. Las interacciones se midieron sin limitación de red.

| Interacción | Escritorio, antes → después | Móvil simulado, antes → después |
| --- | ---: | ---: |
| Editor · pulsación más lenta de cada corrida | 96 → 64 ms (−33 %) | 392 → 216 ms (−45 %) |
| Documentos · primera búsqueda sin coincidencias | 137 → 76 ms (−44 %) | 563 → 301 ms (−47 %) |
| Tareas · abrir «Nueva tarea» al entrar al tablero | 412 → 195 ms (−53 %) | 1.415 → 413 ms (−71 %) |

- La barra del editor recalcula sus medidas cuando cambian el ancho disponible, las fuentes o los controles visibles. Una pulsación normal ya puede editar el texto sin activar ese cálculo. [Barra del editor](activity-app/src/editor/BardoToolbar.jsx#L130)
- La búsqueda reutiliza el texto de cuerpos idénticos con una caché acotada. La extracción directa cubre texto y formato simple. El parser sigue a cargo de entidades, atributos y estructuras como tablas y listas. En la carga alta, el tiempo mediano de script de la primera búsqueda bajó de 99 a 24 ms en escritorio y de 376 a 110 ms en móvil. [Índice de búsqueda](activity-app/src/docs-text.js#L115)
- En una corrida adicional con los 200 cuerpos sintéticos diferenciados, la primera búsqueda pasó de 665 a 406 ms en móvil y de 161 a 168 ms en escritorio. El tiempo de script bajó de 444 a 229 ms en móvil y de 120 a 61 ms en escritorio.
- Tareas monta 12 tarjetas por columna al entrar y permite mostrar más por tandas. Una tarjeta nueva o movida al final queda visible sin cargar el resto de la columna. El tablero grande pasó de 324 a 48 tarjetas montadas al inicio. En móvil, el tiempo mediano de script durante la apertura del formulario bajó de 399 a 80 ms. En la demo de 24 tarjetas, ese mismo recorrido tardó 349 ms antes y 344 ms después. [Tablero](activity-app/src/kanban/KanbanBoard.jsx#L20) · [Columna](activity-app/src/kanban/KanbanColumn.jsx#L247)

Pasaron el build de producción, lint, TypeScript, 103 pruebas unitarias y 22 pruebas de navegador. Las pruebas de navegador cubrieron 320, 390 y 1.280 px. La latencia de edición aún supera 200 ms en algunas corridas móviles con el documento largo.
