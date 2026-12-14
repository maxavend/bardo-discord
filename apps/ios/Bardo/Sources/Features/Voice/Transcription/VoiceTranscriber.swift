import AVFoundation
import Foundation
import Speech

enum VoiceTranscriptionError: LocalizedError, Equatable {
    case notAuthorized
    case unsupportedLanguage
    case nothingRecognized
    case failed

    var errorDescription: String? {
        switch self {
        case .notAuthorized: "Bardo no tiene permiso para transcribir. Actívalo en Ajustes › Bardo › Reconocimiento de voz."
        case .unsupportedLanguage: "Este iPhone no puede transcribir en español todavía."
        case .nothingRecognized: "No se reconocieron palabras en esta nota."
        case .failed: "No pudimos transcribir la nota. Vuelve a intentarlo."
        }
    }
}

/// Transcripción en el dispositivo (la web no transcribe): SpeechAnalyzer con
/// SpeechTranscriber en iOS 26, que descarga el modelo de español si falta;
/// si no está disponible, el reconocedor clásico de Speech.
nonisolated enum VoiceTranscriber {
    /// Etapas para mostrar en la interfaz.
    enum Stage: Sendable {
        case preparingModel
        case transcribing
    }

    /// Se puede transcribir sin pedir permisos ahora (tras guardar una grabación).
    static var canTranscribeSilently: Bool {
        SFSpeechRecognizer.authorizationStatus() == .authorized
    }

    static let preferredLocales = [Locale(identifier: "es-CL"), Locale(identifier: "es-419"), Locale(identifier: "es-MX"), Locale(identifier: "es-ES"), Locale(identifier: "es-US")]

    @concurrent
    static func transcribe(_ url: URL, progress: @escaping @Sendable (Stage) -> Void) async throws -> String {
        if SpeechTranscriber.isAvailable, let locale = await analyzerLocale() {
            do {
                return try await transcribeWithAnalyzer(url, locale: locale, progress: progress)
            } catch is CancellationError {
                throw CancellationError()
            } catch let error as VoiceTranscriptionError where error == .nothingRecognized {
                throw error
            } catch {
                // Si el analizador falla (modelo no disponible), se prueba el clásico.
            }
        }
        return try await transcribeWithRecognizer(url, progress: progress)
    }

    private static func analyzerLocale() async -> Locale? {
        for locale in preferredLocales {
            if let supported = await SpeechTranscriber.supportedLocale(equivalentTo: locale) { return supported }
        }
        return nil
    }

    private static func transcribeWithAnalyzer(_ url: URL, locale: Locale, progress: @escaping @Sendable (Stage) -> Void) async throws -> String {
        let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
            progress(.preparingModel)
            try await request.downloadAndInstall()
        }
        progress(.transcribing)
        let file = try AVAudioFile(forReading: url)
        let collector = Task {
            var text = ""
            for try await result in transcriber.results where result.isFinal {
                text += String(result.text.characters)
            }
            return text
        }
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        if let end = try await analyzer.analyzeSequence(from: file) {
            try await analyzer.finalizeAndFinish(through: end)
        } else {
            await analyzer.cancelAndFinishNow()
        }
        let text = try await collector.value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw VoiceTranscriptionError.nothingRecognized }
        return text
    }

    private static func transcribeWithRecognizer(_ url: URL, progress: @escaping @Sendable (Stage) -> Void) async throws -> String {
        let status = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
        }
        guard status == .authorized else { throw VoiceTranscriptionError.notAuthorized }
        guard let recognizer = preferredLocales.lazy.compactMap({ SFSpeechRecognizer(locale: $0) }).first(where: \.isAvailable) else {
            throw VoiceTranscriptionError.unsupportedLanguage
        }
        progress(.transcribing)
        let request = SFSpeechURLRecognitionRequest(url: url)
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        let box = RecognitionBox()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<String, Error>) in
                box.task = recognizer.recognitionTask(with: request) { result, error in
                    if let result, result.isFinal {
                        let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
                        box.finish(continuation, text.isEmpty ? .failure(VoiceTranscriptionError.nothingRecognized) : .success(text))
                    } else if error != nil {
                        box.finish(continuation, .failure(VoiceTranscriptionError.failed))
                    }
                }
            }
        } onCancel: {
            box.cancel()
        }
    }
}

/// Garantiza que la continuación se use una sola vez.
nonisolated private final class RecognitionBox: @unchecked Sendable {
    private let lock = NSLock()
    private var done = false
    var task: SFSpeechRecognitionTask?

    func finish(_ continuation: CheckedContinuation<String, Error>, _ result: Result<String, Error>) {
        let first = lock.withLock { () -> Bool in
            defer { done = true }
            return !done
        }
        if first { continuation.resume(with: result) }
    }

    func cancel() {
        task?.cancel()
    }
}
