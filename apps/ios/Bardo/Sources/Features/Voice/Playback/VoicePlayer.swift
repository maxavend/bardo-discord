import AVFoundation
import MediaPlayer
import Observation
import UIKit

/// Un solo reproductor para toda la app: el detalle de la nota, las notas
/// dentro de documentos y la revisión de una grabación. Al empezar otra nota,
/// la anterior se detiene. Se controla también desde la pantalla bloqueada,
/// el Centro de control y los AirPods (Now Playing).
@Observable
final class VoicePlayer {
    /// Nota (o toma) cargada.
    private(set) var itemID: String?
    private(set) var title = ""
    private(set) var isPlaying = false
    private(set) var currentTime: TimeInterval = 0
    private(set) var duration: TimeInterval = 0
    private(set) var rate: Double = 1
    private(set) var isMuted = false
    /// «Este formato no se puede reproducir aquí…» u otro problema al reproducir.
    private(set) var failure: String?

    @ObservationIgnored private var player: AVPlayer?
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var endObserver: NSObjectProtocol?
    @ObservationIgnored private var routeObserver: NSObjectProtocol?
    @ObservationIgnored private var remoteConfigured = false
    @ObservationIgnored private var loadTask: Task<Void, Never>?

    static let unplayable = "Este formato no se puede reproducir aquí. Puedes descargarlo desde las opciones de la nota."

    init() {}

    func isCurrent(_ id: String) -> Bool { itemID == id }

    var progress: Double { duration > 0 ? min(max(currentTime / duration, 0), 1) : 0 }

    // MARK: Cargar

    /// Prepara el audio sin reproducirlo. Si ya está cargado, no hace nada.
    func load(id: String, url: URL, title: String, knownDuration: TimeInterval) {
        guard itemID != id else { return }
        stop()
        itemID = id
        self.title = title
        duration = knownDuration
        currentTime = 0
        failure = nil
        let item = AVPlayerItem(url: url)
        item.audioTimePitchAlgorithm = .timeDomain
        let player = AVPlayer(playerItem: item)
        player.isMuted = isMuted
        self.player = player
        observe(player, item: item)
        loadTask = Task { [weak self] in
            let asset = item.asset
            do {
                let playable = try await asset.load(.isPlayable)
                let seconds = try await asset.load(.duration).seconds
                guard let self, self.itemID == id else { return }
                if !playable {
                    self.failure = Self.unplayable
                } else if seconds.isFinite, seconds > 0 {
                    self.duration = seconds
                }
            } catch {
                guard let self, self.itemID == id else { return }
                self.failure = Self.unplayable
            }
        }
    }

    /// Carga y reproduce.
    func play(id: String, url: URL, title: String, knownDuration: TimeInterval) {
        load(id: id, url: url, title: title, knownDuration: knownDuration)
        play()
    }

    // MARK: Transporte

    func play() {
        guard let player, failure == nil else { return }
        // Con el micrófono abierto (grabación o medidor) no se toca la sesión:
        // cambiarla cortaría la captura.
        if !AudioCaptureCoordinator.shared.isBusy {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        }
        try? AVAudioSession.sharedInstance().setActive(true)
        if duration > 0, currentTime >= duration - 0.05 { seek(to: 0) }
        player.playImmediately(atRate: Float(rate))
        isPlaying = true
        configureRemoteCommands()
        updateNowPlaying()
    }

    func pause() {
        player?.pause()
        isPlaying = false
        updateNowPlaying()
    }

    func toggle() {
        isPlaying ? pause() : play()
    }

    func seek(to seconds: TimeInterval) {
        let limit = duration > 0 ? duration : seconds
        let target = min(max(seconds, 0), limit)
        currentTime = target
        player?.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        updateNowPlaying()
    }

    func skip(by seconds: TimeInterval) {
        seek(to: currentTime + seconds)
    }

    func setRate(_ value: Double) {
        rate = value
        if isPlaying { player?.rate = Float(value) }
        updateNowPlaying()
    }

    func toggleMute() {
        isMuted.toggle()
        player?.isMuted = isMuted
    }

    /// Detiene y suelta el audio (al borrar la nota o cerrar sesión).
    func stop() {
        loadTask?.cancel()
        loadTask = nil
        player?.pause()
        if let timeObserver { player?.removeTimeObserver(timeObserver) }
        timeObserver = nil
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = nil
        player = nil
        itemID = nil
        isPlaying = false
        currentTime = 0
        failure = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    /// Si se borra la nota que suena.
    func stopIfCurrent(_ id: String) {
        if itemID == id { stop() }
    }

    // MARK: Observación

    private func observe(_ player: AVPlayer, item: AVPlayerItem) {
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.1, preferredTimescale: 600), queue: .main) { [weak self] time in
            let seconds = time.seconds
            MainActor.assumeIsolated {
                guard let self, seconds.isFinite else { return }
                self.currentTime = seconds
                if self.isPlaying, let player = self.player, player.timeControlStatus == .paused, player.rate == 0, seconds < self.duration - 0.1 {
                    // Pausa del sistema (llamada, otra app).
                    self.isPlaying = false
                    self.updateNowPlaying()
                }
            }
        }
        endObserver = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.isPlaying = false
                self.currentTime = self.duration
                self.updateNowPlaying()
            }
        }
        if routeObserver == nil {
            routeObserver = NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
                let raw = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue ?? 0
                MainActor.assumeIsolated {
                    // Se desconectaron los AirPods: se pausa, como en el resto del sistema.
                    if AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable { self?.pause() }
                }
            }
        }
        Task { [weak self] in
            for await status in item.publisher(for: \.status).values {
                guard let self, self.player?.currentItem === item else { return }
                if status == .failed {
                    self.failure = Self.unplayable
                    self.isPlaying = false
                }
            }
        }
    }

    // MARK: Now Playing

    private func updateNowPlaying() {
        guard itemID != nil else { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: "Bardo · Notas de voz",
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: currentTime,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? rate : 0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: rate,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
        ]
        MPNowPlayingInfoCenter.default().playbackState = isPlaying ? .playing : .paused
    }

    private func configureRemoteCommands() {
        guard !remoteConfigured else { return }
        remoteConfigured = true
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.play() }
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.pause() }
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.toggle() }
            return .success
        }
        center.skipBackwardCommand.preferredIntervals = [5]
        center.skipForwardCommand.preferredIntervals = [5]
        center.skipBackwardCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.skip(by: -5) }
            return .success
        }
        center.skipForwardCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.skip(by: 5) }
            return .success
        }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            let position = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime ?? 0
            Task { @MainActor in self?.seek(to: position) }
            return .success
        }
        center.changePlaybackRateCommand.supportedPlaybackRates = VoiceFormat.librarySpeeds.map { NSNumber(value: $0) }
        center.changePlaybackRateCommand.addTarget { [weak self] event in
            let value = Double((event as? MPChangePlaybackRateCommandEvent)?.playbackRate ?? 1)
            Task { @MainActor in self?.setRate(value) }
            return .success
        }
    }
}
