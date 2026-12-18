import UIKit
import LocalAuthentication
import Engine

@main
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        // Platform bridge for the tools://keep-awake capability: toggle the idle timer so a
        // card can hold the terminal awake during long-running tasks.
        KeepAwakeTool.sink = { enabled in
            UIApplication.shared.isIdleTimerDisabled = enabled
            return true
        }
        // Supervisor authorization goes through the OS prompt; with no sink the tool fails
        // closed, so a refund or void can never be approved by an unverified PIN.
        BiometricsTool.sink = { prompt in
            await withCheckedContinuation { continuation in
                let context = LAContext()
                context.localizedCancelTitle = "Cancel"
                context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: prompt) { success, _ in
                    continuation.resume(returning: success)
                }
            }
        }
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

        TerminalRegistry.shared.register(IosHapticsTool())
        TerminalRegistry.shared.register(IosBeeperTool())
        TerminalRegistry.shared.register(IosCameraTool())
        TerminalRegistry.shared.register(IosScannerTool())
        TerminalRegistry.shared.register(IosImageManipulationTool())
        TerminalRegistry.shared.register(IosSignalTool())
        TerminalRegistry.shared.register(IosVectorizeTool())
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(
            name: "Default Configuration",
            sessionRole: connectingSceneSession.role
        )
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}
