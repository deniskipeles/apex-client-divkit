import AVFoundation
import LocalAuthentication
import UIKit
import Engine

/// Platform bridges for the device capabilities: haptics, tone playback, keep-awake,
/// supervisor authorization and the clipboard.
///
/// The engine owns the tools; this file only answers "do the thing on this OS". A sink that is
/// absent makes its tool fail closed, so nothing here fakes a vibration, an approval or a tone.
enum DeviceSinks {

    static func install() {
        installHaptics()
        installAudio()
        installKeepAwake()
        installBiometrics()
        installClipboard()
    }

    // MARK: - Haptics

    private static func installHaptics() {
        HapticsTool.sink = { pattern, durationMs, amplitude, timings in
            let style: UIImpactFeedbackGenerator.FeedbackStyle
            switch pattern.lowercased() {
            case "click", "tick", "selection": style = .light
            case "double_click", "success": style = .medium
            case "heavy", "error", "warning": style = .heavy
            default: style = .medium
            }
            switch pattern.lowercased() {
            case "stop", "cancel":
                return true
            case "success":
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                return true
            case "warning":
                UINotificationFeedbackGenerator().notificationOccurred(.warning)
                return true
            case "error":
                UINotificationFeedbackGenerator().notificationOccurred(.error)
                return true
            case "waveform":
                // A waveform is a sequence of taps; `timings` carries the step durations.
                let steps = timings?.isEmpty == false ? timings! : [durationMs]
                let generator = UIImpactFeedbackGenerator(style: .light)
                generator.prepare()
                for step in steps {
                    generator.impactOccurred(intensity: intensity(amplitude))
                    Thread.sleep(forTimeInterval: Double(max(step, 1)) / 1000.0)
                }
                return true
            default:
                let generator = UIImpactFeedbackGenerator(style: style)
                generator.prepare()
                generator.impactOccurred(intensity: intensity(amplitude))
                return true
            }
        }
    }

    /// The engine reports amplitude on a 0–255 scale; Core Haptics wants 0…1.
    private static func intensity(_ amplitude: Int) -> CGFloat {
        guard amplitude > 0 else { return 0.8 }
        return CGFloat(min(255, amplitude)) / 255.0
    }

    // MARK: - Audio

    private static var engine: AVAudioEngine?
    private static var player: AVAudioPlayerNode?

    private static func installAudio() {
        AudioToneSynthesizer.sink = { pcm, sampleRate in
            play(pcm: pcm, sampleRate: sampleRate)
        }
    }

    private static func play(pcm: [Int16], sampleRate: Int) {
        guard !pcm.isEmpty else { return }
        let engine = DeviceSinks.engine ?? AVAudioEngine()
        let player = DeviceSinks.player ?? AVAudioPlayerNode()
        DeviceSinks.engine = engine
        DeviceSinks.player = player

        if !engine.attachedNodes.contains(player) {
            engine.attach(player)
        }
        let format = AVAudioFormat(
            commonFormat: .pcmFormatFloat32,
            sampleRate: Double(sampleRate),
            channels: 1,
            interleaved: false
        )
        guard let format, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(pcm.count)) else {
            return
        }
        buffer.frameLength = AVAudioFrameCount(pcm.count)
        guard let channel = buffer.floatChannelData?[0] else { return }
        for (index, sample) in pcm.enumerated() {
            channel[index] = Float(sample) / Float(Int16.max)
        }

        do {
            engine.connect(player, to: engine.mainMixerNode, format: format)
            if !engine.isRunning { try engine.start() }
            player.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
            if !player.isPlaying { player.play() }
        } catch {
            // Playback is best-effort: the tool already reported the synthesized waveform.
            return
        }
    }

    // MARK: - Keep awake

    private static func installKeepAwake() {
        KeepAwakeTool.sink = { enabled in
            DispatchQueue.main.async {
                UIApplication.shared.isIdleTimerDisabled = enabled
            }
            return true
        }
    }

    // MARK: - Supervisor authorization

    private static func installBiometrics() {
        BiometricsTool.sink = { prompt in
            await withCheckedContinuation { continuation in
                let context = LAContext()
                context.localizedCancelTitle = "Cancel"
                context.localizedFallbackTitle = "Use passcode"
                context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: prompt) { success, _ in
                    continuation.resume(returning: success)
                }
            }
        }
    }

    // MARK: - Clipboard

    private static func installClipboard() {
        ClipboardTool.sink = { op, text in
            let pasteboard = UIPasteboard.general
            switch op.lowercased() {
            case "paste", "read", "get":
                return pasteboard.string
            default:
                pasteboard.string = text
                return text
            }
        }
    }
}
