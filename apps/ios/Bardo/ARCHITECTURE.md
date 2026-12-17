# Arquitectura de Bardo para iOS

App 100 % SwiftUI (iOS 26, Swift 6, aislamiento por defecto en `MainActor`). El proyecto se genera con XcodeGen desde `project.yml`; `Bardo.xcodeproj` y `Config/*-Info.plist` son generados y no se versionan (ver `.gitignore`).

Regla principal: **un dueño por archivo**. Cada equipo trabaja en sus archivos; lo compartido (Core) cambia poco y por acuerdo.

## Mapa de carpetas

```
Sources/
  App/                 Entrada (@main), raíz y entorno global            → Core
  Core/
    Config/            BardoConfig (origen, OAuth, esquema de enlaces)     → Core
    Session/           SessionStore (OAuth + /api/app), Llavero, PKCE, recientes → Core
    Network/           ChannelConnection (transporte), BardoError, BardoHTTP,
                       RetryPolicy, Connectivity, JSONValue, MultipartFormData → Core
    API/               AccountAPI y ChannelAPI (composición)               → Core
                       DocsAPI / KanbanAPI / PlannerAPI / ShellAPI          → su equipo
    Models/            Shared (Core), Docs, Kanban, Planner, Voice          → su equipo
    Demo/              DemoStore + DemoAccount + Seeds/ (Core)
                       DemoDocs / DemoKanban / DemoPlanner / DemoVoice / DemoShell → su equipo
    Support/           BardoDates, LoadState, PreviewSupport                → Core
    UI/                Brand (Lexend, marca), Skeleton, NameField, Toast     → Core
  Features/
    Space/             ChannelSpace, ChannelSpaceView, ChannelRouter (solo reparte),
                       ChannelSwitcher, ShellRoute                          → Shell
    Home/ Channels/ SignIn/                                                 → Shell
    Docs/              Vistas, editor, DocsStore, DocsRoute, DocsIntegration → Documentos
    Tasks/             Vistas, TasksStore, TasksRoute, TasksIntegration     → Tareas
    Meetings/          Vistas, MeetingsStore, MeetingsRoute                 → Reuniones
    Voice/             VoiceLibrary, vistas, VoiceRoute, VoiceEmbedView, VoiceNotePicker → Voz
  Shared/LiveActivities/  MeetingActivityAttributes → Reuniones; RecordingActivityAttributes → Voz
                          (se compilan en las apps y en las extensiones)
  Widgets/             BardoWidgetsBundle (Core), MeetingLiveActivityWidget (Reuniones),
                       RecordingLiveActivityWidget (Voz). Solo en las extensiones.
Tests/                 BardoTests y NetworkTests (Core), EditorMarkdownTests (Documentos),
                       VoiceTests (Voz). Cada equipo suma su propio archivo de pruebas.
```

## Equipos

| Equipo | Archivos |
| --- | --- |
| Core | `App/`, `Core/` salvo los archivos de dominio, `ChannelAPI.swift`, `DemoStore.swift`, `DemoAccount.swift`, `Demo/Seeds/`, `project.yml`, `BardoWidgetsBundle.swift` |
| Shell | `Features/Space`, `Home`, `Channels`, `SignIn`, `ShellAPI.swift`, `DemoShell.swift` |
| Documentos | `Features/Docs`, `DocsAPI.swift`, `Models/Docs.swift`, `DemoDocs.swift` |
| Tareas | `Features/Tasks`, `KanbanAPI.swift`, `Models/Kanban.swift`, `DemoKanban.swift` |
| Reuniones | `Features/Meetings`, `PlannerAPI.swift`, `Models/Planner.swift`, `DemoPlanner.swift`, `MeetingActivityAttributes.swift`, `MeetingLiveActivityWidget.swift` |
| Voz | `Features/Voice`, `Models/Voice.swift`, `DemoVoice.swift`, `RecordingActivityAttributes.swift`, `RecordingLiveActivityWidget.swift` |

Las semillas de la demo (`Demo/Seeds/`) mezclan módulos por canal y son de Core. Para datos de ejemplo nuevos, cada equipo los agrega en su `Demo<Módulo>.swift` (por ejemplo, en el `init` de su clase de estado).

## Red

- `ChannelConnection` (token del canal, 24 h, en memoria) solo tiene el transporte. Ayudas internas para los módulos: `get(path, query:)`, `send(method, path, query:, body:)`, `sendForData(method, path, query:, body:, accept:) -> (Data, HTTPURLResponse)` (exportaciones, audio), `getData`, `sendRaw(…, body:, contentType:)` y `sendMultipart(…, form:)`.
- 401: se pide un token nuevo una vez. `RetryPolicy`: 1 s, 2 s, 4 s… (tope 30 s, 3 intentos), con azar; solo sin conexión, 429, 503 y 5xx, respetando `retryAfter`. Nunca 400/401/403/404/409/413/422. Un POST solo repite 429 y 503 (podría duplicar un alta), y lo mismo un PATCH con `baseUpdatedAt` (repetir uno que sí llegó da un 409 falso; ver `updateDocument`); se puede pasar `retry:` explícito.
- `BardoError.server(status:code:message:detail:)` trae `retryAfter` (cabecera Retry-After o `retryAfterMs`) y el JSON completo (`payload`, `payloadValue(_:)`). En un 409: `currentDocument`, `currentCard`, `currentMeeting`.
- `Connectivity.shared` (`NWPathMonitor`, también en el entorno): `isOnline`, `isExpensive`, `isConstrained`.

## Cómo agregar un endpoint

1. **Protocolo**: en `Core/API/<Módulo>API.swift`, agrega el método al protocolo y su versión real en el `extension ChannelConnection: <Módulo>API` del mismo archivo, usando `get`/`send`/`sendForData`.
2. **Modelos**: en `Core/Models/<Módulo>.swift` (nombres de campos iguales al JSON del Worker).
3. **Demo**: en `Core/Demo/Demo<Módulo>.swift`, implementa el método en `extension DemoChannelAPI: <Módulo>API` con `DemoStore.latency(…)` y el estado de tu clase `Demo<Módulo>State`. Si falta, BardoDemo no compila.
4. **Store**: expón el dato en tu store (`DocsStore`, `TasksStore`, `MeetingsStore`…). Un store nuevo de canal se declara en tu carpeta y se suma con una línea `let` en `ChannelSpace` (más su `attach`/`reload` y `channelSpaceEnvironment`): ese es el único cambio en Shell/Core.

Las notas de voz no son del servidor: viven en el dispositivo y por cuenta (`VoiceLibrary` + `VoiceNoteStorage`; real: `DeviceVoiceNoteStorage`, demo: `DemoVoiceNoteStorage`).

## Rutas

`ChannelDestination` solo reparte: `.docs(DocsRoute)`, `.tasks(TasksRoute)`, `.meetings(MeetingsRoute)`, `.voice(VoiceRoute)`, `.shell(ShellRoute)`. Cada `<Módulo>Route.swift` tiene su enum, su `destination` (`@ViewBuilder`) y sus atajos: `.document(id)`, `.newDocument(personal:)`, `.task(id)`, `.meeting(id)`, `.voiceNote(id)`. Para una pantalla nueva, agrega un caso a tu ruta; `ChannelRouter.swift` no cambia. Todas las pestañas registran `.channelDestinations()`.

## Enlaces, Handoff y acciones del sistema

Un solo camino: `RootView` recibe `.onOpenURL` y las actividades (`NSUserActivityTypeBrowsingWeb`, `app.bardo.view`, Spotlight). Un archivo (`url.isFileURL`) va a `VoiceLibrary.importOpenedFile`; todo lo demás pasa por `DeepLink.route(from:)` → `SignedInRoot.handle` → `ChannelRouter.open(_:destination:)`, y `ChannelSpaceView` lo resuelve con el servidor y llama `router.apply`. Notificaciones, Atajos y accesos rápidos usan `AppRouteInbox`. Destinos: `?document=<id>` (lector), `edit:<id>` (editor), `new-doc[:título]`, `planner-session:<id>`, `kanban-card:<id>`. Las acciones (`router.requestedAction`) las atiende su dueño: `.newTask` el tablero, `.recordVoiceNote` `voiceRecorderHost`. Los detalles publican Handoff con `.bardoHandoff(...)`.

## Avisos y confirmaciones

- **Avisos breves (toasts)**: uno solo, `Core/UI/Toast.swift`. Cada ventana tiene un `ToastCenter` en el entorno (lo crea `RootView`); los stores de canal lo reciben con `ChannelSpace.attachToasts` (`docs.showToast`, `tasks.notify`, `meetings.show`, `session.notify`) y las notas de voz con `VoiceLibrary.post`. Van en cola (nunca dos a la vez), con estilo `.info/.success/.warning/.error/.progress` (vibración según el significado), una acción opcional («Deshacer», «Ver») y `tag` para quitarlos. Se muestran con `.toastHost()`: `.window` en la raíz, `.container` en cada pestaña, `.screen` en una pantalla con barra inferior propia (antes de esa barra) y `.modal` en cada hoja; dibuja solo el más alto.
- **Confirmaciones**: `.confirmationDialog` anclado al botón que la abre cuando se puede, o `.alert` con el verbo en el botón («Eliminar», «Archivar») y `role: .destructive`/`.cancel`. Una sola confirmación por acción.
- **Errores**: en su lugar (`ContentUnavailableView` con «Reintentar» en pantallas, texto al pie en formularios), un aviso si no bloquea y una alerta solo si bloquea. Nunca una alerta para un éxito.

## Puntos de integración entre equipos

- `VoiceEmbedView(noteID:label:)`: cómo se ve una línea `[Nombre](bardo-voice:id)` en el lector (MarkdownView ya la usa) y luego en el editor. Lee `VoiceLibrary`; si la nota no está: «No disponible en esta cuenta o dispositivo».
- `VoiceNotePicker(onPick:)`: hoja que devuelve un `VoiceNoteReference` (`id`, `name`, `markdown` con el mismo escape que la web).
- `DocsStore.createDocument(title:markdown:personal:)` (`DocsIntegration.swift`): para que otros módulos creen documentos (actas de Reuniones).
- `TasksStore.createCards(_:)` (`TasksIntegration.swift`): alta de varias tareas (hoy una por una; TODO: `/api/kanban/cards/bulk`).
- Actividades en vivo: `MeetingActivityAttributes` y `RecordingActivityAttributes` (app + extensión).

## Capacidades (project.yml)

Ambas apps: micrófono y reconocimiento de voz (textos en español), `UIBackgroundModes: [audio]`, `NSSupportsLiveActivities`, `BGTaskSchedulerPermittedIdentifiers` y esquema de enlaces (`bardo-ios` en la app real, `bardo-ios-demo` en la demo; ver `BardoConfig.appURLScheme`). Extensiones `BardoWidgets` (`app.bardo.ios.widgets`) y `BardoDemoWidgets` (`app.bardo.ios.demo.widgets`), con `Sources/Widgets` excluido de las apps. Las claves `INFOPLIST_KEY_*` se combinan con las de `info:`.

## Compilar y probar

```sh
cd apps/ios/Bardo
xcodegen generate
xcodebuild build -project Bardo.xcodeproj -scheme BardoDemo -destination 'platform=iOS Simulator,name=iPhone 17'
xcodebuild build -project Bardo.xcodeproj -scheme Bardo -destination 'platform=iOS Simulator,name=iPhone 17'
xcodebuild test  -project Bardo.xcodeproj -scheme Bardo -destination 'platform=iOS Simulator,name=iPhone 17'
```

Después de un merge, vuelve a correr `xcodegen generate` (el proyecto no se versiona).
