import Foundation

/// Reglas puras del editor de audio, portadas de ExcerptEditor.jsx: nombres
/// por defecto, cuándo se guarda una copia y no un extracto, el reloj de la
/// selección y el zoom inicial. Viven aparte para probarlas sin audio.
nonisolated enum VoiceEditorRules {
    /// `Extracto de ${note.name}`.slice(0, 120)
    static func excerptName(of noteName: String) -> String {
        String("Extracto de \(noteName)".prefix(120))
    }

    /// `Edición de ${note.name}`.slice(0, 120)
    static func editedName(of noteName: String) -> String {
        String("Edición de \(noteName)".prefix(120))
    }

    /// `markEdited` y `restore`: si la persona no cambió el nombre por defecto,
    /// pasa de «Extracto de…» a «Edición de…» al editar (y vuelve al deshacer).
    /// Un nombre propio no se toca.
    static func name(_ current: String, noteName: String, edited: Bool) -> String {
        let excerpt = excerptName(of: noteName)
        let edition = editedName(of: noteName)
        if edited, current == excerpt { return edition }
        if !edited, current == edition { return excerpt }
        return current
    }

    /// `saveAsCopy`: con ediciones (o la nota entera sin silencios) se guarda
    /// una copia completa, sin `excerptOf`.
    static func savesCopy(edited: Bool, skipSilence: Bool, partial: Bool) -> Bool {
        edited || (skipSilence && !partial)
    }

    /// «Guardando…», «Guardar copia» o «Guardar extracto».
    static func saveTitle(saving: Bool, copy: Bool) -> String {
        if saving { return "Guardando…" }
        return copy ? "Guardar copia" : "Guardar extracto"
    }

    /// `partial`: la selección es válida y deja algo fuera.
    static func isPartial(_ clip: AudioClip, start: Double, end: Double) -> Bool {
        guard VoiceTimeline.isValidSelection(clip, start: start, end: end) else { return false }
        let range = VoiceTimeline.timelineRange(clip, start: start, end: end)
        return range.start > 0 || range.end < clip.length
    }

    /// Reloj junto a «Escuchar selección»: lo transcurrido mientras suena; si
    /// no, lo que dura la selección (lo audible con «Omitir silencios»).
    static func clock(selectedSeconds: Double, previewElapsed: Double?) -> String {
        if let previewElapsed {
            return VoiceFormat.excerptClock(tenths: Int((max(0, previewElapsed) * 10).rounded(.down)))
        }
        if selectedSeconds < 0.1 { return "< 0:00,1" }
        return VoiceFormat.excerptClock(tenths: Int((selectedSeconds * 10).rounded(.toNearestOrAwayFromZero)))
    }

    /// Notas de más de 30 s abren con zoom ×2.
    static func initialZoom(duration: Double) -> Double {
        duration > 30 ? 2 : 1
    }

    static let zoomRange: ClosedRange<Double> = 1...8

    /// Selección desde una manija: el inicio queda al menos 1 ms antes del fin.
    static func clampedStart(_ value: Double, end: Double) -> Double {
        max(0, min(value, end - 0.001))
    }

    /// El fin queda al menos 1 ms después del inicio y dentro de la nota.
    static func clampedEnd(_ value: Double, start: Double, duration: Double) -> Double {
        min(duration, max(value, start + 0.001))
    }

    /// Punto de partida de «Escuchar selección»: el cursor si cae dentro.
    static func previewStart(cursor: Double?, start: Double, end: Double) -> Double {
        if let cursor, cursor >= start, cursor < end { return cursor }
        return start
    }

    /// Fracción de la ventana visible en la vista general (0 a 1 - 1/zoom).
    static func viewportOffset(scrollFraction: Double, zoom: Double) -> Double {
        guard zoom > 1 else { return 0 }
        return min(max(scrollFraction, 0), 1) * (1 - 1 / zoom)
    }
}
