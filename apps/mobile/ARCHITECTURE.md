# Bardo para iPhone — arquitectura

App de React Native (Expo SDK 58) que replica Bardo Web dentro de un iPhone. Comparte la lógica pura de `activity-app/src`, habla con el mismo Worker y conserva la identidad visual de la web: paleta «tinta, papel y punto», Lexend en títulos, Inter en el cuerpo, íconos lucide y los mismos radios. **El tema por defecto es oscuro.**

## Stack y versiones

| Pieza | Versión | Uso |
| --- | --- | --- |
| Expo SDK | `expo ~58.1.2` | CNG (`ios/` se genera), dev client |
| React Native / React | `0.88.2` / `19.3.0` | Nueva arquitectura, React Compiler activo (`app.json → experiments.reactCompiler`) |
| expo-router | `~58.0.35` | Rutas por archivos en `app/`, `NativeTabs` (`expo-router/native-tabs`), typed routes |
| Reanimated / Worklets | `4.7.1` / `0.13.0` | Todo el movimiento en el hilo de UI |
| Gesture Handler | `~3.3.0` | Gestos |
| Uniwind + Tailwind | `1.14.1` + `4.3.3` | `className` en componentes RN, tokens en `src/global.css` |
| @expo/ui (SwiftUI) | `~58.1.1` | Botones, menús, controles segmentados, hojas, DatePicker y Popover |
| sonner-native | `0.28.0` | Toaster |
| lucide-react-native + react-native-svg | `^1.90` / `15.16` | Íconos de la web e íconos animados |
| expo-audio / react-native-audio-api | ~58.0.12 / 1.0.2 | Grabación, reproducción y edición de audio |
| react-native-webview | 14.0.1 | Componentes DOM de Expo para Plate y las importaciones |
| platejs | `^53.5` | Editor (equipo editor) |
| expo-sqlite / expo-secure-store / expo-file-system | SDK 58 | `localStorage`, kv, Llavero, archivos |
| TypeScript / Jest | `~5.9.3` / `jest-expo ~58.0.16` | `npm run typecheck`, `npm test` |

iOS mínimo: **26.0**. Bundle id `app.bardo.mobile`, nombre `Bardo`, esquema `bardo://`.

## Carpetas

```
apps/mobile/
  app/                         Rutas (expo-router). Solo pantallas delgadas.
    _layout.tsx                Raíz: polyfill localStorage → shim import.meta.env → global.css,
                               tema, SessionProvider, Toaster, Stack raíz.
    index.tsx                  Arranque: sesión → bienvenida → último canal o selector.
    (auth)/sign-in.tsx         «Continuar con Discord» (OAuth 2.1 + PKCE).
    (auth)/welcome.tsx         Bienvenida en 3 pasos (una vez por persona).
    (auth)/servers/            Mis servidores → canales del servidor.
    (channel)/_layout.tsx      Canal abierto (sin canal → selector; sin acceso → error).
    (channel)/(tabs)/          NativeTabs: home, docs, meetings, tasks, voice (cada una con su Stack).
    (channel)/settings.tsx     Ajustes.
    (modals)/                  Hojas con ruta (el grupo se presenta como formSheet nativo).
    (dev)/kitchen-sink.tsx     Kit de UI (solo desarrollo).
  modules/bardo-activity/      Módulo Swift de ActivityKit y extensión de WidgetKit.
  plugins/                     Alta del target de la extensión al generar el proyecto iOS.
  src/
    core/                      Sesión OAuth, API de la app, canal, channelFetch, adaptador de fetch.
    demo/                      Backend simulado (modo demo) — un archivo por módulo.
    features/<módulo>/         Pantallas y lógica de cada módulo.
    shell/                     Sesión (provider), cabecera, arranque, errores, abrir/dejar canal.
    storage/                   kv (expo-sqlite) y archivos (expo-file-system).
    theme/                     palette.ts, tokens.ts, motion-tokens.ts, motion.ts, theme.tsx.
    ui/                        Kit de UI (misma API que activity-app/src/components/ui).
    lib/                       cn(), toast.
    global.css                 Tokens de Uniwind (claro y oscuro).
  tests/                       Jest: `tests/<módulo>/*.spec.ts` (nunca `.test.ts`: el `node --test` de la raíz las tomaría).
```

## Integración del 14 de diciembre de 2026

El canal de Discord es el límite de los datos compartidos. Al abrirlo, `channelStore` establece el ámbito de almacenamiento antes de notificar a React. El Stack cambia de clave al cambiar de servidor, canal o cuenta. La biblioteca de voz es local y se vincula a la cuenta, también desde Mis servidores.

- **Inicio y Tareas** comparten el motor optimista de la web. Inicio consulta cambios cada 30 segundos con foco y Tareas cada 4 segundos. La acción «Nueva tarea» solicita el alta rápida. Las reuniones de Inicio usan la misma conversión de estados que el historial.
- **Documentos** usa la biblioteca nativa, el lector nativo y Plate en un componente DOM de Expo. El borrador y la última lectura alimentan «Para retomar». La cola conserva cambios pendientes y el editor registra la espera de sincronización antes de compartir. Las conversiones que necesitan DOMParser se ejecutan en WKWebView. El lector analiza el contenido en Hermes. El importador de Word y PDF usa mammoth, unpdf, turndown y turndown-plugin-gfm en una vista DOM invisible.
- **Reuniones** comparte los selectores de participantes y responsables con el shell. La agenda y el acta tienen un identificador estable. Si el contenido cambió se pide confirmación antes del PATCH con baseUpdatedAt. «Revisar acuerdos» permite crear tareas con origen estable, solicitar un MD al responsable o descartar. Los envíos de la demo se simulan.
- **Calendario** consulta las reuniones del canal por intervalo con `from` y `until`, independientemente de las páginas de Lista. El mes incluye semanas completas desde el lunes. Semana y Día muestran las horas del día elegido. El modelo compartido calcula cruces, disponibilidad del canal y archivos iCalendar. Al reprogramar se envía `reschedule` con `baseUpdatedAt` y se conserva la zona original. La agenda siempre se abre por identificador para leer el detalle completo.
- **Voz** usa expo-audio y react-native-audio-api. Los plugins configuran el permiso de micrófono y el audio en segundo plano. Hay un solo grabador sobre las pestañas. La hoja de voz del selector de servidores tiene su propio punto de montaje cuando no hay un canal abierto. El editor acepta grabar, elegir o pegar una referencia bardo-voice. La referencia no sube el audio al Worker.
- **Compartir** usa la hoja de iOS para documentos, reuniones y tareas. El enlace compartido es web. Abrir directamente un enlace HTTPS en la app requiere configurar Associated Domains, el equipo de firma y AASA en el dominio final.

### Enlaces y rutas

Los enlaces externos pasan por +native-intent.ts, el arranque, la sesión de cuenta y la apertura autorizada del canal. Se admiten bardo://open?guild=200&channel=300&document=doc-plan-q1 y bardo:///?guild=200&channel=300&document=doc-plan-q1. Los valores del parámetro document incluyen home, docs, voice, planner, kanban, planner-session:ses-semanal, kanban-card:card-17, edit:doc-plan-q1 y new-doc:Título. El callback OAuth se reserva para la autenticación. El arranque interpreta launchDenied y comprueba documentos archivados o eliminados.

Las rutas internas son /docs, /docs/[docId], /docs/[docId]/edit, /docs/new/edit, /meetings/[id], /meetings/[id]/recap y /tasks/[cardId]. El detalle de tarea se presenta en una hoja del Stack de Tareas. Las hojas generales /about y /voice-library viven en (modals). Los diálogos sin ruta usan el kit compartido.

### Puente del editor en iOS

El editor y el importador usan `react-native-webview` con `useExpoDOMWebView: false`. El adaptador por defecto de Expo podía enviar eventos a una vista ya desmontada al entrar al canal. El editor codifica el JSON inicial antes de pasarlo al WebView para preservar saltos de línea y caracteres de Markdown. Mantiene el indicador de carga hasta `onReady` y delega los márgenes a iOS.

El editor separa la copia de respaldo local a los 250 ms del autoguardado a los 1500 ms. «Listo» pide una instantánea y vuelve al lector. Si no hay cambios, no se reescribe el documento. Si la vista no responde, se mantiene abierto el editor. El lector se actualiza con la versión del almacén de documentos.

### Integración con iOS

El encabezado de las cinco pestañas muestra la marca y el servidor activo. El avatar abre el menú de cuenta. `WorkspaceProvider` presenta el directorio de servidores y canales desde la raíz del canal. El botón de la barra solo solicita su apertura. Cambiar la clave del proveedor al entrar en otro canal descarta la búsqueda y el árbol anterior. Se conserva el historial de cada pestaña con NativeTabs y Stack.

`ToolbarButton` usa Button de SwiftUI, símbolos del sistema y nombres accesibles. Los controles de búsqueda tienen un alto mínimo de 44 puntos y dejan que iOS alinee el texto. El tablero comparte una línea para filtros y alta rápida. El avatar ofrece Ajustes personales, del espacio y del servidor. Los tres usan un selector segmentado nativo. Los permisos determinan qué campos se pueden modificar.

«SheetDialog» y los formularios de «Dialog» usan BottomSheet de SwiftUI. iOS decide la curva, el gesto y la transición. El fondo nativo usa el color de la hoja hasta el borde inferior. En cada hoja, usar SheetScrollView o pasar useSheetListSize a la lista virtualizada. Se suman el título, los campos fijos y el contenido desplazable. La primera altura tiene un máximo del 72 % y se puede ampliar. Las búsquedas mantienen la altura sin filtrar para que no salte el teclado. Las operaciones bloqueantes usan dismissible={false}. AlertDialog conserva Alert de iOS para las confirmaciones simples.

Las rutas de cuenta y de tareas usan formSheet del Stack sin radio explícito. useRouteSheetHeight ajusta el primer nivel al contenido, con un máximo del 88 %. ToolbarButton y ToolbarMenu comparten el marco circular nativo de 44 pt. En las filas, IconButton y MenuIcon reservan el mismo círculo de 44 pt. Los tamaños heredados de Button solo varían el espacio horizontal. Los botones con texto miden al menos 44 pt de alto. MenuIcon deja la interacción y el nombre accesible al menú nativo.

FilterMenu representa Proyectos, Todas, la columna de la tarea y el bloque de texto con Menu de SwiftUI. Sus etiquetas usan Lexend y el mismo alto de la barra. En pantallas estrechas, el proyecto pasa a un símbolo con el nombre accesible completo. Los selectores segmentados de Documentos y Reuniones conservan las dimensiones propias de iOS.

ListItem comparte tipografía, fecha, separadores y áreas de acción entre Inicio, Documentos, Reuniones, Voz y Espacios privados. El menú de acciones se mantiene fuera del botón que abre la fila. ListSkeleton reserva el mismo espacio durante la carga. La cabecera nativa separa el contenido desplazable de la barra de estado.

Durante las lecturas se muestran esqueletos del contenido. En el lector y Plate la versión del almacén se pasa explícitamente a `readSnapshot` para invalidar la primera lectura con React Compiler.

### Actividad de grabación

`voice-session.ts` comunica los cambios de estado al módulo local `BardoActivity`. Las actualizaciones se serializan. ActivityKit mantiene el cronómetro a partir de la fecha de inicio y del tiempo efectivo. Se congela al pausar y se cierra al finalizar. Al arrancar se cierran actividades huérfanas. Solo se envían tiempos y estado, sin audio, texto ni identificadores del canal. La grabación puede continuar si las actividades están deshabilitadas.

El proyecto generado incluye `BardoRecording` (`app.bardo.mobile.recording`), una extensión SwiftUI de WidgetKit para Dynamic Island y pantalla bloqueada. Comparte `RecordingAttributes.swift` con el módulo de Expo. Al regenerar iOS, ejecutar desde `apps/mobile`:

```sh
npx expo prebuild --platform ios --no-install
(cd ios && LANG=en_US.UTF-8 pod install)
```

El plugin de Expo añade la integración a Podfile y CocoaPods configura la extensión sin duplicarla. No se edita el proyecto generado a mano. Una instalación física requiere firmar tanto la app como la extensión con sus perfiles correspondientes. No se requieren notificaciones push para esta actividad local.

### Alcance verificado

- Una compilación de desarrollo para `bardo-rn-foundation`, iOS 27.0, y Metro en modo demo. Recorrido por cuenta demo, servidores, canal, Inicio, Docs, lector, editor, Reuniones, Tareas y Voz. Desde Inicio se retomó la lectura. El enlace `bardo://open?guild=200&channel=300&document=edit%3Adoc-plan-q1` abrió Plate. «Listo» devolvió al lector conservando la autoría al salir sin cambios. Atrás abrió la biblioteca.
- TypeScript sin errores. Jest pasó 187 pruebas en 26 suites y la API móvil pasó 3 pruebas en la raíz. El lint terminó sin errores y con 33 advertencias de formato de tipos y directivas sin uso. La compilación registró 7 advertencias. Los logs y las capturas locales están en `~/bardo-rn-work/logs` y `~/bardo-rn-work/shots`. El recorrido de referencia se llama `cierre`. El log de Metro también contiene los errores anteriores a las correcciones.
- En la revisión visual se usó un iPhone 15 Pro simulado con iOS 27.0. Se inspeccionaron acceso, bienvenida, selector, las cinco pestañas, lectura y edición, agenda, ficha de tarea, ajustes de voz y los tres ámbitos de Ajustes. ActivityKit mostró la onda y el cronómetro en Dynamic Island con tiempo simulado. No se abrió el micrófono en esta prueba. La demostración visual no acredita una grabación real con el teléfono bloqueado.
- La demo no acredita OAuth con Discord, permisos y presencia en una llamada, servicios de IA, mensajes reales, sincronización remota, conflictos sin conexión, importación de Office o grabación de audio en segundo plano. No se aplicó la migración remota ni se desplegó el Worker. No se comprobó una versión de distribución ni la paridad gesto por gesto en un iPhone físico.
- Diferencias frente a la web. La barra de pestañas sigue visible en el editor y la ficha de tarea usa la transición de la hoja nativa. La captura de audio se limita al micrófono. Faltan la descarga combinada o ZIP de los bloques de reunión, guardarlos como notas de voz y la URL de la App Store. La lista de participantes en vivo depende de que el servidor aporte los datos de presencia.

## Dueños por equipo (OWNERSHIP)

Cada equipo trabaja solo dentro de lo suyo. Lo compartido (`src/core`, `src/ui`, `src/theme`, `src/shell`, `app/_layout.tsx`, `app.json`, `package.json`, `metro.config.js`, `babel.config.js`) pertenece a **shell/fundación**: pide los cambios, no los hagas en tu rama.

| Equipo | Rutas | Código | Demo | Pruebas |
| --- | --- | --- | --- | --- |
| **shell** | `app/_layout.tsx`, `app/index.tsx`, `app/(auth)/**`, `app/(channel)/_layout.tsx`, `app/(channel)/(tabs)/_layout.tsx`, `app/(channel)/(tabs)/home/**`, `app/(channel)/settings.tsx`, `app/(modals)/_layout.tsx`, `app/(dev)/**` | `src/shell/`, `src/features/home/`, `src/features/settings/`, `src/core/`, `src/ui/`, `src/theme/` | `src/demo/router.ts`, `seed.ts`, `app.ts`, `settings.ts`, `index.ts` | `tests/core/`, `tests/demo/`, `tests/theme/`, `tests/shared/`, `tests/shell/` |
| **docs** | `app/(channel)/(tabs)/docs/**` (biblioteca, archivados, compartir) | `src/features/docs/` | `src/demo/docs.ts` | `tests/docs/` |
| **editor** | `app/(channel)/(tabs)/docs/[docId]/**` (lector y editor) | `src/features/editor/` | `src/demo/editor.ts` y `src/demo/docs.ts` | `tests/editor/` |
| **kanban** | `app/(channel)/(tabs)/tasks/**` | `src/features/kanban/` | `src/demo/kanban.ts` | `tests/kanban/` |
| **planner** | `app/(channel)/(tabs)/meetings/**` | `src/features/planner/` | `src/demo/planner.ts` | `tests/planner/` |
| **voice** | `app/(channel)/(tabs)/voice/**` | `src/features/voice/` | `src/demo/voice.ts` | `tests/voice/` |

Hojas con ruta de un módulo: `app/(modals)/<módulo>-<nombre>.tsx` (avisa a shell para registrarla en `app/(modals)/_layout.tsx` si necesita opciones propias).

## Reglas de dependencias

- **Los equipos NO agregan dependencias nativas** (nada que necesite `pod install` o un plugin en `app.json`). El binario lo construye shell; una dependencia nativa nueva obliga a recompilar a todos. Si la necesitas, pídela a shell con la razón.
- Dependencias JS puras: solo con acuerdo de shell y con `npx expo install` (versiones compatibles con el SDK).
- No cambies `src/global.css`, `src/theme/*` ni `src/ui/*` desde un módulo: si falta una variante, pídela.
- El código compartido con la web se importa con `@bardo/shared/<ruta>` (p. ej. `@bardo/shared/home-model.js`). Solo módulos puros: nada de DOM, `document`, CSS ni componentes web. Si un módulo puro lee `window.__BARDO_*`, `src/core/runtime-globals.ts` ya los define.
- Nunca guardes tokens en `localStorage` ni en `kv`: el refresh token vive en el Llavero (`expo-secure-store`), el access token solo en memoria.
- Ningún `fetch` directo al Worker desde un módulo: usa `channelFetch` / `channelJson`.

## API para los equipos

```ts
import { channelFetch, channelJson, channelStore, useChannelState, ApiError, OfflineError, bardoEvents, isDemoMode } from '@/core';
```

- `channelFetch(path, init)` → `Response`. Pone origen, `Authorization: Bearer <token del canal>`, `Accept: application/json` y serializa `body` objeto a JSON. 401 → renueva el token del canal una vez y repite. 429/503/sin red → reintenta (2 veces por defecto) **solo** si la petición es idempotente (GET/HEAD/OPTIONS/PUT/DELETE, `idempotent: true` o `Idempotency-Key`), esperando `Retry-After` o `retryAfterMs` y si no, backoff exponencial con jitter. Un POST/PATCH nunca se repite a ciegas. Opciones: `retry` (número o `false`), `idempotent`, `timeoutMs` (15 s).
- `channelJson<T>(path, init)` → `T` o lanza `ApiError { status, code, message, body }` (forma del Worker `{error, message, ...}`). Sin red: `OfflineError` (status 0, mensaje en español).
- Acceso al canal: `(channel)/_layout.tsx` monta `useChannelAccessWatch()` (HEAD `/api/discord/channel-context` cada 60 s y al volver al frente, como la web); un 401/403 muestra el error del canal.
- `channelStore.onLeave(fn)` → limpia el estado de tu módulo al cambiar de canal (no hay recarga como en la web). También existe el evento `bardo-channel-leave`.
- `useChannelState(channelStore)` → `{ session: {guildId, channelId, user, …}, context: {guildName, channelName, members, roles, timeZone…}, accessLost }`.
- Código web que llama `fetch('/api/docs…')` funciona tal cual: `src/core/fetch-adapter.ts` envía `/api/docs`, `/api/documents`, `/api/planner`, `/api/discord`, `/api/kanban` y `/api/settings` por `channelFetch`.
- Almacenamiento: `kv` y `scopedKey(base, {guildId, channelId, userId})` de `@/storage/kv`; archivos con `writeBytes/readBytes/listFiles(area)` de `@/storage/files` (áreas `voice`, `exports`, `imports`, `planner`, `cache`). `localStorage` existe (polyfill de expo-sqlite) para código compartido.
- Avisos: `toast(msg)`, `toast.success`, `toast.error`, `subscribeToast` (mismos nombres que `activity-app/src/lib/toast.js`).

### Kit de UI (`@/ui`)

Mismas variantes y tamaños que la web:

- `Button` (`variant`: default, outline, secondary, ghost, destructive, link; `size`: default, xs, sm, lg, icon, icon-xs, icon-sm, icon-lg; `loading`, `haptic`), `IconButton` (`label` = nombre accesible + tooltip con pulsación larga), `ButtonGroup`.
- `Input`, `Textarea` (`invalid`), `InputGroup` + `InputGroupAddon` / `InputGroupInput` / `InputGroupButton`, `Field` + `FieldLabel` / `FieldDescription` / `FieldError` / `FieldContent` / `FieldGroup`.
- `Badge`, `Avatar` (expo-image, iniciales si no hay imagen; tamaños xxs–xl), `AvatarGroup`, `Card*`, `Empty*`, `Separator`, `Kbd`, `Skeleton`, `ShimmerText`.
- `Switch`, `Checkbox` (`'indeterminate'`), `Toggle`, `ToggleGroup` (única con indicador deslizante o múltiple), `SegmentIndicator`, `Tabs` / `TabsList` / `TabsTrigger` / `TabsContent`, `ScrollArea`, `Tooltip`.
- `Dialog` y `AlertDialog` con contenido personalizado o confirmación del sistema según el caso; `SheetDialog` (hoja nativa sin ruta); `sheetScreenOptions()` + `SheetScreen` para hojas con ruta.
- Nativos (SwiftUI vía @expo/ui): `DropdownMenu` y `ContextMenu` (ítems como datos, íconos SF Symbols), `Select` (menú, segmentado, rueda), `Popover`, `Calendar`, `TimePicker`. `Command` es una lista con búsqueda (sin tildes) en RN.
- `Text` / `Heading` (`variant`, `tone`, `weight`), `Icon` (`<Icon as={FileText} />`, hereda color y tamaño del control), `PressableScale`, `WorkspaceMark`, `RenglonVacio`, `DiscordMark`, `Toaster`.
- `@/ui/animated-icons`: `HomeIcon`, `FileTextIcon`, `CalendarDaysIcon`, `Columns3Icon`, `MicIcon`, `UploadIcon`, `CircleCheckIcon` (`play` o ref `startAnimation()`), más `DrawPath` / `IconSvg` / `useIconProgress` para portar otros.

### Modo demo

La compilación de muestra usa BardoDemo-v2.sqlite para preferencias y borradores, y un registro propio en el Llavero. Al reabrir se restaura la sesión simulada. Las colecciones del servidor vuelven a su estado inicial en memoria. El selector calcula totales a partir de cada canal. Si el arranque de la demo supera 12 segundos, ofrece reiniciarla. Las notas de voz locales se conservan.

`EXPO_PUBLIC_BARDO_DEMO=1` (o, en desarrollo, mantener pulsado el símbolo en el inicio de sesión) activa un backend en memoria con las mismas rutas y formas que el Worker. Cada módulo registra sus rutas en `src/demo/<módulo>.ts`:

```ts
import { route, ok, fail } from './router';
import { demoChannelFor, unauthorized } from './app';

route('PATCH', '/api/kanban/cards/:id', request => {
  if (!demoChannelFor(request)) return unauthorized();
  // request.params.id, request.query, request.body (ya parseado)
  return ok({ card: { /* … */ } });
});
```

El backend de demostración registra los módulos y la guía del editor desde src/demo/index.ts. Las escrituras del Worker simulado viven en memoria. Al reiniciar Metro o recargar JavaScript pueden perderse los datos de prueba. Los archivos de voz y la caché local se guardan aparte.

## Navegación

- Raíz `Stack`: `index` (arranque), `(auth)`, `(channel)`, `(modals)` (hoja nativa), `(dev)`.
- `(channel)/(tabs)`: `NativeTabs` con **Inicio, Docs, Reuniones, Tareas, Voz** (etiquetas cortas de la web móvil; nombres accesibles completos en los títulos de pantalla: Documentos, Notas de voz). Cada pestaña tiene su propio `Stack`: agrega tus pantallas hijas en `app/(channel)/(tabs)/<pestaña>/`.
- Cabecera persistente: `channelHeaderOptions(título)` pone el símbolo y el nombre del servidor (directorio de servidores y canales) a la izquierda y el avatar (menú de cuenta y tema) a la derecha.
- Enlaces: `router.push('/settings')`, `router.navigate('/tasks')`, `bardo://kitchen-sink`.

## Cómo correr

```bash
cd apps/mobile
npm install
# Solo si aún no existe ios/
LANG=en_US.UTF-8 npm run prebuild
# Si cambian dependencias nativas con ios/ ya generado
(cd ios && LANG=en_US.UTF-8 pod install)
npm run start:demo

# En otra terminal, dentro de apps/mobile, con el simulador de integración
LANG=en_US.UTF-8 CI=1 npx expo run:ios --device 6BD1B3AC-30CE-4AE6-8807-BCF86BB4124F --no-bundler
npm run typecheck && npm test && npm run lint
(cd ../.. && node --test test/app-api-mobile.test.js)
npm run uniwind:types                    # regenera src/uniwind-types.d.ts si cambias global.css
```

Parches nativos: `patches/` se aplica con `patch-package` en `postinstall`. `react-native-screens+4.31.0.patch` comprueba `-[UINavigationItem setNavigationBarMinimization:]` antes de usarlo: el runtime iOS 27.0 (24A5355p) del simulador no lo trae y la app se cerraba al mostrar la primera cabecera nativa. Si subes `react-native-screens`, revisa si el parche sigue haciendo falta.

Variables: `EXPO_PUBLIC_BARDO_ORIGIN` (por defecto producción `https://bardo-discord.bardo-discord.workers.dev`; acepta https o http de loopback), `EXPO_PUBLIC_BARDO_DEMO=1`, `EXPO_PUBLIC_BARDO_DEMO_LATENCY` (ms, 180 por defecto).

Servidor: el cliente OAuth `bardo_mobile` (redirect `bardo://oauth/callback`, primera parte) se crea con `migrations/0025_mobile_app.sql`; `/api/app/version` devuelve `minMobileVersion` / `latestMobileVersion` (`MOBILE_MIN_VERSION`, `MOBILE_LATEST_VERSION`).

## Movimiento

Tokens de la web en `src/theme/motion-tokens.ts` y `src/theme/motion.ts`:

- Duraciones 40 / 80 / 150 / 250 / 350 / 400 / 500 ms (`duration.stagger … verySlow`).
- Curvas: `easing.smoothOut` = `cubic-bezier(0.22, 1, 0.36, 1)` (casi todo), `easing.bounce` = `cubic-bezier(0.34, 1.36, 0.64, 1)` (indicadores, checks).
- Distancias 4/6/8/12/30, escalas 0.96–0.99, `dialogFrom` 0.985, `menuFrom` 0.95.
- Keyframes listas: `routeEnter`, `libraryContentEnter`, `tabSwap`, `dialogEnter/Exit`, `sheetEnter/Exit`, `menuEnter/Exit`, `tooltipEnter/Exit`, `toastEnter`, `bootScreenEnter`…; `useMotion()` devuelve la versión reducida.

Reglas (skill animate-expo):

1. Todo en el hilo de UI (Reanimated). Nada de `Animated` de RN ni `setState` por fotograma.
2. **Reducir movimiento es obligatorio**: usa `useReducedMotion()` / `useMotion()`; los presets ya llevan `ReduceMotion.System`. Con movimiento reducido: fundidos, sin desplazamientos ni escalas.
3. **Hover → presionado**: el `hover:` de la web es `active:` (Uniwind) o `PressableScale` (escala 0.97 en el hilo de UI).
4. Anima `transform` y `opacity`; evita animar tamaño o layout. Nunca `scale(0)`.
5. Cambios de pestaña sin deslizar (fundido + 4 px). Resortes solo cuando un dedo arrastra o suelta.

## Cómo portar un componente de la web

1. Busca el componente en `activity-app/src` y separa lógica pura de vista. La lógica pura se importa con `@bardo/shared/…`; si está mezclada con el DOM, extrae una función pura **en la web** (PR aparte) antes de duplicarla.
2. Arma la vista con `@/ui` y `className` de Uniwind usando los mismos tokens: `bg-input/50` → `bg-input-50`, `bg-primary/80` → `bg-primary-80`, `font-medium` → familia `font-sans-medium` (o `<Text weight="medium">`), `hover:` → `active:`.
3. Colores para Reanimated, SVG o componentes nativos: `useTokens()` (nunca hex sueltos).
4. Datos: `channelJson` / `channelFetch`; estado del canal con `useChannelState`; limpia con `channelStore.onLeave`.
5. Menús, selects y fechas: usa los nativos de `@/ui` (DropdownMenu, Select, Calendar). Íconos de menú = SF Symbols equivalentes al lucide de la web.
6. Accesibilidad: `accessibilityRole`, `accessibilityLabel` con la acción («Editar reunión»), estados (`selected`, `checked`, `disabled`, `busy`), áreas táctiles ≥ 44 pt (`hitSlop`), Dynamic Type (no fijes alturas de texto; el kit limita `maxFontSizeMultiplier` solo en controles compactos).
7. Copia de textos: la misma de la web, en español.
8. Agrega el modo demo del módulo y pruebas en `tests/<módulo>/`.

## Paridad con la candidata web RC3 · 14 de diciembre de 2026

Referencia local de main sobre 6430261, incluidos sus cambios sin commit. El worktree móvil mantiene sus propias extensiones OAuth y de iOS.

- Espacios privados se abre desde la cuenta o los servidores. La pila raíz conserva la pestaña y el canal al volver. La ruta /private admite space, doc e invite. Los enlaces bardo://private?space=ID&doc=ID y bardo://open?private=1#invite=TOKEN pasan por +native-intent y validación antes de iniciar sesión. Pegar una invitación web exige el origen configurado y confirmación explícita.
- El directorio y el espacio abierto vuelven a consultar el acceso al recuperar el foco y cada 30 segundos en primer plano. Un 401, 403 o 404 retira el contenido. Ante errores transitorios se mantiene la vista con la opción de reintentar. Cada operación sigue sujeta a los permisos del servidor.
- src/features/private utiliza gateFetch en /api/app/private-spaces con el token de cuenta. El servidor valida los roles y la versión baseUpdatedAt. El espacio Personal usa los documentos de la misma cuenta. El editor privado es Markdown con guardado explícito. Las notas de voz siguen en el dispositivo. La demo permite aceptar una vez el token de 64 letras a para simular lectura.
- El Worker de este árbol incluye el manejador privado compartido y migrations/0024_private_spaces.sql. El despliegue y la aplicación remota quedan fuera de la integración local. La app muestra un aviso si el servidor carece de la ruta. No hay sustitución por datos demo.
- Inicio da prioridad a la reunión en curso o próxima, agrupa la creación en un menú SwiftUI y monta las vistas previas de dos notas al entrar en pantalla. SearchField unifica las búsquedas de Docs, Reuniones y Voz.
- Reuniones consulta cada 20 segundos en listado estable y cada 4 en agenda o sesión activa o pausada. AppState suspende el temporizador en segundo plano. El tablero filtra bajo demanda y monta 12 tarjetas por columna más las recientes. Las posiciones de arrastre se resuelven contra el orden completo.
- Plate agrupa 32 bloques, normaliza texto localmente y sincroniza la selección DOM al iniciar composición. La importación PDF utiliza el normalizador compartido. El audio nativo conserva archivos por cuenta, serializa la recuperación por cuenta y comparte una cola de decodificación con caché de hasta 64 ondas, invalidada al guardar o eliminar audio.

## Interfaz de iPhone y referencia web móvil

La referencia visual de las bibliotecas es activity-app/src/styles.source.css de main, junto con Home.jsx, App.jsx y las vistas de cada módulo. La navegación mantiene el selector de servidor, el perfil, NativeTabs y las hojas de iOS. En el tablero se conservan los filtros y el botón + en una sola línea.

- ModuleTitle usa Lexend con el punto de Bardo integrado en el texto. En Voz se usa un tamaño menor para compartir el ancho con tres controles de 44 pt. En anchos pequeños y con letra ampliada se separan en filas.
- src/ui/library.tsx reúne LibraryPanel, SectionHeading, SectionLink, GroupHeading y FeatureRow. Los paneles usan radio de 22 pt, margen interior de 16 pt y mezclas de color de la web en libraryColors. Las marcas de sección son vectores bicolor. Se mantienen Lucide en controles de React Native y SF Symbols en SwiftUI.
- ListItem comparte la fila de 56 pt mínimos, texto secundario, fecha a la derecha y separadores. Los menús de fila tienen su propia acción accesible. Las acciones de sección pasan a la línea siguiente cuando no caben.
- Inicio usa la reunión en curso o próxima como destacada. En su ausencia se destaca el borrador o la lectura pendiente. Los datos dependen del canal, la cuenta y los borradores locales. Las notas de voz se cargan al llegar a la sección. La carga de Inicio y Voz reproduce la geometría de los paneles.
- El lector hereda tipografía e interlineado de cada bloque en sus fragmentos de texto para coincidir con el editor. El editor sigue siendo Plate dentro de la vista DOM.

## Consistencia de controles de iPhone

- Button, IconButton y ToolbarButton usan una altura mínima de 44 pt. El botón circular ocupa 44 × 44 pt, con símbolo de 19 pt. En un botón con texto se usan 18 pt para el símbolo, 15 pt para la etiqueta y 8 pt de separación. Los tamaños de botón con texto ajustan el relleno horizontal. Los cheurones accesorios y los iconos informativos respetan su propia jerarquía.
- Input y SearchField usan Inter de 17 pt. Las búsquedas comparten lupa y borrado de iOS. Textarea tiene un mínimo de 96 pt. TitleInput conserva la jerarquía de título de Lexend y crece con el contenido. FieldTrigger unifica los campos que abren selectores de personas, proyectos, fechas o zonas horarias. Los controles segmentados, interruptores y calendarios mantienen la representación de SwiftUI.
- En agenda, la duración y el menú del bloque ocupan su propia fila. Las acciones de mover y eliminar un tema o descanso están en el menú de ese elemento. En audio, la selección de velocidad es la misma en los dos reproductores. LibraryPanel conserva montada la nota mientras se edita un extracto.
- tests/theme/controls.spec.ts revisa las pantallas y el shell mediante el árbol de sintaxis de TypeScript. Detecta TextInput fuera del kit, tamaños de icono locales dentro de Button e IconButton y cambios locales del tamaño de etiqueta mediante textClassName. La inspección visual de los estados, el contenido dinámico y las superficies nativas sigue siendo necesaria.

### Arranque, acceso y desplazamiento en iOS

- El storyboard inicial solo pinta el fondo según la apariencia de iOS. El plugin with-launch-motion copia los dos JSON al catálogo nativo y añade al AppDelegate la entrada y la onda en la vista de espera de Expo. Al montar RN, launchHandoff lee el instante inicial del proceso desde Settings para retomar la misma fase. BardoLaunchTheme conserva la preferencia de la app para el siguiente arranque. Tras cambiar el Lottie o la plantilla Swift hay que regenerar iOS. LaunchBoundary mantiene el navegador debajo del Lottie y lo libera una sola vez por arranque. La sesión y la navegación se resuelven en paralelo. La primera pestaña enfocada, el selector de servidores o ErrorShell indican con useLaunchReady cuándo hay contenido o una salida de error. Para acceso, bienvenida y otras rutas se espera a la primera actualización de la interfaz. Las recargas posteriores usan los esqueletos de cada módulo.
- El Lottie de assets/motion/bardo-{dark,light}.json usa los contornos originales, 104 pt y 60 fps. Sus marcadores son entrada, espera y revelado. La exportación de 3,8 s reproduce dos ciclos de muestra. En la app, Reanimated dirige el progreso en el hilo de UI. Tras 550 ms repite la onda de 1 s solo si falta la pantalla inicial, termina el gesto en curso y pasa al zoom de 600 ms con aceleración y desaceleración cúbicas. El fondo de relleno par-impar deja un hueco transparente centrado en el punto para mostrar la ruta real. No contiene capturas, videos ni solicitudes de red.
- Al desvanecerse el punto, el contenido real pasa del 105,5 % al 100 % con el mismo reloj. launchSource centra el lienzo y calcula el radio final según la diagonal disponible. Con Reducir movimiento o un fallo de Lottie se muestra la marca estática hasta que haya contenido. tests/theme/launch-motion.spec.ts comprueba los tiempos, el bucle y la cobertura en teléfono y tableta. Para actualizar la animación, conservar las capas de cámara y apertura, y mantener coordinados los marcadores y launch-motion.ts.
- El acceso y la bienvenida reutilizan WorkspaceMark. La hoja de autorización sigue en manos de iOS y Discord. Los tres pasos permiten elegir tema y repasar los gestos antes de abrir un canal.
- Select usa Picker de SwiftUI con tamaño grande en un contenedor de 48 pt para el estilo segmentado. LibraryFilters deja 16 pt entre controles y 20 pt antes de los resultados en las bibliotecas.
- Las cabeceras con desplazamiento usan el efecto de borde automático del sistema. El tablero mantiene fija su barra. ScrollFades lee recorrido, área visible y tamaño del contenido en el hilo de UI para los dos ejes de Kanban. FadingScrollView comparte ese tratamiento en hojas, herramientas del editor y tablas del lector. No superponer estos bordes al efecto nativo de una barra de navegación.
