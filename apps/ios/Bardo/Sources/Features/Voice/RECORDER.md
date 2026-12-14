# Motor de grabación de Bardo (`AudioRecorderEngine`)

Motor reutilizable para capturar audio del micrófono en iOS. Lo usan las notas
de voz (`VoiceRecorder`), la prueba de sonido (`SoundTest`) y el reemplazo de
tramos del editor (`VoiceReplacementSheet`). Reuniones puede usarlo igual para
grabar localmente una reunión.

Archivo: `Features/Voice/Recording/AudioRecorderEngine.swift`.

## Qué hace

- `AVAudioEngine` con un tap en la entrada. Mide el nivel desde que se abre el
  micrófono (el «Preparar audio» de la web) y, al grabar, escribe PCM 16 bits
  en un CAF (`CAFStreamWriter`) que sobrevive a un cierre inesperado: el
  encabezado declara tamaño de datos desconocido y se sincroniza cada segundo.
- Mono (mezcla de los canales de entrada) a la frecuencia de la ruta. Si la
  ruta cambia de frecuencia a mitad de grabación (AirPods), convierte a la
  frecuencia inicial para que el archivo siga siendo uno solo.
- Aplica `VoiceSoundSettings`: entrada preferida por UID (`deviceId`), nivel de
  entrada (`inputGain`), y procesamiento de voz del sistema (eco y ruido →
  `setVoiceProcessingEnabled`; volumen automático → AGC).
- Pausa y reanuda sin cortar el archivo; el tiempo no cuenta las pausas.
- Sigue con la pantalla bloqueada (`UIBackgroundModes: audio`).
- Avisa de llamadas (`.interrupted`, `.interruptionEnded`) y de micrófonos que
  se desconectan (`.inputLost(nombre)`), y rearma el motor si cambia la
  configuración de audio.
- Exclusión mutua: `AudioCaptureCoordinator.shared` deja un solo motor abierto
  a la vez en toda la app. Abrir otro lanza `VoiceCaptureError.captureInUse`.

## API

```swift
@Observable @MainActor
final class AudioRecorderEngine {
    enum Phase { case idle, opening, monitoring, recording, paused }
    enum Event { case interrupted, interruptionEnded, inputLost(String) }

    // Estado observable
    var phase: Phase
    var signal: VoiceSignal        // dBFS, pico, nivel 0–1, estado («Nivel adecuado»…)
    var levels: [Float]            // últimos 72 niveles para una onda en vivo
    var elapsed: TimeInterval      // grabado, sin pausas
    var inputName: String          // «Micrófono del iPhone», «AirPods Pro»
    var sampleRate: Double
    var channelCount: Int
    var appliedProcessing: [String]
    var storageFailing: Bool       // el disco falló: conviene compartir el audio
    var maxPeak: Double            // desde resetPeaks()
    var loudestDb: Double
    var onEvent: ((Event) -> Void)?

    func open(settings: VoiceSoundSettings) async throws   // permiso + sesión + medidor
    func startRecording(to cafURL: URL) throws
    func pause()
    func resume() throws
    func finish() -> RecordedTake?   // cierra el archivo y suelta el micrófono
    func rollOver(to cafURL: URL) throws -> RecordedTake  // cierra la toma y sigue en otro archivo
    func close()                     // suelta el micrófono sin grabar (medidor)
    func resetPeaks()
    static func label(for port: AVAudioSessionPortDescription?) -> String
}

struct RecordedTake { let url: URL; let frames: Int64; let sampleRate: Double; let storageFailed: Bool; var durationMs: Double }
```

Errores (`VoiceCaptureError`, con texto en español listo para mostrar):
`permissionDenied` (ofrece abrir Ajustes con `opensSettings`), `noInput`,
`busy`, `captureInUse`, `failed`.

## Uso típico

```swift
let engine = AudioRecorderEngine()
engine.onEvent = { event in /* pausa por llamada, entrada perdida… */ }
try await engine.open(settings: VoiceSoundSettingsStore.read(userID: userID))
// Mostrar engine.signal en SoundMeterView mientras se prepara.
try engine.startRecording(to: folder.appending(path: "\(id).caf"))
// …
engine.pause(); try engine.resume()
let take = engine.finish()
engine.close()
if let take {
    let durationMs = try await VoiceAudioIO.encodeRecording(take.url, to: m4aURL, bitRate: 128_000)
}
```

## Un audio por tema (Reuniones)

`rollOver(to:)` cierra la toma en curso y sigue grabando en otro CAF sin
soltar el micrófono, sin cortar el medidor ni la actividad en vivo. Si la
grabación estaba en pausa, sigue en pausa. `elapsed` vuelve a cero con cada
archivo (la duración total es la suma de las tomas).

```swift
try await engine.open(settings: settings)
try engine.startRecording(to: folder.appending(path: "\(meetingID)-tema-1.caf"))
// … al pasar al tema 2:
let first = try engine.rollOver(to: folder.appending(path: "\(meetingID)-tema-2.caf"))
Task { _ = try await VoiceAudioIO.encodeRecording(first.url, to: m4a1, bitRate: 128_000) }
// … al terminar:
let last = engine.finish()
```

Para llevar una de esas tomas a la biblioteca personal («Guardar en notas de
voz» de la web): `VoiceLibrary.saveMeetingRecording(recordingID:name:audioFrom:durationMs:)`,
que usa el id `meeting-<recordingId>` y no duplica si ya existe.

## Recuperar grabaciones interrumpidas

Si la app se cierra mientras graba, el CAF queda con los datos escritos hasta el
último segundo. `CAFStreamWriter.info(of:)` lo lee aunque no se haya cerrado
(deduce los frames del tamaño del archivo) y `VoiceAudioIO.encodeRecording`
lo convierte a M4A. `InterruptedTakes.find(in:excluding:)` lista los CAF con
audio de una carpeta (sin la toma activa), con su duración. `VoiceLibrary.recoverInterrupted` lo hace con los
marcadores `inprogress/<id>.json` de las notas de voz; Reuniones puede seguir
el mismo patrón con su propia carpeta.

## Piezas relacionadas

- `VoiceAudioIO`: decodificar a `AudioClip`, codificar a M4A (AAC), duración,
  onda (`peaks`).
- `VoiceTimeline`: edición en memoria (portada de `audio-timeline.js` y
  `audio-excerpt.js`).
- `SoundMeterView`, `LiveLevelsView`: medidor y onda en vivo.
- `RecordingActivityController`: actividad en vivo de la grabación.
